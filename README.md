# YT Summarizer (Brave)

Extension Brave/Chromium (MV3): un bouton « Résumer » sur YouTube envoie l'URL de la vidéo
à un proxy local, qui récupère le transcript et le fait résumer par un LLM via une API
compatible OpenAI (DeepSeek par défaut, mais aussi OpenAI, Ollama, un agent local…).
La clé API reste dans `proxy/.env`, jamais dans le navigateur.

```
YouTube (content.js) -> background.js -> proxy local (127.0.0.1:8787)
                                           1. sous-titres via yt-dlp
                                           2. sinon audio -> faster-whisper (CPU)
                                           3. résumé via l'API LLM (format OpenAI)
```

Le proxy fonctionne par jobs: `POST /summarize` renvoie un id, l'extension interroge `GET /job/<id>`
toutes les 2 s et affiche l'avancement.

## Installation

1. **Proxy**
   ```bash
   cd proxy
   python3 -m venv .venv
   .venv/bin/pip install yt-dlp faster-whisper
   cp .env.example .env && chmod 600 .env
   # renseigne LLM_API_KEY, PROXY_TOKEN et ALLOWED_ORIGIN
   # (optionnel: LLM_API_URL et LLM_MODEL pour un autre fournisseur que DeepSeek)
   .venv/bin/python proxy.py
   ```
   `ffmpeg` n'est pas requis pour Whisper (décodage via PyAV), mais utile à yt-dlp pour certains formats.
2. **Extension**: `brave://extensions` -> mode développeur -> « Charger l'extension non empaquetée » -> dossier `extension/`.
3. Mets l'ID de l'extension dans `ALLOWED_ORIGIN` (`chrome-extension://<id>`) puis relance le proxy.
4. Options de l'extension: colle `PROXY_TOKEN`.

Garde yt-dlp à jour (`.venv/bin/pip install -U yt-dlp`): YouTube change souvent.

## Sécurité

- Le proxy écoute sur `127.0.0.1` uniquement.
- Il refuse toute requête dont l'`Origin` n'est pas `ALLOWED_ORIGIN` ou dont le token est faux.
- Seules les URLs YouTube sont acceptées; l'URL est reconstruite à partir de l'ID vidéo avant d'appeler yt-dlp.
- Utilise une clé d'API dédiée avec une limite de dépense.

## Limites

- Whisper tourne sur CPU (CTranslate2 ne gère pas ROCm). Une vidéo sans sous-titres prend plusieurs minutes.
- Les lives en cours et les vidéos privées/restreintes ne sont pas gérés.
