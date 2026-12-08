# Security

## Supported versions

The latest release is supported. Fixes land on `main` and ship in the next release.

## Reporting a vulnerability

Report it privately through GitHub: **Security > Report a vulnerability** on
<https://github.com/SenjuWoo/Story-Forge/security/advisories/new>. Do not open a public issue for
an unfixed vulnerability. Expect a first answer within a week.

Useful in a report: the version (`python server/storyforge.py --version`), how you started Story
Forge (launcher or static hosting), the browser, and the steps that show the problem.

## What Story Forge does on a machine

### The local server

- `server/storyforge.py` binds `127.0.0.1` only (port 7707 by default). On Windows the socket is
  opened with `SO_EXCLUSIVEADDRUSE`, so another program cannot share the port.
- Every request must carry `Host: localhost:<port>` or `Host: 127.0.0.1:<port>` (DNS rebinding
  guard). Every write and every proxied request with an `Origin` header must come from
  `http://localhost:<port>` or `http://127.0.0.1:<port>`; anything else, `null` included, gets 403.
  The server sends no CORS headers.
- It serves static files from `app/` only and refuses `..`, dot-segments, backslashes, `:` and any
  path that resolves outside `app/`.
- `/api/ping` answers with the version and the library folder path, to pages on the same origin.

### Reading this PC: detect and the SillyTavern folder

Two kinds of endpoint read things on this machine, so they get one more check than the rest:
`GET /api/detect` (which local text, picture and voice servers run) and `GET /api/st/find`,
`/api/st/scan`, `/api/st/file` (a SillyTavern folder, read only).

- They answer GET and HEAD only. A present `Origin` must be this server, and a browser's
  `Sec-Fetch-Site` must be `same-origin` or `none`; anything else gets 403, so a page on another
  site cannot trigger or read them even with a plain GET.
- `/api/detect` connects only to `127.0.0.1` on the ports of its fixed table and to loopback
  addresses saved in the settings (at most 8). It sends no prompt and no key; an answer is
  recognised by each program's own identifying call, not by an open port alone. It finishes within
  about 6 seconds.
- The SillyTavern endpoints never write anything into the SillyTavern folder. They accept an
  absolute local folder only (network paths, device paths and relative paths are refused), read
  only from the known SillyTavern folders (characters, worlds, chats, groups, personas, presets,
  backgrounds and the like), only `.png .json .jsonl .webp .jpg .jpeg .txt`, at most 40 MB per file,
  and every file is resolved and must stay inside its folder; symlinks and junctions are skipped.
- `secrets.json` (where SillyTavern keeps its API keys) is never read. From `settings.json` only the
  personas, their descriptions, the default persona, the world info selections and the global regex
  scripts (known fields only) are sent; its keys and API settings never leave the file.
- Regex scripts that arrive with a character card or a chat preset are someone else's code for
  changing text, so they stay off until you switch them on for that card or stack (as SillyTavern
  asks). They are plain JavaScript regular expressions: they cannot run code or reach the network.
- Errors never repeat the folder path or an operating-system message, and, like every request, the
  log holds the path without the query (so the folder you typed is not logged).
- What is imported becomes ordinary Story Forge documents in your library (projects, pictures,
  presets) plus one record of what came over (`library/settings/sillytavern-imports.json`: file
  names and content hashes, so a second import does not add things twice).

### The proxy

The browser talks to model and image services directly where the service allows it. When a
request cannot be made from the page (a local server that blocks browser requests, a network
error), it goes through `/api/proxy/<scheme>/<host>/<path>` on the local server. The proxy
forwards only to:

- loopback (`127.0.0.1`, `localhost`, `::1`) on any port;
- `openrouter.ai`, `oai.aihorde.net`, `aihorde.net`, `image.pollinations.ai`;
- hosts you add with `serve --allow-host HOST`.

Hosts are matched exactly (no subdomains); anything else gets 403. Redirects are never followed by
the server: a redirect to an allowed host is handed back rewritten through the proxy, which checks
the list again; any other redirect gets 403. Forwarded request headers are only `Authorization`,
`Content-Type`, `Accept`, `apikey`, `Client-Agent`, `HTTP-Referer` and `X-Title`, plus a
`User-Agent: StoryForge/<version>`. Cookies and `Origin` are never forwarded, and `Set-Cookie`,
CORS and HSTS headers from upstream are dropped.

### API keys

- Keys live only in the browser's `localStorage`, under `storyforge.key.<provider id>`. The demo
  and self-test modes keep them in memory and never write them.
- Saving settings strips every key first, so keys are never written into the settings document,
  stories, exports, character cards, the disk library or the server log.
- The server relays the `Authorization` / `apikey` header of a proxied request and never stores or
  logs it.
- OpenRouter sign-in uses OAuth PKCE: a one-time code verifier is kept in `sessionStorage` while
  the browser is at openrouter.ai, then exchanged for a key that is stored like any other key.

### What is written to disk, and where

| What | Where | When |
| --- | --- | --- |
| Library: one JSON file per project, preset, asset (pictures as data URLs) and the app settings | `library/<collection>/<id>.json` next to the app, or `--library PATH` / `STORYFORGE_LIBRARY` | on every save, through the launcher |
| The previous version of each document | `library/<collection>/<id>.json.bak` | on every save |
| Deleted documents | `library/.trash/<collection>-<id>-<UTC time>.json` | on delete; empty it by hand |
| Server log: `time method path status ms`, plus `WARN` / `ERROR` lines | `logs/storyforge.log`, rotating at 1 MB, three old files kept | while the server runs |

- The log never holds a query string, a header value or a body. A proxied request is logged only
  as far as its host (`/api/proxy/https/openrouter.ai/...`), because an upstream path can carry a
  prompt.
- `doctor` creates and deletes one empty probe file to test that the library folder is writable;
  it never creates the library or the log folder.
- Without the launcher (the `app/` folder hosted as a static site) stories are kept in the
  browser's IndexedDB and nothing is written to disk by Story Forge.
- In the browser, besides the keys: a small copy of the interface settings and the Write panel
  layout in `localStorage`.

### What leaves the machine

Nothing is sent anywhere until you pick a service, and then only to that service:

| Service | Hosts | What is sent |
| --- | --- | --- |
| AI Horde (default writer, also pictures) | `oai.aihorde.net`, `aihorde.net` | prompts and the story context, picture prompts; your key or the anonymous key |
| OpenRouter (text and pictures) | `openrouter.ai` | prompts and the story context, picture prompts, your key; the sign-in page and key exchange |
| Pollinations (pictures) | `image.pollinations.ai` | the picture prompt (in the URL), size and seed |
| A local server (LM Studio, Ollama, KoboldCpp, llama.cpp, TabbyAPI, vLLM, ComfyUI, SwarmUI, AUTOMATIC1111, Kokoro, AllTalk, XTTS, ...) | `127.0.0.1` | prompts, picture prompts and text to read aloud, on this machine; the setup check sends one short test line and, for a picture server, one small test picture prompt |
| A custom OpenAI-compatible endpoint | the host you enter | prompts and the story context |

- Model lists are fetched from the service you choose. There is no telemetry, no analytics, no
  update check and no remote font or script: the app loads only its own files.
- `doctor --online` checks that `openrouter.ai` and `aihorde.net` answer (one request each).
- When the page runs outside a browser origin, OpenRouter receives `https://github.com/` as the
  `HTTP-Referer` header value; github.com itself is not contacted.

## Out of scope

- The model and image services themselves, and what they do with what you send them: read their
  terms. AI Horde workers are volunteers' machines.
- A local user or program that can already run code as you, read your browser profile or your
  library folder.
- Exposing the server beyond loopback (for example with a port forward or a reverse proxy) is not
  supported: it has no authentication by design.

## Verifying a download

A release carries `StoryForge-<version>.zip`, `SHA256SUMS` and `manifest.json` (every file with
its size and SHA-256, the version and the commit). In a checkout of the release tag,
`python tools/build_release.py` rebuilds the same archive byte for byte, and
`python tools/build_release.py --check StoryForge-<version>.zip` validates a downloaded one
(manifest, checksums and the archive's own `doctor`). The `release-verify` workflow does both on
every published release.
