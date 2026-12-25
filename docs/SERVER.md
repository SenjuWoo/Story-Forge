# Story Forge local server

`server/storyforge.py` is one Python file (3.10 or newer, standard library only). It serves the
static app, keeps the library on disk and forwards model requests to local or allow-listed hosts.
The contract is `docs/SPEC.md` section 4. This page covers operation.

## Commands

```
StoryForge.cmd                         double-click: serve, open the browser, window stays open on failure
storyforge serve [--port 7707] [--library PATH] [--no-browser] [--allow-host HOST]...
storyforge doctor [--online] [--json] [--port N] [--library PATH]
storyforge capabilities [--json] [--full] [--no-probe]
storyforge route "<request>" [--json]
storyforge verify [--quick] [--json]
storyforge version [--json]            also: --version anywhere on the command line
python server/storyforge.py <same commands>
```

With `--json` a command prints one JSON object on stdout and nothing on stderr unless it failed.

- On Windows `StoryForge.cmd` and `storyforge.cmd` are the same file name, so the repo ships one
  file for both jobs. It tries `py -3` first, then `python`, and works from folders whose names
  contain spaces or `!`.
  - Launcher mode: no arguments (a double-click), or only serve options (a shortcut such as
    `StoryForge.cmd --port 7710`). It runs `serve <options>` and pauses on a non-zero exit so you
    can read the error.
  - Shim mode: a command first (`storyforge doctor --json`), or `-h`, `--help`, `/?`, `--version`
    or `--json` first (`storyforge --help` lists every command). It passes every argument through
    and does not pause.
- `serve` binds `127.0.0.1` and opens `http://localhost:<port>/`. If the port is busy and a Story
  Forge server answers `/api/ping` there, it opens the browser to that server and exits 0. If
  another program holds the port, it exits 2 with a message suggesting `--port`. Ctrl+C stops it
  cleanly. Use `--port 0` to get any free port (the banner prints the URL).
- `doctor` checks four groups separately, because they fail for different reasons:
  - `toolchain`: Python 3.10 or newer (a problem otherwise); Node.js and Microsoft Edge or Chrome
    are only needed by the tests, so their absence is a warning.
  - `payload`: `app/index.html` and every file it references, `app/js/version.js`, a module for
    every routed view, and the app version equal to the server's (`VERSION`).
  - `library`: the library folder (or its nearest existing parent) is writable.
  - `port`: the port is free or already serves Story Forge (`free`, `storyforge` or `other`).

  It also lists which local servers answer, from the same probe table `/api/detect` uses (see
  [Local servers](#local-servers)): text (LM Studio 1234, Ollama 11434, KoboldCpp 5001,
  text-generation-webui 5000, llama.cpp server 8080, TabbyAPI 5000, vLLM 8000), pictures (SwarmUI
  7801, Stable Diffusion WebUI 7860, ComfyUI 8188 and the ComfyUI backend SwarmUI runs on 7821)
  and voice (Kokoro-FastAPI 8880, AllTalk 7851, XTTS API server 8020). 2 s parallel probes; a port
  only counts when its identifying path answers the expected JSON (ComfyUI `GET /api/system_stats`).
  The human output shows each server's kind. `--online` also checks openrouter.ai and aihorde.net.
  `--json` prints `ok, health, version, python, app, library, port, local, online, toolchain,
  payload, problems, warnings`; `health` is `{ok, groups: {<group>: {ok, problems, warnings}}}`
  and every problem or warning is `{check, message, fix}`. `problems` and `warnings` are the same
  messages as flat lists. Doctor never creates the library or the log folder. A configured path
  that leads nowhere (`STORYFORGE_LIBRARY`, `ASSETFORGE`, `BACKROOM_FORGE`) is a warning with its
  fix, never a problem: each of them is optional.
- `capabilities` prints what this version can do, generated from the code: the commands and their
  options (from the argument parser), the views (`app/js/ui/router.js`), the text routes
  (`PROVIDER_TEMPLATES`) and image routes (`IMAGE_PROVIDERS`), the import and export formats (each
  backed by the function that implements it), the exit codes, and whether each local server is up
  (`--no-probe` skips the probes). `local_servers` rows carry `id, kind, provider, source` and a
  `source_note`; a port taken from a project's documentation rather than seen in a running
  program is marked "(port from documentation, unverified)". `endpoints` lists the HTTP routes
  (from `API_ENDPOINTS`), and `sillytavern.found` the SillyTavern folders in the usual places
  (`null` with `--no-probe`). Anything it cannot read is listed under `warnings`. `--json` prints
  the summary (under 8 KB: command options, ids, kinds and URLs, `"full": false` and the `more`
  command); `--json --full` prints every field of every row. A test holds the 8 KB ceiling for
  `capabilities`, `doctor`, `route` and `--help`.
- `route "<request>"` maps a plain request ("make a manga page", "import a SillyTavern card",
  "use my local ComfyUI", "export EPUB", "set up pictures", "is it working", "import my
  SillyTavern") to the view and its URL hash, the doc that matters and the first step. An unknown
  request exits 0 with the list of things it knows.
- `verify` runs the three test gates (`node --test tests/`, the server suite, the headless
  smoke) as one table with one verdict: the engine suite and the server suite (one process per
  test file, reported as one row with the counts summed and the first failing file named as the
  cause) run in parallel, then the browser smoke runs on its own, because it times real interface
  steps; `--quick` skips the browser smoke and says so;
  `--json` ends with a `failures` list of `{check, cause}`. A check that cannot run (no Node, no
  browser, no `tests/` folder in a release archive) is reported as skipped with the reason and
  makes the verdict `incomplete`, never a pass. See `docs/TESTING.md`.
- `version` prints the version from `VERSION`, a mirror of `app/js/version.js` (the owner).
  `--version` anywhere on the command line answers the same before anything else loads, so
  `StoryForge.cmd --version` works too.
- Every usage error names what was wrong and shows a working example; with `--json` it is
  `{"ok": false, "error": {"code": "usage", "message", "example"}, "fix", "next"}` on stdout with
  stderr empty and exit 2: `fix` says how to put it right and `next` is the exact command to run
  next (it names a subcommand).

### Exit codes

| Command | Code | Meaning |
| --- | --- | --- |
| `serve` | 0 | stopped cleanly, or Story Forge already runs on that port (the browser was opened) |
| `serve` | 1 | the library folder cannot be created |
| `serve` | 2 | the port is used by another program |
| `doctor` | 0 | healthy (warnings allowed) |
| `doctor` | 1 | at least one problem; `health.groups` names each fix |
| `capabilities` | 0 | always; unreadable app sources are listed under `warnings` |
| `route` | 0 | matched, or an unknown request (the reply lists what is known) |
| `verify` | 0 | every check that ran passed (with `--quick` the smoke is skipped by request) |
| `verify` | 1 | a check failed; see `failures` |
| `verify` | 3 | incomplete: a check could not run |
| `version` | 0 | always |
| any | 2 | usage error (bad or missing argument) |
| any | 130 | Ctrl+C |
- Hidden developer options: `--app PATH` (serve and doctor) points at another app folder, and
  `--log-dir PATH` (serve) moves the log. The tests use both.

## Routes

| Route | Methods | Notes |
| --- | --- | --- |
| `/`, `/<file>` | GET, HEAD | Static files from `app/` only. Fixed MIME map (`.js` is `text/javascript`), `Cache-Control: no-cache`, ETag. Rejected paths: `..`, dot-segments, `\`, `:` and anything that resolves outside `app/`. |
| `/api/ping` | GET | `{"app":"storyforge","version":"…","store":true,"proxy":true,"library":"<folder of the library>"}` |
| `/api/store/<coll>` | GET | `[{id, title, updatedAt?, kind?, index?}]`, sorted by id. `title = doc.title \|\| doc.name \|\| id`. The other keys appear only when the document has them. |
| `/api/store/<coll>/<id>` | GET, PUT, DELETE | `coll` must be one of `projects`, `presets`, `assets`, `settings`. `id` must match `^[A-Za-z0-9_-]{1,64}$`. PUT answers `{"ok":true,"id":…}`. |
| `/api/proxy/<http\|https>/<host[:port]>/<path>?<query>` | any | Streamed pass-through. Details below. |
| `/api/detect` | GET, HEAD | What runs on this PC: `{"app":"storyforge","ok":true,"ms":…,"servers":[…]}`. Details below. |
| `/api/st/find` | GET, HEAD | SillyTavern folders in the usual places: `{"found":[{"path","users","characters"}]}`. |
| `/api/st/scan?path=<folder>` | GET, HEAD | Counts and file lists of one SillyTavern folder (read only). |
| `/api/st/file?path=<folder>&rel=<user>/<kind>/<file>` | GET, HEAD | One file of it, or `<user>/settings.json` as the persona projection. |
| `/api/sound` | GET | Sound routes: `{"app":"storyforge","ok":true,"assetforge":{found,ready,version,reason},"comfyui":[{url,version}]}`; `?refresh=1` probes again. `docs/AUDIO.md`. |
| `/api/sound/sfx` | POST | `{prompt, seconds?, takes?, seed?, job}`: runs `assetforge run audio-sfx` (argument list, prompt in a file) and answers the audio file with `X-Sound-Ms`. One job at a time, recorded by PID. |
| `/api/forges` | GET, HEAD | The Backroom forge: `{"backroom":{found,text:{url,up,loading,model,role},vision:{...},preset:{name,systemPreamble,sampling,logitBias}\|null}}`. Found through `BACKROOM_FORGE`, `backroom-forge` on PATH (a shim naming the forge's launcher is followed to its folder) or a `Backroom-Forge` folder beside Story Forge. `loading` is true while a server listens but answers `/health` with 503 (its model is still loading); the app then offers no second start. |
| `/api/forges/backroom/start` | POST | `{target: "text"\|"vision"}`: the forge's own CLI stops the other server and starts this one (one model fits the card). One start at a time (409 `busy`); 404 `forge_not_found`, 502 `forge_failed` with the forge's last line. |
| `/api/sound/cancel` | POST | `{job}`: stops that job's process and its children by PID: `{"ok":true,"job","stopped"}`. |

Every error the server generates is JSON: `{"error":{"code":"…","message":"…"}}`. The codes are
`bad_host`, `bad_origin`, `bad_path`, `bad_request`, `not_found`, `not_sillytavern`, `bad_type`,
`app_missing`, `bad_collection`, `bad_id`, `bad_json`, `too_large`, `length_required`,
`method_not_allowed`, `bad_target`, `host_not_allowed`, `redirect_blocked`,
`upstream_unreachable`, `upstream_error`, `upstream_timeout`, `corrupt_document`, `bad_job`,
`sfx_unavailable`, `sfx_busy`, `sfx_cancelled`, `sfx_failed`, `sfx_timeout` and
`internal_error`.

### Local servers

`GET /api/detect` probes every row of one table (`SERVER_TABLE`, which `doctor` and `capabilities`
read too) in parallel and answers within about 6 s whatever happens: a closed port costs one
0.6 s connect attempt, an open one gets 2.5 s per call. Each row of `servers` is:

```
{ id, kind: "text"|"image"|"voice", name, url, port, provider, source: "sillytavern"|"table"|"docs"|"settings",
  ok, models: [ids, at most 500], loadedModel, version, context, needsKey?, diffusionModels?, note }
```

- `ok` is true only when the port answers the server's own identifying call (LM Studio
  `/api/v0/models`, Ollama `/api/version` (then `/api/tags` and `/api/ps`), KoboldCpp `/api/extra/version`, text-generation-webui
  `/v1/internal/model/info`, llama.cpp `/props`, TabbyAPI `/v1/model`, vLLM `/version` plus
  `owned_by: "vllm"`, SwarmUI `GetNewSession` + `ListModels`, Stable Diffusion WebUI
  `/sdapi/v1/sd-models`, ComfyUI `/api/system_stats` + `/api/models/checkpoints`, Kokoro
  `/v1/audio/voices`, AllTalk `/api/voices`, XTTS `/speakers_list`). Something else on the port
  gives `note: "something else answers on this port"`; a closed port `"not running"`; a late one
  `"did not answer in time"`.
- `loadedModel` is the model in memory when the server says so (LM Studio state, KoboldCpp,
  text-generation-webui, llama.cpp, TabbyAPI, SwarmUI). `context` is its context length when known.
- `needsKey: true` when TabbyAPI answers 401/403 (it wants its key). Stable Diffusion WebUI started
  without `--api` gets `note` saying so.
- Loopback base URLs saved in `library/settings/app.json` that are not in the table (a second
  LM Studio on another port) are probed too, at most 8, as `source: "settings"`. Only loopback
  addresses are ever probed; a saved remote URL is skipped.
- `source` says where the default port comes from: `sillytavern` (SillyTavern's own connection
  defaults), `table` (Story Forge's own, seen in a running program), `docs` (the project's
  documentation only: Kokoro-FastAPI, unverified) or `settings` (a saved address).

### SillyTavern folders (read only)

- `path` must be an absolute local folder path: the SillyTavern folder, its `data` folder or a user
  folder inside it. Network and device paths (`\\server\...`, `//...`), relative paths and NUL are
  refused (400 `bad_path`); a folder without `data/<user>/characters` or `public/characters`
  answers 404 `not_sillytavern`.
- `scan` answers `{root, users: [{name, settings, kinds: {<kind>: {count, files: [{name, size,
  modified}]}}}], limits: {file, list}}`. Kinds: `characters`, `worlds`, `chats` (one level of
  character folders: `folders: [{name, files}]`), `group chats`, `groups`, `User Avatars`,
  `OpenAI Settings`, `TextGen Settings`, `instruct`, `context`, `sysprompt`, `QuickReplies`,
  `backgrounds`. Folders starting with `_` or `.` are not users; symlinks and junctions are skipped.
- `file` reads one file from those folders only: `.png .json .jsonl .webp .jpg .jpeg .txt`
  (anything else 415 `bad_type`), at most 40 MB (413 `too_large`), resolved with `realpath` and
  required to stay inside its folder (404 otherwise). `rel=<user>/settings.json` answers only
  `{personas, persona_descriptions, default_persona, world_info: {globalSelect, charLore}, regex}`
  (`regex`: the global regex scripts, their known fields only);
  nothing else from that file (keys, API settings) is ever sent. `secrets.json` is never read.
  Errors never echo the folder path or an OS message.
- Nothing is written into the SillyTavern folder, ever.

### Store

- Each document is one UTF-8 JSON file: `library/<coll>/<id>.json`.
- PUT writes a temp file in the same folder, fsyncs it and swaps it in with `os.replace`. Before
  the swap, the previous version is copied to `<id>.json.bak`. One lock serialises store writes.
- DELETE moves the document, and its `.bak` if one exists, to
  `library/.trash/<coll>-<id>-<UTCtimestamp>.json`. Empty the trash by hand when you want.
- Limits and failures: bodies over 64 MB get 413 (bodies up to 16 MB over the cap are read and
  discarded first, so the browser sees the 413 instead of a reset connection), invalid JSON gets 400 and an unknown id gets 404.
- A corrupt file never breaks the list. It is skipped and named in the log. A direct GET of a
  corrupt file answers 500 `corrupt_document`.
- On Windows the device names (`CON`, `NUL`, `COM1` and so on) are rejected as ids. Ids that differ
  only in letter case share one file there, because NTFS is case-insensitive.

### Proxy

- Allowed targets:
  - loopback (`127.0.0.1`, `localhost`, `::1`) on any port
  - `openrouter.ai`, `oai.aihorde.net`, `aihorde.net` and `image.pollinations.ai`
  - every `--allow-host`

  Hosts are matched exactly on the hostname, ignoring case and port; subdomains are not included.
  Any other host gets 403.
- Rejected targets: user info (`@`), percent escapes or backslashes in the host, and schemes other
  than http or https all get 400.
- Forwarded request headers are only `Authorization`, `Content-Type`, `Accept`, `apikey`,
  `Client-Agent`, `HTTP-Referer` and `X-Title`, plus `User-Agent: StoryForge/<version>`. The body
  is forwarded as sent. Cookies and Origin are never forwarded.
- Response:
  - The upstream status passes through. These headers pass through: `Content-Type`,
    `Content-Encoding`, `Content-Language`, `Content-Disposition`, `Cache-Control`, `Expires`,
    `ETag`, `Last-Modified`, `Retry-After` and `x-*` / `ratelimit-*` / `openai-*`.
  - Dropped: hop-by-hop headers, `Set-Cookie`, every CORS header, HSTS and `Alt-Svc`.
  - The body is relayed chunk by chunk as it arrives (`read1`, then a flush per chunk), so SSE
    streams stay live.
- Timeouts: 15 s to connect, 600 s between reads.
- Errors:
  - Cannot connect: 502 `upstream_unreachable`.
  - No answer: 504 `upstream_timeout`.
  - Upstream fails before the headers: 502 `upstream_error`.
  - Fails mid-stream: the connection closes.
- Redirects are never followed by the server:
  - A redirect to an allowed host is passed back with `Location` rewritten to the matching
    `/api/proxy/...` path. The browser follows it through the proxy, which checks the allow-list
    again.
  - A redirect anywhere else answers 403 `redirect_blocked`.

## Security model

- The server binds `127.0.0.1` only. On Windows the socket uses `SO_EXCLUSIVEADDRUSE`, so a second
  program cannot share the port.
- DNS rebinding guard: every request must carry `Host: localhost:<port>` or
  `Host: 127.0.0.1:<port>`, where port is the actual bound port. Anything else gets 403.
- Cross-site guard: for every non-GET/HEAD request and every `/api/proxy` request, an `Origin`
  header, when present, must be `http://localhost:<port>` or `http://127.0.0.1:<port>`.
  Anything else, including `null`, gets 403.
- `/api/detect`, `/api/st/*`, `/api/forges*` and `/api/sound*` read things on this PC (or start a program on it),
  so they get the same Origin check on GET and also refuse a `Sec-Fetch-Site` other than
  `same-origin` or `none` (403 `bad_origin`): a page on another site cannot read them, even through
  a GET. `/api/detect` and `/api/st/*` answer GET and HEAD only; `/api/sound/sfx` and
  `/api/sound/cancel` are POST.
- `/api/sound/sfx` starts AssetForge with an argument list (the prompt goes in a file, never on
  the command line), records the process by its PID and stops only that process and its children
  on cancel, timeout or shutdown. Nothing is stopped by name.
- The server sends no CORS headers. Every response closes its connection, so an unread body can
  never be read as a second request.
- API keys stay in the browser. The server only relays the `Authorization` / `apikey` header of a
  proxied request and never stores or logs it.

## Where things live

| What | Default | Override |
| --- | --- | --- |
| App | `<repo>/app` | `--app` (developer) |
| Library | `<repo>/library` | `--library PATH`, or env `STORYFORGE_LIBRARY` |
| Log | `<repo>/logs/storyforge.log`, rotating 1 MB x 3 | `--log-dir` (developer) |

- Log lines read `time method path status ms`. The path never includes the query string, a
  proxied request is logged only as far as its host (`/api/proxy/https/openrouter.ai/...`, because
  an upstream path can carry a prompt), and header values and bodies are never logged. Corrupt library files are logged as `WARN` lines and
  handler errors as `ERROR` lines.
- The console prints a start banner (URL and library path) and after that only errors.
- `library/` and `logs/` are git-ignored.

## Tests

```
python -I -m unittest discover -s tests/server -p "test_*.py"
```

The tests use temp folders, ephemeral ports and a loopback dummy upstream. They need no network
and never open a browser. They cover:

- static files and MIME types, and blocked traversal
- ping
- the store round-trip with `.bak` and `.trash`, and bad ids, collections and bodies
- the Host and Origin checks, and the log contents
- proxy forwarding, header filtering and redirects, and the allow-list and unreachable upstream
- chunked and close-delimited streaming: the client must see chunk 1 while the upstream is
  still blocked
- `version`, `doctor --json` and `serve`, including the port-busy paths and a clean Ctrl+C stop
- `test_detect.py`: the probe table, every detector against fake servers (TabbyAPI with and
  without its key, a fingerprint instead of a bare open port), the total time cap, saved servers,
  and the endpoint with its cross-site refusal
- `test_st.py`: finding a SillyTavern folder (current and old layout), scan counts, path
  confinement, the settings projection, the size cap, symlinks and junctions, suggestions, JSON
  errors that never name the path, the cross-site refusal and a log that never holds the query
  (a fixture folder in `tests/fixtures/st-folder`, completed with PNGs by `st_fixture.py`)

`tests/server/test_cli.py` covers the doctor groups and exit codes, the ComfyUI probe, capabilities
against the real modules (cross-checked through Node when it is installed), route, and verify with
an injected runner. `tests/server/test_version.py` keeps the version mirrors in step and covers
`tools/bump.py`; `tests/server/test_release.py` covers the reproducible release build.
