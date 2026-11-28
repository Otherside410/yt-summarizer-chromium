# YT Summarizer

Extension pour **navigateurs basés sur Chromium** (Brave, Chrome, Edge, Vivaldi, Opera, Chromium…) :
un bouton **Résumer** sous une vidéo YouTube génère un résumé avec **timecodes cliquables**,
affiché juste avant la description. Tu peux ensuite **poser des questions sur la vidéo** au même LLM,
dans une conversation qui garde le contexte.

Le résumé est écrit par un LLM accessible via une **API compatible OpenAI** (DeepSeek par défaut,
mais aussi OpenAI, Ollama, un agent local…). Une extension est donc accompagnée d'un petit
programme local, le **proxy**, qui fait le gros du travail.

## Comment ça marche

```
Navigateur (extension)  ──URL de la vidéo──▶  Proxy local (127.0.0.1:8787)
                                           1. récupère les sous-titres (yt-dlp)
                                           2. sinon : télécharge l'audio et le transcrit (Whisper, CPU)
                                           3. envoie le transcript à l'API LLM  ──▶  LLM
Navigateur (extension)  ◀──résumé + timecodes──  Proxy local
```

### Pourquoi un proxy ?

Une extension de navigateur ne peut pas faire seule ce qu'il faut ici :

- **Protéger la clé d'API** : le navigateur ne lit pas de fichier `.env`, et une clé stockée dans
  l'extension serait exposée aux autres extensions et aux scripts. Ici la clé reste dans
  `proxy/.env`, sur ta machine, et n'atteint jamais le navigateur.
- **Lancer `yt-dlp` et Whisper** : ce sont des programmes natifs que le navigateur ne peut pas exécuter.
- **Parler à n'importe quelle API LLM** sans que l'extension ait besoin de la connaître.

Le proxy est un script Python (bibliothèque standard + `yt-dlp` + `faster-whisper`) qui tourne
**uniquement sur ta machine** (`127.0.0.1`). **Il doit être lancé pour que l'extension fonctionne.**

Il fonctionne par jobs : `POST /summarize` (résumé) ou `POST /ask` (question) crée un job et renvoie son id, puis l'extension interroge
`GET /job/<id>` toutes les 2 s et affiche l'avancement (« Récupération des sous-titres… », « Transcription
audio… 42 % », « Génération du résumé… »). Une transcription Whisper peut durer plusieurs minutes, donc une
seule requête longue serait coupée par le navigateur.

## Prérequis

- Un **navigateur basé sur Chromium** (Brave, Chrome, Edge, Vivaldi, Opera…) avec le mode développeur
  pour les extensions. Firefox et Safari ne sont pas pris en charge.
- **Python 3.9+** (testé avec 3.14) avec le module `venv`.
- Une **clé d'API** pour un service compatible OpenAI. Crée une clé **dédiée** à ce projet et, si le
  fournisseur le permet, fixe une limite de dépense.
- `ffmpeg` est optionnel (utile à yt-dlp pour certains formats).

## Installation

### 1. Récupérer le projet

```bash
git clone https://github.com/Otherside410/yt-summarizer-chromium.git
cd yt-summarizer-chromium
```

### 2. Installer le proxy

```bash
cd proxy
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

`requirements.txt` installe `yt-dlp`, `faster-whisper` et épingle `av<17` (PyAV 17+ est incompatible avec
faster-whisper). Ne l'installe pas à la main sans cette contrainte, Whisper planterait.

### 3. Charger l'extension dans le navigateur

1. Ouvre la page des extensions de ton navigateur :

   | Navigateur | Adresse |
   |---|---|
   | Brave | `brave://extensions` |
   | Chrome / Chromium | `chrome://extensions` |
   | Edge | `edge://extensions` |
   | Vivaldi | `vivaldi://extensions` |
   | Opera | `opera://extensions` |

2. Active **Mode développeur** (en haut à droite).
3. Clique sur **Charger l'extension non empaquetée** et choisis le dossier **`extension/`** du projet
   (pas la racine : c'est là que se trouve `manifest.json`).
4. **Copie l'ID** affiché sous le nom de l'extension (32 lettres minuscules). Il sert à l'étape suivante.

### 4. Configurer le proxy

```bash
cp .env.example .env
chmod 600 .env          # le fichier contient ta clé : lisible par toi seul
```

Édite `proxy/.env` :

```ini
LLM_API_KEY=sk-...                                  # ta clé d'API
PROXY_TOKEN=<un secret de 16+ caractères>           # voir la commande ci-dessous
ALLOWED_ORIGIN=chrome-extension://<ID de l'étape 3>
```

Génère `PROXY_TOKEN` avec :

```bash
python3 -c "import secrets; print(secrets.token_urlsafe(32))"
```

> `.env` est ignoré par Git. Ne le commite jamais et ne colle jamais la clé dans une issue ou un chat.

### 5. Lancer le proxy

```bash
cd proxy
.venv/bin/python proxy.py
```

Tu dois voir : `Proxy sur http://127.0.0.1:8787  modèle=...  origin=chrome-extension://...`.
Laisse ce terminal ouvert (voir plus bas pour un démarrage automatique).

### 6. Configurer l'extension

Clic droit sur l'icône de l'extension → **Options** (ou page des extensions → Détails → Options) :

| Champ | Valeur |
|---|---|
| URL du proxy | `http://127.0.0.1:8787` (défaut) |
| Token du proxy | la valeur de `PROXY_TOKEN` du `.env` (**pas** la clé d'API) |
| Langue du résumé | par exemple `français` |
| Style | Court, Points clés ou Détaillé |

Enregistre.

### 7. Utiliser

Ouvre une vidéo YouTube (recharge la page avec **Ctrl+Shift+R** la première fois), puis clique sur
**Résumer**, dans la rangée de boutons sous le titre. Un clic sur un timecode du résumé place la vidéo à ce moment.

**Poser une question** : sous le résumé, écris ta question dans le champ « Pose une question sur la vidéo… »
et valide avec Entrée. Le bouton **Poser une question** ouvre directement ce champ, sans passer par le résumé.
Le LLM répond d'après le transcript, cite les timecodes (cliquables) et dit franchement quand l'information
n'y figure pas. La conversation garde les 10 derniers échanges et repart de zéro quand tu changes de vidéo
ou fermes la carte.

Le proxy garde en mémoire le transcript des 8 dernières vidéos : après le résumé, les questions n'ont pas à
refaire le téléchargement ni la transcription. Il est perdu au redémarrage du proxy.

## Configuration du proxy (`proxy/.env`)

| Variable | Obligatoire | Défaut | Rôle |
|---|---|---|---|
| `LLM_API_KEY` | oui | – | Clé de l'API LLM. |
| `PROXY_TOKEN` | oui | – | Secret partagé avec l'extension (16+ caractères). |
| `ALLOWED_ORIGIN` | recommandé | toute extension | `chrome-extension://<ID>` : seule cette extension est acceptée. |
| `LLM_API_URL` | non | `https://api.deepseek.com/chat/completions` | Endpoint `/chat/completions` du fournisseur. |
| `LLM_MODEL` | non | `deepseek-chat` | Nom du modèle. |
| `PROXY_PORT` | non | `8787` | Port d'écoute (à reporter dans l'URL des options). |
| `SUB_LANGS` | non | `.*-orig\|fr,en` | Sous-titres à tenter, séparés par `\|` (voir `.env.example`). |
| `WHISPER_MODEL` | non | `small` | `tiny`, `base`, `small`, `medium` : plus gros = plus précis et plus lent. |
| `WHISPER_THREADS` | non | nb de CPU | Threads utilisés par Whisper. |
| `MAX_DURATION_MIN` | non | `90` | Durée max (minutes) pour la transcription audio. |

Les anciens noms `DEEPSEEK_API_KEY`, `DEEPSEEK_API_URL` et `DEEPSEEK_MODEL` restent acceptés.

### Autres fournisseurs

Tout service qui expose `/chat/completions` au format OpenAI fonctionne :

```ini
# OpenAI
LLM_API_KEY=sk-...
LLM_API_URL=https://api.openai.com/v1/chat/completions
LLM_MODEL=gpt-4o-mini

# Ollama en local (pas de clé réelle, mais la variable doit être renseignée)
LLM_API_KEY=ollama
LLM_API_URL=http://localhost:11434/v1/chat/completions
LLM_MODEL=llama3.1
```

Relance le proxy après toute modification du `.env`.

## Démarrage automatique (optionnel)

Par défaut, le proxy s'arrête avec ton terminal ou ta session. Sous Linux, un service systemd utilisateur
le relance à chaque connexion. Exemple `~/.config/systemd/user/yt-summarizer-proxy.service`
(adapte le chemin) :

```ini
[Unit]
Description=YT Summarizer proxy

[Service]
WorkingDirectory=%h/yt-summarizer-chromium/proxy
ExecStart=%h/yt-summarizer-chromium/proxy/.venv/bin/python proxy.py
Restart=on-failure

[Install]
WantedBy=default.target
```

```bash
systemctl --user daemon-reload
systemctl --user enable --now yt-summarizer-proxy
journalctl --user -u yt-summarizer-proxy -f      # voir les logs
```

## Dépannage

| Message dans le panneau | Cause probable |
|---|---|
| `Proxy injoignable : est-il lancé ?` | Le proxy ne tourne pas, ou le port/l'URL des options est faux. |
| `origin refusée` | `ALLOWED_ORIGIN` ne correspond pas à l'ID de l'extension (il change si tu la retires puis la recharges). Le proxy logue l'origine reçue. |
| `token invalide` / `Token du proxy manquant` | Le token des options diffère de `PROXY_TOKEN`, ou n'est pas renseigné. |
| `yt-dlp introuvable` | Le proxy n'est pas lancé avec le venv : utilise `.venv/bin/python proxy.py`. |
| `yt-dlp: … HTTP Error 429` | YouTube limite les requêtes : réessaie plus tard. Mets yt-dlp à jour. |
| `API LLM HTTP 401` | Clé d'API invalide ou expirée. |
| `API LLM HTTP 402` | Solde insuffisant chez le fournisseur. |
| `Vidéo trop longue pour la transcription locale` | Pas de sous-titres et durée > `MAX_DURATION_MIN`. |
| Le bouton n'apparaît pas | Recharge l'extension (↻ sur la page des extensions), puis Ctrl+Shift+R sur la page. |

YouTube change souvent : garde yt-dlp à jour avec `.venv/bin/pip install -U yt-dlp`.

## Sécurité

- Le proxy écoute sur `127.0.0.1` uniquement, jamais sur le réseau.
- Il refuse les requêtes dont l'origine n'est pas `ALLOWED_ORIGIN` et celles dont le token est faux
  (comparaison à temps constant).
- Seules les URLs YouTube sont acceptées ; l'URL est reconstruite à partir de l'ID de la vidéo avant d'appeler yt-dlp.
- Le texte du résumé est affiché sans HTML (pas d'injection depuis la réponse du modèle).
- Le transcript, le titre, la chaîne et l'URL de la vidéo sont envoyés au fournisseur LLM : choisis-le en conséquence.
  Chaque question renvoie aussi le transcript et l'historique de la conversation (les API qui mettent en cache
  le début des requêtes, comme DeepSeek, en réduisent le coût).

## Limites

- Whisper tourne sur **CPU** (CTranslate2 ne gère pas ROCm) : une vidéo sans sous-titres prend plusieurs minutes.
- Les lives en cours et les vidéos privées ou restreintes ne sont pas gérés.
- Les timecodes ont une précision d'environ 20 secondes.
- Testé uniquement sous Linux avec **Brave**. Les autres navigateurs Chromium devraient fonctionner (même API
  d'extensions Manifest V3) mais ne sont pas testés, pas plus que macOS et Windows.
- Firefox et Safari ne sont pas pris en charge.

## Licence

[MIT](LICENSE)
