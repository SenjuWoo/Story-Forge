# Story Forge local server

`server/storyforge.py` is one Python file (3.10 or newer, standard library only). It serves the
static app, keeps the library on disk and forwards model requests to local or allow-listed hosts.
The contract is `docs/SPEC.md` section 4. This page covers operation.

## Commands

```
StoryForge.cmd                         double-click: serve, open the browser, window stays open on failure
storyforge serve [--port 7707] [--library PATH] [--no-browser] [--allow-host HOST]...
storyforge doctor [--online] [--json] [--port N] [--library PATH]
storyforge capabilities [--json] [--no-probe]
storyforge route "<request>" [--json]
storyforge verify [--quick] [--json]
storyforge version [--json]            also: --version anywhere on the command line
python server/storyforge.py <same commands>
```

With `--json` a command prints one JSON object on stdout and nothing on stderr unless it failed.

- On Windows `StoryForge.cmd` and `storyforge.cmd` are the same file name, so the repo ships one
  file for both jobs. It tries `py -3` first, then `python`, and works from folders whose names
  contain spaces or `!`.
  - Launcher mode: no arguments (a double-click), or only options (a shortcut such as
    `StoryForge.cmd --port 7710`). It runs `serve <options>` and pauses on a non-zero exit so you
    can read the error.
  - Shim mode: a command first (`storyforge doctor --json`). It passes every argument through and
    does not pause.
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

  It also lists which local servers answer: LM Studio 1234, Ollama 11434, KoboldCpp 5001,
  text-generation-webui 5000, SwarmUI 7801, Stable Diffusion WebUI 7860, ComfyUI 8188 and the
  ComfyUI backend SwarmUI runs on 7821 (2 s parallel probes; ComfyUI only counts when
  `GET /system_stats` answers its JSON). `--online` also checks openrouter.ai and aihorde.net.
  `--json` prints `ok, health, version, python, app, library, port, local, online, toolchain,
  payload, problems, warnings`; `health` is `{ok, groups: {<group>: {ok, problems, warnings}}}`
  and every problem or warning is `{check, message, fix}`. `problems` and `warnings` are the same
  messages as flat lists. Doctor never creates the library or the log folder.
- `capabilities` prints what this version can do, generated from the code: the commands and their
  options (from the argument parser), the views (`app/js/ui/router.js`), the text routes
  (`PROVIDER_TEMPLATES`) and image routes (`IMAGE_PROVIDERS`), the import and export formats (each
  backed by the function that implements it), the exit codes, and whether each local server is up
  (`--no-probe` skips the probes). Anything it cannot read is listed under `warnings`.
- `route "<request>"` maps a plain request ("make a manga page", "import a SillyTavern card",
  "use my local ComfyUI", "export EPUB") to the view and its URL hash, the doc that matters and
  the first step. An unknown request exits 0 with the list of things it knows.
- `verify` runs the three test gates (`node --test tests/`, the server suite, the headless
  smoke) in parallel as one table with one verdict; `--quick` skips the browser smoke and says so;
  `--json` ends with a `failures` list of `{check, cause}`. A check that cannot run (no Node, no
  browser, no `tests/` folder in a release archive) is reported as skipped with the reason and
  makes the verdict `incomplete`, never a pass. See `docs/TESTING.md`.
- `version` prints the version from `VERSION`, a mirror of `app/js/version.js` (the owner).
  `--version` anywhere on the command line answers the same before anything else loads, so
  `StoryForge.cmd --version` works too.
- Every usage error names what was wrong and shows a working example; with `--json` it is
  `{"ok": false, "error": {"code": "usage", "message", "example"}}` on stdout.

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

Every error the server generates is JSON: `{"error":{"code":"…","message":"…"}}`. The codes are
`bad_host`, `bad_origin`, `bad_path`, `not_found`, `app_missing`, `bad_collection`, `bad_id`,
`bad_json`, `too_large`, `length_required`, `method_not_allowed`, `bad_target`,
`host_not_allowed`, `redirect_blocked`, `upstream_unreachable`, `upstream_error`,
`upstream_timeout`, `corrupt_document` and `internal_error`.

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

`tests/server/test_cli.py` covers the doctor groups and exit codes, the ComfyUI probe, capabilities
against the real modules (cross-checked through Node when it is installed), route, and verify with
an injected runner. `tests/server/test_version.py` keeps the version mirrors in step and covers
`tools/bump.py`; `tests/server/test_release.py` covers the reproducible release build.
