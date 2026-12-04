# Story Forge local server

`server/storyforge.py` is one Python file (3.10 or newer, standard library only). It serves the
static app, keeps the library on disk and forwards model requests to local or allow-listed hosts.
The contract is `docs/SPEC.md` section 4. This page covers operation.

## Commands

```
StoryForge.cmd                         double-click: serve, open the browser, window stays open on failure
storyforge serve [--port 7707] [--library PATH] [--no-browser] [--allow-host HOST]...
storyforge doctor [--online] [--json] [--port N] [--library PATH]
storyforge version
python server/storyforge.py <same commands>
```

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
- `doctor` reports the Python version, whether the app files are present, the version, the library
  path and whether it is writable, the port state (`free`, `storyforge` or `other`) and which local
  model servers answer. It probes LM Studio 1234, Ollama 11434, KoboldCpp 5001,
  text-generation-webui 5000, SwarmUI 7801 and Stable Diffusion WebUI 7860, with a 2 s parallel
  probe each. `--online` also checks openrouter.ai and aihorde.net. `--json` prints one JSON object
  with `ok, version, python, app, library, port, local, online, problems`. It exits 0 when the app
  can run and 1 otherwise. Doctor never creates the library or the log folder.
- `version` prints the version read from `app/js/version.js`, which is the single source of the
  version.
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

- Log lines read `time method path status ms`. The path never includes the query string, and
  header values and bodies are never logged. Corrupt library files are logged as `WARN` lines and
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
