"""Récupération du transcript d'une vidéo YouTube.

1. Sous-titres (manuels ou auto-générés) via yt-dlp.
2. Sinon: téléchargement de l'audio puis transcription locale avec faster-whisper (CPU).
"""
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from pathlib import Path
from urllib.parse import parse_qs, urlparse

YT_HOSTS = {"www.youtube.com", "youtube.com", "m.youtube.com", "youtu.be"}
VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")


class TranscriptError(Exception):
    pass


def config():
    return {
        "sub_langs": os.environ.get("SUB_LANGS", ".*-orig|fr,en"),
        "max_duration": int(os.environ.get("MAX_DURATION_MIN", "90")) * 60,
        "model": os.environ.get("WHISPER_MODEL", "small"),
        "threads": int(os.environ.get("WHISPER_THREADS", str(os.cpu_count() or 4))),
    }


def canonical_url(raw: str) -> str:
    """Valide l'URL et la reconstruit à partir de l'ID vidéo (pas d'argument injecté vers yt-dlp)."""
    try:
        u = urlparse(raw)
    except ValueError:
        raise TranscriptError("URL invalide")
    if u.scheme not in ("http", "https") or u.hostname not in YT_HOSTS:
        raise TranscriptError("Seules les URLs YouTube sont acceptées")
    if u.hostname == "youtu.be":
        vid = u.path.lstrip("/")
    elif u.path == "/watch":
        vid = (parse_qs(u.query).get("v") or [""])[0]
    elif u.path.startswith("/shorts/"):
        vid = u.path.split("/")[2] if len(u.path.split("/")) > 2 else ""
    else:
        vid = ""
    if not VIDEO_ID.match(vid):
        raise TranscriptError("ID de vidéo introuvable dans l'URL")
    return f"https://www.youtube.com/watch?v={vid}"


def _ytdlp_cmd() -> list:
    if importlib.util.find_spec("yt_dlp"):
        return [sys.executable, "-m", "yt_dlp"]
    if shutil.which("yt-dlp"):
        return ["yt-dlp"]
    raise TranscriptError("yt-dlp introuvable (pip install yt-dlp dans le venv du proxy)")


def _run(args: list, url: str, timeout: int, check: bool = True) -> str:
    cmd = [*_ytdlp_cmd(), "--no-playlist", "--no-warnings", *args, "--", url]
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise TranscriptError("yt-dlp: délai dépassé")
    if check and r.returncode != 0:
        last = (r.stderr.strip().splitlines() or ["erreur inconnue"])[-1]
        raise TranscriptError(f"yt-dlp: {last[:200]}")
    return r.stdout


def _duration(url: str) -> int:
    out = _run(["--skip-download", "--print", "duration"], url, 60).strip()
    try:
        return int(float(out))
    except ValueError:
        raise TranscriptError("Durée inconnue (live en cours ?)")


CHUNK_SECONDS = 20  # un repère de temps toutes les ~20 s: assez précis, peu coûteux en tokens


def fmt_ts(seconds: float) -> str:
    s = int(seconds)
    h, m, s = s // 3600, (s % 3600) // 60, s % 60
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


class TimedText:
    """Regroupe des fragments (début en secondes, texte) en lignes « [mm:ss] texte »."""

    def __init__(self):
        self.lines = []
        self._start = None
        self._parts = []

    def add(self, start: float, text: str) -> None:
        text = re.sub(r"\s+", " ", text).strip()
        if not text:
            return
        if self._start is not None and start - self._start >= CHUNK_SECONDS:
            self._flush()
        if self._start is None:
            self._start = start
        self._parts.append(text)

    def _flush(self) -> None:
        if self._parts:
            self.lines.append(f"[{fmt_ts(self._start)}] {' '.join(self._parts)}")
        self._start, self._parts = None, []

    def render(self) -> str:
        self._flush()
        return "\n".join(self.lines)


def _parse_json3(path: Path) -> str:
    data = json.loads(path.read_text(encoding="utf-8"))
    tt = TimedText()
    for e in data.get("events", []):
        if "segs" in e:
            tt.add(e.get("tStartMs", 0) / 1000, "".join(s.get("utf8", "") for s in e["segs"]))
    return tt.render()


def _pick(files: list, sub_langs: str) -> Path:
    def lang(p: Path) -> str:
        return p.name.rsplit(".", 2)[-2]

    prefixes = [s.replace(".*", "") for s in re.split(r"[,|]", sub_langs) if s and not s.startswith(".*")]

    def rank(p: Path):
        l = lang(p)
        if l.endswith("-orig"):
            return (0, 0)
        for i, pre in enumerate(prefixes):
            if l.startswith(pre):
                return (1, i)
        return (2, 0)

    return sorted(files, key=rank)[0]


def fetch_subtitles(url: str, tmp: Path, cfg: dict):
    # Plusieurs essais, du plus fiable au moins fiable. On évite de demander les traductions
    # automatiques (fr-en, fr-de…): YouTube répond 429 quand on en réclame trop.
    for langs in cfg["sub_langs"].split("|"):
        # check=False: même si une requête échoue (429), on garde les fichiers déjà téléchargés
        _run(
            ["--skip-download", "--write-subs", "--write-auto-subs", "--sub-langs", langs,
             "--sub-format", "json3", "-o", str(tmp / "%(id)s.%(ext)s")],
            url, 120, check=False,
        )
        files = list(tmp.glob("*.json3"))
        if files:
            text = _parse_json3(_pick(files, cfg["sub_langs"]))
            if text:
                return text
    return None  # on retombe sur Whisper


_model = None
_whisper_lock = threading.Lock()  # une seule transcription à la fois


def transcribe_audio(url: str, tmp: Path, cfg: dict, progress) -> str:
    if cfg["max_duration"] and _duration(url) > cfg["max_duration"]:
        raise TranscriptError(f"Vidéo trop longue pour la transcription locale (max {cfg['max_duration'] // 60} min)")
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        raise TranscriptError("Pas de sous-titres, et faster-whisper n'est pas installé (pip install faster-whisper)")

    progress("Téléchargement de l'audio…")
    _run(["-f", "bestaudio/best", "-o", str(tmp / "audio.%(ext)s")], url, 900)
    audio = next(iter(tmp.glob("audio.*")), None)
    if audio is None:
        raise TranscriptError("Audio introuvable après téléchargement")

    global _model
    with _whisper_lock:
        if _model is None:
            progress(f"Chargement du modèle Whisper « {cfg['model']} »…")
            _model = WhisperModel(cfg["model"], device="cpu", compute_type="int8", cpu_threads=cfg["threads"])
        segments, info = _model.transcribe(str(audio), vad_filter=True, beam_size=1)
        tt = TimedText()
        for seg in segments:
            tt.add(seg.start, seg.text)
            if info.duration:
                progress(f"Transcription audio… {min(99, int(100 * seg.end / info.duration))} %")
    text = tt.render()
    if not text:
        raise TranscriptError("Aucune parole détectée dans l'audio")
    return text


def get_transcript(raw_url: str, progress) -> str:
    url = canonical_url(raw_url)
    cfg = config()
    with tempfile.TemporaryDirectory(prefix="ytsum-") as d:
        tmp = Path(d)
        progress("Récupération des sous-titres…")
        text = fetch_subtitles(url, tmp, cfg)
        if text:
            return text
        progress("Pas de sous-titres, transcription audio locale…")
        return transcribe_audio(url, tmp, cfg, progress)
