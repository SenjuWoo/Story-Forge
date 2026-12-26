#!/usr/bin/env python3
"""Story Forge local launcher and server (Python 3.10+, standard library only).

Commands (every one but serve takes --json: one JSON object on stdout):
  serve        [--port 7707] [--library PATH] [--no-browser] [--allow-host HOST]... [--app PATH]
  doctor       [--online] [--json] [--port N] [--library PATH] [--app PATH]
  capabilities [--json] [--full] [--no-probe]
  route        "<request>" [--json]
  verify       [--quick] [--json]
  version      [--json]          (--version anywhere answers too)

The server binds 127.0.0.1 only. It serves the static app from app/, stores the
library as one JSON file per document under library/<collection>/<id>.json and
proxies model requests to loopback or allow-listed hosts (streamed, SSE-safe).
See docs/SERVER.md for the operator notes and exit codes, and docs/SPEC.md section 4 for
the contract.
"""

from __future__ import annotations

import os
import sys


def _fast_version(argv: list[str]) -> int:
    """Answer --version before the server imports load (agents call it often)."""
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    version = ''
    try:
        with open(os.path.join(root, 'VERSION'), encoding='utf-8') as handle:
            version = handle.read().strip()
    except OSError:
        pass
    if not version:
        import re as _re
        try:
            with open(os.path.join(root, 'app', 'js', 'version.js'), encoding='utf-8') as handle:
                match = _re.search(r"""VERSION\s*=\s*['"]([^'"]+)['"]""", handle.read())
            version = match.group(1) if match else 'unknown'
        except OSError:
            version = 'unknown'
    if '--json' in argv:
        import json as _json
        print(_json.dumps({'app': 'storyforge', 'version': version}))
    else:
        print(version)
    return 0


if __name__ == '__main__' and ('--version' in sys.argv[1:]
                               or (sys.argv[1:2] == ['version'] and set(sys.argv[2:]) <= {'--json'})):
    sys.exit(_fast_version(sys.argv[1:]))

import http.client  # noqa: E402 - imported after the --version fast path on purpose
import json  # noqa: E402
import re  # noqa: E402
import socket  # noqa: E402
import socketserver  # noqa: E402
import threading  # noqa: E402
import time  # noqa: E402
from datetime import datetime, timezone  # noqa: E402
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer  # noqa: E402
from pathlib import Path  # noqa: E402
from typing import Any, Callable, Iterable  # noqa: E402
from urllib.parse import unquote, urljoin, urlsplit  # noqa: E402

# argparse, concurrent.futures, logging, platform, shutil, ssl, subprocess, tempfile and
# webbrowser are imported inside the functions that use them: every CLI call pays for module
# imports, and most commands need none of them.

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_APP_DIR = REPO_ROOT / 'app'
DEFAULT_LIBRARY_DIR = REPO_ROOT / 'library'
DEFAULT_LOG_DIR = REPO_ROOT / 'logs'
DEFAULT_PORT = 7707
BIND_HOST = '127.0.0.1'

MAX_BODY = 64 * 1024 * 1024
DRAIN_LIMIT = 16 * 1024 * 1024  # an oversized body up to cap + this is read and discarded before the 413
COLLECTIONS = ('projects', 'presets', 'assets', 'settings')
ID_RE = re.compile(r'^[A-Za-z0-9_-]{1,64}$')
VERSION_RE = re.compile(r"""VERSION\s*=\s*['"]([^'"]+)['"]""")
# Windows device names cannot be used as file names (CON.json opens the console).
WINDOWS_RESERVED = {'con', 'prn', 'aux', 'nul', *(f'com{i}' for i in range(10)), *(f'lpt{i}' for i in range(10))}

LOOPBACK_HOSTS = ('127.0.0.1', 'localhost', '::1')
DEFAULT_ALLOW_HOSTS = ('openrouter.ai', 'oai.aihorde.net', 'aihorde.net', 'image.pollinations.ai')
FORWARD_REQUEST_HEADERS = ('Authorization', 'Content-Type', 'Accept', 'apikey', 'Client-Agent',
                           'HTTP-Referer', 'X-Title')
# Upstream response headers passed to the browser. Everything else (hop-by-hop, Set-Cookie,
# CORS, HSTS, Alt-Svc, Content-Length of chunked bodies) is dropped.
PASS_RESPONSE_HEADERS = {'content-type', 'content-encoding', 'content-language', 'content-disposition',
                         'cache-control', 'expires', 'etag', 'last-modified', 'retry-after'}
PASS_RESPONSE_PREFIXES = ('x-', 'ratelimit-', 'openai-')
CONNECT_TIMEOUT = 15.0
READ_TIMEOUT = 600.0
STREAM_CHUNK = 16384

MIME_TYPES = {
    '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
    '.map': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
    '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon',
    '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
    '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
    '.webm': 'video/webm', '.mp4': 'video/mp4',
}

# Every local server Story Forge knows, in one table read by `doctor`, `capabilities` and
# GET /api/detect. Fields:
#   id        detector name (DETECTORS below) and the row's identity
#   kind      text | image | voice
#   name      shown to people (doctor and capabilities print it; the first eight names are a contract)
#   port      the project's default port on 127.0.0.1
#   path      the base path a client is configured with ('/v1' for OpenAI-compatible servers)
#   identify  None: any HTTP answer counts as up (doctor); else (path, key): GET path must answer
#             200 with a JSON object holding key, or a JSON list when key is '[]'
#   provider  the Story Forge text template (PROVIDER_TEMPLATES) or image provider id it maps to
#   source    where the default port comes from: 'sillytavern' (seen as the default in the
#             SillyTavern source), 'table' (Story Forge's own tested table), 'docs' (the project's
#             documentation only, not seen answering on a real machine yet)
# /api/detect never trusts a port alone: every detector checks a fingerprint path first.
SERVER_TABLE: tuple[dict[str, Any], ...] = (
    {'id': 'lmstudio', 'kind': 'text', 'name': 'LM Studio', 'port': 1234, 'path': '/v1', 'identify': None,
     'provider': 'lmstudio', 'source': 'sillytavern'},
    {'id': 'ollama', 'kind': 'text', 'name': 'Ollama', 'port': 11434, 'path': '/v1', 'identify': None,
     'provider': 'ollama', 'source': 'sillytavern'},
    {'id': 'koboldcpp', 'kind': 'text', 'name': 'KoboldCpp', 'port': 5001, 'path': '/v1', 'identify': None,
     'provider': 'koboldcpp', 'source': 'sillytavern'},
    {'id': 'textgen', 'kind': 'text', 'name': 'text-generation-webui', 'port': 5000, 'path': '/v1', 'identify': None,
     'provider': 'textgen', 'source': 'sillytavern'},
    {'id': 'swarmui', 'kind': 'image', 'name': 'SwarmUI', 'port': 7801, 'path': '/', 'identify': None,
     'provider': 'swarmui', 'source': 'table'},
    {'id': 'a1111', 'kind': 'image', 'name': 'Stable Diffusion WebUI', 'port': 7860, 'path': '/', 'identify': None,
     'provider': 'a1111', 'source': 'sillytavern'},
    {'id': 'comfyui', 'kind': 'image', 'name': 'ComfyUI', 'port': 8188, 'path': '/',
     'identify': ('/api/system_stats', 'system'), 'provider': 'comfyui', 'source': 'sillytavern'},
    {'id': 'comfyui', 'kind': 'image', 'name': 'ComfyUI (SwarmUI backend)', 'port': 7821, 'path': '/',
     'identify': ('/api/system_stats', 'system'), 'provider': 'comfyui', 'source': 'table'},
    {'id': 'llamacpp', 'kind': 'text', 'name': 'llama.cpp server', 'port': 8080, 'path': '/v1',
     'identify': ('/props', 'default_generation_settings'), 'provider': 'llamacpp', 'source': 'sillytavern'},
    {'id': 'tabby', 'kind': 'text', 'name': 'TabbyAPI', 'port': 5000, 'path': '/v1',
     'identify': ('/v1/model', 'id'), 'provider': 'tabby', 'source': 'sillytavern'},
    {'id': 'vllm', 'kind': 'text', 'name': 'vLLM', 'port': 8000, 'path': '/v1',
     'identify': ('/version', 'version'), 'provider': 'custom', 'source': 'sillytavern'},
    {'id': 'kokoro', 'kind': 'voice', 'name': 'Kokoro-FastAPI', 'port': 8880, 'path': '/v1',
     'identify': ('/v1/audio/voices', 'voices'), 'provider': 'kokoro', 'source': 'docs'},
    {'id': 'alltalk', 'kind': 'voice', 'name': 'AllTalk TTS', 'port': 7851, 'path': '/',
     'identify': ('/api/voices', 'voices'), 'provider': 'alltalk', 'source': 'sillytavern'},
    {'id': 'xtts', 'kind': 'voice', 'name': 'XTTS API server', 'port': 8020, 'path': '/',
     'identify': ('/speakers_list', '[]'), 'provider': 'xtts', 'source': 'sillytavern'},
    # 0.5.0: the Backroom forge's text advisor (a llama-server on 8081), the second-opinion critic.
    # Its picture reader (Hermes Vision) shares the llama.cpp row on 8080; the detector tells them
    # apart by /props modalities and the model alias, never by the port alone.
    {'id': 'backroom', 'kind': 'text', 'name': 'Backroom (second opinion)', 'port': 8081, 'path': '/v1',
     'identify': ('/props', 'default_generation_settings'), 'provider': 'backroom', 'source': 'table'},
)
SOURCE_NOTES = {'sillytavern': 'default port as set in the SillyTavern source',
                'table': "default port from Story Forge's tested table",
                'docs': 'from documentation, unverified'}
# (name, port, path[, (identify path, key)]): the doctor's view of SERVER_TABLE (kept as tuples for
# callers of the 0.2.0 shape; local_target and probe_local read them).
LOCAL_SERVERS = tuple((row['name'], row['port'], row['path'], row['identify']) if row['identify']
                      else (row['name'], row['port'], row['path']) for row in SERVER_TABLE)
LOCAL_SERVER_KINDS = {row['name']: row['kind'] for row in SERVER_TABLE}
ONLINE_TARGETS = (
    ('openrouter.ai', 'https://openrouter.ai/'),
    ('aihorde.net', 'https://aihorde.net/api/v2/status/heartbeat'),
)

ERROR_CODES = {400: 'bad_request', 403: 'forbidden', 404: 'not_found', 405: 'method_not_allowed',
               408: 'timeout', 411: 'length_required', 413: 'too_large', 414: 'uri_too_long',
               431: 'headers_too_large', 500: 'internal_error', 501: 'not_implemented',
               502: 'bad_gateway', 504: 'upstream_timeout', 505: 'bad_version'}


# --------------------------------------------------------------------------- helpers

def read_version(app_dir: Path | str | None = None) -> str:
    """Return the version from <app>/js/version.js, falling back to the repo app, else 'unknown'."""
    candidates = []
    if app_dir is not None:
        candidates.append(Path(app_dir) / 'js' / 'version.js')
    candidates.append(DEFAULT_APP_DIR / 'js' / 'version.js')
    for path in candidates:
        try:
            match = VERSION_RE.search(path.read_text(encoding='utf-8'))
        except OSError:
            continue
        if match:
            return match.group(1)
    return 'unknown'


def server_version() -> str:
    """The version this server ships as: <repo>/VERSION (a mirror of app/js/version.js kept by
    tools/bump.py and checked by tests/server/test_version.py), else the bundled app's version."""
    try:
        text = (REPO_ROOT / 'VERSION').read_text(encoding='utf-8').strip()
    except OSError:
        text = ''
    return text or read_version()


def app_version_strict(app_dir: Path | str) -> str | None:
    """VERSION from <app>/js/version.js with no fallback; None when the file or the value is missing."""
    try:
        match = VERSION_RE.search((Path(app_dir) / 'js' / 'version.js').read_text(encoding='utf-8'))
    except (OSError, UnicodeDecodeError):
        return None
    return match.group(1) if match else None


def valid_id(doc_id: str) -> bool:
    if not ID_RE.match(doc_id):
        return False
    return not (os.name == 'nt' and doc_id.lower() in WINDOWS_RESERVED)


def normalize_host(host: str) -> str:
    """Lower-case a host name and strip a port and IPv6 brackets ('[::1]:80' -> '::1')."""
    host = host.strip().lower()
    if host.startswith('['):
        return host[1:host.index(']')] if ']' in host else host[1:]
    if host.count(':') == 1:
        return host.split(':', 1)[0]
    return host


def json_bytes(obj: Any) -> bytes:
    return json.dumps(obj, ensure_ascii=False).encode('utf-8')


def _clean_for_log(text: str) -> str:
    return ''.join(ch if 32 < ord(ch) < 127 else f'%{ord(ch):02X}' for ch in text)[:2048]


def _log_path(path: str) -> str:
    """The request path as logged: no query, and a proxied request only as far as its host,
    because an upstream path can carry the prompt (Pollinations puts it in the URL path)."""
    path = path.split('?', 1)[0]
    if path.startswith('/api/proxy/'):
        parts = path.split('/', 5)  # ['', 'api', 'proxy', scheme, host, rest]
        return '/'.join(parts[:5]) + ('/...' if len(parts) > 5 else '')
    return path


def library_from_env(cli_value: str | None) -> Path:
    if cli_value:
        return Path(cli_value).expanduser()
    env = os.environ.get('STORYFORGE_LIBRARY')
    return Path(env).expanduser() if env else DEFAULT_LIBRARY_DIR


# --------------------------------------------------------------------------- library

class Library:
    """One JSON file per document: <root>/<coll>/<id>.json, previous version in <id>.json.bak."""

    def __init__(self, root: Path | str, warn: Callable[[str], None] | None = None) -> None:
        self.root = Path(root)
        self.lock = threading.RLock()
        self.warn = warn or (lambda msg: None)

    def _file(self, coll: str, doc_id: str) -> Path:
        return self.root / coll / f'{doc_id}.json'

    def list(self, coll: str) -> list[dict[str, Any]]:
        folder = self.root / coll
        entries: list[dict[str, Any]] = []
        if not folder.is_dir():
            return entries
        with self.lock:
            files = sorted(folder.glob('*.json'))
        for path in files:
            doc_id = path.stem
            if not ID_RE.match(doc_id) or not path.is_file():
                continue
            try:
                with self.lock:  # never hold a file open while another thread replaces it
                    text = path.read_text(encoding='utf-8')
                doc = json.loads(text)
            except (OSError, UnicodeDecodeError, ValueError) as exc:
                self.warn(f'corrupt document skipped: {coll}/{path.name} ({type(exc).__name__})')
                continue
            entry: dict[str, Any] = {'id': doc_id, 'title': doc_id}
            if isinstance(doc, dict):
                # Mirrors the JS rule: title = doc.title || doc.name || id
                entry['title'] = doc.get('title') or doc.get('name') or doc_id
                for key in ('updatedAt', 'kind', 'index'):
                    if key in doc:
                        entry[key] = doc[key]
            entries.append(entry)
        return entries

    def get(self, coll: str, doc_id: str) -> bytes | None:
        path = self._file(coll, doc_id)
        with self.lock:
            try:
                return path.read_bytes()
            except FileNotFoundError:
                return None

    def put(self, coll: str, doc_id: str, doc: Any) -> None:
        import shutil
        import tempfile
        folder = self.root / coll
        target = self._file(coll, doc_id)
        data = json_bytes(doc)
        with self.lock:
            folder.mkdir(parents=True, exist_ok=True)
            fd, tmp_name = tempfile.mkstemp(prefix=f'.{doc_id}.', suffix='.tmp', dir=folder)
            try:
                with os.fdopen(fd, 'wb') as handle:
                    handle.write(data)
                    handle.flush()
                    os.fsync(handle.fileno())
                if target.exists():
                    shutil.copyfile(target, target.with_name(f'{doc_id}.json.bak'))
                _replace(tmp_name, target)
            except BaseException:
                try:
                    os.unlink(tmp_name)
                except OSError:
                    pass
                raise

    def delete(self, coll: str, doc_id: str) -> bool:
        target = self._file(coll, doc_id)
        with self.lock:
            if not target.is_file():
                return False
            trash = self.root / '.trash'
            trash.mkdir(parents=True, exist_ok=True)
            stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
            name = f'{coll}-{doc_id}-{stamp}.json'
            counter = 1
            while (trash / name).exists():
                name = f'{coll}-{doc_id}-{stamp}-{counter}.json'
                counter += 1
            _replace(target, trash / name)
            bak = target.with_name(f'{doc_id}.json.bak')
            if bak.exists():
                _replace(bak, trash / f'{name}.bak')
            return True


def _replace(src: str | Path, dst: Path) -> None:
    """os.replace with a short retry: Windows scanners briefly lock freshly written files."""
    for attempt in range(6):
        try:
            os.replace(src, dst)
            return
        except PermissionError:
            if attempt == 5:
                raise
            time.sleep(0.05 * (attempt + 1))


# --------------------------------------------------------------------------- server

class StoryForgeServer(ThreadingHTTPServer):
    """Threaded HTTP server on 127.0.0.1. Port 0 picks an ephemeral port (see .port)."""

    daemon_threads = True
    block_on_close = False
    # On Windows SO_REUSEADDR lets a second process bind a busy port; use exclusive binding.
    allow_reuse_address = os.name != 'nt'
    allow_reuse_port = False
    # The page loads a few hundred modules over parallel connections, and a full accept queue
    # answers with a reset. At the library's default of 5, a burst loses connections.
    request_queue_size = 128

    def __init__(self, port: int = DEFAULT_PORT, app_dir: Path | str | None = None,
                 library_dir: Path | str | None = None, log_dir: Path | str | None = None,
                 allow_hosts: Iterable[str] = (), max_body: int = MAX_BODY,
                 console: Any = None) -> None:
        self.app_dir = Path(app_dir or DEFAULT_APP_DIR).resolve()
        self.library = Library(library_dir or DEFAULT_LIBRARY_DIR, warn=self.log_warning)
        self.allow_hosts = {normalize_host(h) for h in (*DEFAULT_ALLOW_HOSTS, *allow_hosts) if h.strip()}
        self.allow_hosts.update(LOOPBACK_HOSTS)
        self.max_body = max_body
        self.console = console
        self.version = read_version(self.app_dir)
        # GET /api/detect and /api/st/*: the defaults, replaceable by tests (a table of fake servers
        # on port 0, a temp home folder, a small file cap).
        self.detect_table: Iterable[dict[str, Any]] | None = None
        self.detect_total = DETECT_TOTAL
        self.st_home: Path | None = None
        self.st_beside: Path | None = None
        self.st_max_file = ST_MAX_FILE
        # /api/sound*: AssetForge found by probe on first use (`...` = not looked for yet; tests set a
        # command list or None), its work project, the job timeout, the ports asked for ComfyUI, and
        # the running jobs by the id the client chose (one job at a time).
        self.sound_tool: list[str] | None | Any = ...
        self.sound_work: Path = default_sound_work()
        self.sound_timeout = SOUND_TIMEOUT
        self.sound_ports: tuple[int, ...] = SOUND_PORTS
        self.sound_jobs: dict[str, Any] = {}
        self.sound_cancelled: set[str] = set()
        self.sound_lock = threading.Lock()
        self._sound_jobs_lock = threading.Lock()
        self._sound_status: tuple[float, dict[str, Any]] | None = None
        # /api/forges*: the Backroom forge command (`...` = look it up on first use; tests set a list
        # or None) and one start at a time (text and vision share the graphics card).
        self.forge_tool: list[str] | None | Any = ...
        self.forge_timeout = FORGE_START_TIMEOUT
        self.forge_lock = threading.Lock()
        import logging
        import logging.handlers
        self.logger = logging.getLogger(f'storyforge.server.{id(self)}')
        self.logger.propagate = False
        self.logger.setLevel(logging.INFO)
        self._log_handler: logging.Handler | None = None
        if log_dir is not None:
            Path(log_dir).mkdir(parents=True, exist_ok=True)
            handler = logging.handlers.RotatingFileHandler(
                Path(log_dir) / 'storyforge.log', maxBytes=1024 * 1024, backupCount=3, encoding='utf-8')
            handler.setFormatter(logging.Formatter('%(asctime)s %(message)s', '%Y-%m-%dT%H:%M:%S'))
            self.logger.addHandler(handler)
            self._log_handler = handler
        super().__init__((BIND_HOST, port), StoryForgeHandler)

    def server_bind(self) -> None:
        if os.name == 'nt' and hasattr(socket, 'SO_EXCLUSIVEADDRUSE'):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        # Skip HTTPServer.server_bind: its socket.getfqdn() call can stall for seconds on Windows.
        socketserver.TCPServer.server_bind(self)
        self.server_name = 'localhost'
        self.server_port = self.server_address[1]

    @property
    def port(self) -> int:
        return self.server_address[1]

    @property
    def url(self) -> str:
        return f'http://localhost:{self.port}/'

    def host_allowed(self, host: str) -> bool:
        return normalize_host(host) in self.allow_hosts

    # logging -------------------------------------------------------------
    def log_request_line(self, method: str, path: str, status: int, ms: float) -> None:
        self.logger.info('%s %s %d %dms', method, _clean_for_log(path), status, round(ms))

    def log_warning(self, message: str) -> None:
        self.logger.warning('WARN %s', message)

    def report_error(self, message: str) -> None:
        self.logger.error('ERROR %s', message)
        if self.console is not None:
            print(f'error: {message}', file=self.console, flush=True)

    def handle_error(self, request: Any, client_address: Any) -> None:
        exc = sys.exc_info()[1]
        if isinstance(exc, (ConnectionError, TimeoutError)):
            return  # client went away; nothing to report
        self.report_error(f'{type(exc).__name__}: {exc}')

    # sound ---------------------------------------------------------------
    def sound_command(self) -> list[str] | None:
        if self.sound_tool is ...:
            self.sound_tool = find_assetforge()
        return self.sound_tool

    def forge_command(self) -> list[str] | None:
        if self.forge_tool is ...:
            self.forge_tool = find_backroom()
        return self.forge_tool

    def sound_status(self, refresh: bool = False) -> dict[str, Any]:
        """AssetForge's state, probed at most once a minute (no paths)."""
        now = time.monotonic()
        if not refresh and self._sound_status and now - self._sound_status[0] < SOUND_STATUS_TTL:
            return self._sound_status[1]
        status = assetforge_status(self.sound_command())
        self._sound_status = (now, status)
        return status

    def stop_sound_job(self, job: str) -> bool:
        """Stop the job with this id (its recorded process and that process's children). A job still
        waiting for its turn is marked and never starts."""
        with self._sound_jobs_lock:
            if job not in self.sound_jobs:
                return False
            proc = self.sound_jobs.get(job)
            self.sound_cancelled.add(job)
        if proc is not None:
            stop_process_tree(proc)
        return True

    def server_close(self) -> None:
        for job in list(self.sound_jobs):
            self.stop_sound_job(job)
        super().server_close()
        if self._log_handler is not None:
            self.logger.removeHandler(self._log_handler)
            self._log_handler.close()
            self._log_handler = None


class StoryForgeHandler(BaseHTTPRequestHandler):
    server: StoryForgeServer
    server_version = 'StoryForge'
    sys_version = ''
    protocol_version = 'HTTP/1.1'

    # every response closes the connection, so an unread request body can never be
    # parsed as the next request after an early 403/413.
    def handle_one_request(self) -> None:
        self._t0 = time.perf_counter()
        self._status: int | None = None
        self._headers_done = False
        try:
            super().handle_one_request()
        finally:
            if self._status is not None:
                path = _log_path(getattr(self, 'path', '') or '')
                self.server.log_request_line(getattr(self, 'command', None) or '-', path or '-',
                                             self._status, (time.perf_counter() - self._t0) * 1000)

    def send_response(self, code: int, message: str | None = None) -> None:
        self._status = code
        super().send_response(code, message)

    def end_headers(self) -> None:
        self.send_header('Connection', 'close')
        self.close_connection = True
        self._headers_done = True
        super().end_headers()

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002 - stdlib signature
        return  # console stays quiet; the request log is written in handle_one_request

    def send_error(self, code: int, message: str | None = None, explain: str | None = None) -> None:
        text = message or self.responses.get(code, ('Error',))[0]
        self._error(code, ERROR_CODES.get(code, 'error'), text)

    do_GET = do_HEAD = do_POST = do_PUT = do_PATCH = do_DELETE = do_OPTIONS = \
        lambda self: self._dispatch()

    # responses -----------------------------------------------------------
    def _send_json(self, status: int, obj: Any, headers: dict[str, str] | None = None) -> None:
        self._send_bytes(status, json_bytes(obj), 'application/json; charset=utf-8', headers)

    def _send_bytes(self, status: int, body: bytes, ctype: str, headers: dict[str, str] | None = None) -> None:
        self.send_response(status)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-cache')
        self.send_header('X-Content-Type-Options', 'nosniff')
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if getattr(self, 'command', None) != 'HEAD':
            self.wfile.write(body)

    def _error(self, status: int, code: str, message: str, headers: dict[str, str] | None = None) -> None:
        self._send_json(status, {'error': {'code': code, 'message': message}}, headers)

    # dispatch ------------------------------------------------------------
    def _dispatch(self) -> None:
        try:
            raw = self.path
            if not raw.startswith('/'):
                return self._error(400, 'bad_request', 'request target must be an absolute path')
            if not self._host_ok():
                return self._error(403, 'bad_host', 'Host header must be localhost or 127.0.0.1 '
                                                    f'on port {self.server.port}')
            path, _, query = raw.partition('?')
            path = path.split('#', 1)[0]
            is_proxy = path == '/api/proxy' or path.startswith('/api/proxy/')
            if (self.command not in ('GET', 'HEAD') or is_proxy) and not self._origin_ok():
                return self._error(403, 'bad_origin', 'cross-origin request refused')
            if is_proxy:
                return self._proxy(path, query)
            if path == '/api' or path.startswith('/api/'):
                return self._api(path, query)
            return self._static(path)
        except (ConnectionError, TimeoutError):
            self.close_connection = True
        except Exception as exc:  # last resort: answer JSON 500 if nothing went out yet
            self.server.report_error(f'{self.command} {_clean_for_log(_log_path(self.path))}: '
                                     f'{type(exc).__name__}: {exc}')
            if not self._headers_done:
                try:
                    self._error(500, 'internal_error', f'{type(exc).__name__}: {exc}')
                except OSError:
                    pass
            self.close_connection = True

    def _host_ok(self) -> bool:
        host = (self.headers.get('Host') or '').strip().lower()
        port = self.server.port
        return host in (f'localhost:{port}', f'127.0.0.1:{port}')

    def _origin_ok(self) -> bool:
        origin = self.headers.get('Origin')
        if origin is None:
            return True
        port = self.server.port
        return origin.strip().lower() in (f'http://localhost:{port}', f'http://127.0.0.1:{port}')

    def _private_ok(self) -> bool:
        """Extra guard for the endpoints that read this machine (detect, the SillyTavern folder): a
        present Origin must be ours, and a browser's Sec-Fetch-Site must say same-origin (or none:
        the address typed by hand), so a cross-site <img> or link cannot trigger them."""
        site = (self.headers.get('Sec-Fetch-Site') or '').strip().lower()
        return self._origin_ok() and site in ('', 'same-origin', 'none')

    def _read_body(self) -> bytes | None:
        """Read the request body; on error send the response and return None."""
        if 'chunked' in (self.headers.get('Transfer-Encoding') or '').lower():
            self._error(411, 'length_required', 'chunked request bodies are not supported; send Content-Length')
            return None
        length_text = self.headers.get('Content-Length')
        if length_text is None:
            return b''
        try:
            length = int(length_text)
            if length < 0:
                raise ValueError
        except ValueError:
            self._error(400, 'bad_request', 'invalid Content-Length')
            return None
        if length > self.server.max_body:
            # Discard a moderately oversized body first: closing with unread data makes Windows
            # reset the connection, and the browser would see a network error instead of the 413.
            if length <= self.server.max_body + DRAIN_LIMIT:
                remaining = length
                while remaining > 0:
                    chunk = self.rfile.read(min(65536, remaining))
                    if not chunk:
                        break
                    remaining -= len(chunk)
            self._error(413, 'too_large', f'body exceeds {self.server.max_body} bytes')
            return None
        data = self.rfile.read(length) if length else b''
        if len(data) != length:
            self._error(400, 'bad_request', 'request body ended early')
            return None
        return data

    # static ----------------------------------------------------------------
    def _static(self, path: str) -> None:
        if self.command not in ('GET', 'HEAD'):
            return self._error(405, 'method_not_allowed', 'static files are read-only', {'Allow': 'GET, HEAD'})
        try:
            rel = unquote(path, errors='strict')
        except UnicodeDecodeError:
            return self._error(400, 'bad_path', 'path is not valid UTF-8')
        if '\x00' in rel or '\\' in rel or ':' in rel:
            return self._error(400, 'bad_path', 'invalid characters in path')
        if rel.endswith('/'):
            rel += 'index.html'
        parts = [p for p in rel.split('/') if p]
        if any(p == '..' or p.startswith('.') for p in parts):
            return self._error(403, 'bad_path', 'path traversal refused')
        root = self.server.app_dir
        try:
            target = root.joinpath(*parts).resolve()
        except (OSError, ValueError):
            return self._error(404, 'not_found', 'file not found')
        if target == root or not target.is_relative_to(root) or not target.is_file():
            if parts == ['index.html']:
                return self._error(404, 'app_missing', f'app/index.html is missing in {root}')
            return self._error(404, 'not_found', 'file not found')
        stat = target.stat()
        etag = f'"{stat.st_mtime_ns:x}-{stat.st_size:x}"'
        if self.headers.get('If-None-Match') == etag:
            self.send_response(304)
            self.send_header('ETag', etag)
            self.send_header('Cache-Control', 'no-cache')
            self.end_headers()
            return
        self.send_response(200)
        self.send_header('Content-Type', MIME_TYPES.get(target.suffix.lower(), 'application/octet-stream'))
        self.send_header('Content-Length', str(stat.st_size))
        self.send_header('Cache-Control', 'no-cache')
        self.send_header('ETag', etag)
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        if self.command == 'HEAD':
            return
        import shutil
        with target.open('rb') as handle:
            shutil.copyfileobj(handle, self.wfile, 65536)

    # api -------------------------------------------------------------------
    def _api(self, path: str, query: str = '') -> None:
        method = self.command
        if path == '/api/ping':
            if method not in ('GET', 'HEAD'):
                return self._error(405, 'method_not_allowed', 'use GET', {'Allow': 'GET, HEAD'})
            return self._send_json(200, {'app': 'storyforge', 'version': self.server.version,
                                         'store': True, 'proxy': True,
                                         'library': str(self.server.library.root)})
        if path in ('/api/detect', '/api/st/find', '/api/st/scan', '/api/st/file'):
            if method not in ('GET', 'HEAD'):
                return self._error(405, 'method_not_allowed', 'use GET', {'Allow': 'GET, HEAD'})
            if not self._private_ok():
                return self._error(403, 'bad_origin', 'cross-site request refused')
            if path == '/api/detect':
                return self._detect()
            return self._sillytavern(path, query)
        if path in ('/api/sound', '/api/sound/sfx', '/api/sound/cancel'):
            if not self._private_ok():
                return self._error(403, 'bad_origin', 'cross-site request refused')
            if path == '/api/sound':
                if method not in ('GET', 'HEAD'):
                    return self._error(405, 'method_not_allowed', 'use GET', {'Allow': 'GET, HEAD'})
                return self._sound_status(query)
            if method != 'POST':
                return self._error(405, 'method_not_allowed', 'use POST', {'Allow': 'POST'})
            return self._sound_sfx() if path == '/api/sound/sfx' else self._sound_cancel()
        if path in ('/api/forges', '/api/forges/backroom/start'):
            if not self._private_ok():
                return self._error(403, 'bad_origin', 'cross-site request refused')
            if path == '/api/forges':
                if method not in ('GET', 'HEAD'):
                    return self._error(405, 'method_not_allowed', 'use GET', {'Allow': 'GET, HEAD'})
                return self._send_json(200, {'app': 'storyforge', 'ok': True, **forges_report(self.server.forge_command())})
            if method != 'POST':
                return self._error(405, 'method_not_allowed', 'use POST', {'Allow': 'POST'})
            return self._forge_start()
        parts = path.rstrip('/').split('/')  # ['', 'api', 'store', coll, id]
        if len(parts) in (4, 5) and parts[2] == 'store':
            coll = parts[3]
            if coll not in COLLECTIONS:
                return self._error(400, 'bad_collection', f'collection must be one of {", ".join(COLLECTIONS)}')
            if len(parts) == 4:
                if method not in ('GET', 'HEAD'):
                    return self._error(405, 'method_not_allowed', 'use GET', {'Allow': 'GET, HEAD'})
                return self._send_json(200, self.server.library.list(coll))
            doc_id = parts[4]
            if not valid_id(doc_id):
                return self._error(400, 'bad_id', 'id must match ^[A-Za-z0-9_-]{1,64}$')
            return self._store_doc(method, coll, doc_id)
        return self._error(404, 'not_found', 'unknown API route')

    def _store_doc(self, method: str, coll: str, doc_id: str) -> None:
        library = self.server.library
        if method in ('GET', 'HEAD'):
            data = library.get(coll, doc_id)
            if data is None:
                return self._error(404, 'not_found', f'{coll}/{doc_id} not found')
            try:
                json.loads(data.decode('utf-8'))
            except (UnicodeDecodeError, ValueError):
                self.server.log_warning(f'corrupt document requested: {coll}/{doc_id}.json')
                return self._error(500, 'corrupt_document', f'{coll}/{doc_id}.json is not valid JSON')
            return self._send_bytes(200, data, 'application/json; charset=utf-8')
        if method == 'PUT':
            body = self._read_body()
            if body is None:
                return None
            try:
                doc = json.loads(body.decode('utf-8-sig'))
            except (UnicodeDecodeError, ValueError) as exc:
                return self._error(400, 'bad_json', f'body is not valid UTF-8 JSON ({type(exc).__name__})')
            library.put(coll, doc_id, doc)
            return self._send_json(200, {'ok': True, 'id': doc_id})
        if method == 'DELETE':
            if not library.delete(coll, doc_id):
                return self._error(404, 'not_found', f'{coll}/{doc_id} not found')
            return self._send_json(200, {'ok': True, 'id': doc_id})
        return self._error(405, 'method_not_allowed', 'use GET, PUT or DELETE', {'Allow': 'GET, HEAD, PUT, DELETE'})

    # detect and the SillyTavern folder ---------------------------------------
    def _detect(self) -> None:
        started = time.perf_counter()
        table = self.server.detect_table
        extra = configured_servers(self.server.library.root, table)
        servers = detect_servers(table, extra, total=self.server.detect_total)
        return self._send_json(200, {'app': 'storyforge', 'ok': True, 'ms': round((time.perf_counter() - started) * 1000),
                                     'servers': servers})

    # sound ---------------------------------------------------------------------
    def _sound_status(self, query: str) -> None:
        refresh = 'refresh=1' in query.split('&')
        af = self.server.sound_status(refresh=refresh)
        comfy = probe_comfy_audio(self.server.sound_ports)
        return self._send_json(200, {'app': 'storyforge', 'ok': True, 'assetforge': af, 'comfyui': comfy})

    def _json_body(self) -> dict[str, Any] | None:
        body = self._read_body()
        if body is None:
            return None
        try:
            data = json.loads(body.decode('utf-8-sig') or '{}')
        except (UnicodeDecodeError, ValueError):
            self._error(400, 'bad_json', 'body is not valid UTF-8 JSON')
            return None
        if not isinstance(data, dict):
            self._error(400, 'bad_json', 'body must be a JSON object')
            return None
        return data

    def _forge_start(self) -> None:
        data = self._json_body()
        if data is None:
            return None
        target = str(data.get('target') or 'text')
        if target not in ('text', 'vision'):
            return self._error(400, 'bad_request', 'target must be text or vision')
        server = self.server
        cmd = server.forge_command()
        if not cmd:
            return self._error(404, 'forge_not_found', 'the Backroom forge was not found: set BACKROOM_FORGE '
                               'to its folder, or put it beside the Story Forge folder')
        if not server.forge_lock.acquire(blocking=False):
            return self._error(409, 'busy', 'a forge server is already starting')
        try:
            server.log_warning(f'forge start requested: backroom {target}')
            ok, message = start_backroom(cmd, target, server.forge_timeout)
        finally:
            server.forge_lock.release()
        if not ok:
            server.log_warning(f'forge start failed: backroom {target}: {message}')
            return self._error(502, 'forge_failed', message or 'the forge could not start its server')
        return self._send_json(200, {'app': 'storyforge', 'ok': True, 'target': target, 'message': message,
                                     **forges_report(cmd)})

    def _sound_sfx(self) -> None:
        data = self._json_body()
        if data is None:
            return None
        prompt = sound_prompt(data.get('prompt'))
        job = str(data.get('job') or '')
        if not prompt:
            return self._error(400, 'bad_request', 'prompt is required')
        if not SOUND_JOB_RE.match(job):
            return self._error(400, 'bad_job', 'job must match ^[A-Za-z0-9_-]{1,64}$')

        def int_in(key: str, lo: int, hi: int, default: int) -> int:
            try:
                return min(hi, max(lo, int(float(data.get(key, default)))))
            except (TypeError, ValueError):
                return default
        seconds = int_in('seconds', 1, SOUND_MAX_SECONDS, 3)
        takes = int_in('takes', 1, SOUND_MAX_TAKES, 1)
        seed = int_in('seed', 0, 2**31 - 1, 0)
        server = self.server
        cmd = server.sound_command()
        if not cmd:
            return self._error(503, 'sfx_unavailable', 'AssetForge was not found (set ASSETFORGE or put assetforge on PATH)')
        status = server.sound_status()
        if not status.get('ready'):
            return self._error(503, 'sfx_unavailable', status.get('reason') or 'AssetForge is not ready')
        with server._sound_jobs_lock:
            if job in server.sound_jobs:
                return self._error(409, 'sfx_busy', 'a job with this id is already running')
            server.sound_jobs[job] = None  # waiting for its turn: a cancel now means it never starts
        if not server.sound_lock.acquire(timeout=server.sound_timeout):
            with server._sound_jobs_lock:
                server.sound_jobs.pop(job, None)
                server.sound_cancelled.discard(job)
            return self._error(409, 'sfx_busy', 'another sound effect is still being made')
        started = time.perf_counter()

        def on_start(proc: Any) -> None:
            with server._sound_jobs_lock:
                server.sound_jobs[job] = proc
                stop_now = job in server.sound_cancelled
            server.logger.info('SOUND sfx job %s pid %d (%d s, %d take(s))', job, proc.pid, seconds, takes)
            if stop_now:
                stop_process_tree(proc)

        try:
            if job in server.sound_cancelled:
                raise SoundError(409, 'sfx_cancelled', 'the sound effect was cancelled')
            body, mime = run_sfx(cmd, server.sound_work, prompt=prompt, seconds=seconds, takes=takes, seed=seed, job=job,
                                 timeout=server.sound_timeout, on_start=on_start,
                                 cancelled=lambda: job in server.sound_cancelled)
        except SoundError as exc:
            server.log_warning(f'sound job {job}: {exc.code}')
            return self._error(exc.status, exc.code, str(exc))
        except OSError as exc:
            server.log_warning(f'sound job {job}: {type(exc).__name__}')
            return self._error(500, 'sfx_failed', f'the work folder could not be used ({type(exc).__name__})')
        finally:
            with server._sound_jobs_lock:
                server.sound_jobs.pop(job, None)
                server.sound_cancelled.discard(job)
            server.sound_lock.release()
        ms = round((time.perf_counter() - started) * 1000)
        return self._send_bytes(200, body, mime, {'X-Sound-Ms': str(ms), 'X-Sound-Route': 'assetforge'})

    def _sound_cancel(self) -> None:
        data = self._json_body()
        if data is None:
            return None
        job = str(data.get('job') or '')
        if not SOUND_JOB_RE.match(job):
            return self._error(400, 'bad_job', 'job must match ^[A-Za-z0-9_-]{1,64}$')
        return self._send_json(200, {'ok': True, 'job': job, 'stopped': self.server.stop_sound_job(job)})

    def _sillytavern(self, path: str, query: str) -> None:
        from urllib.parse import parse_qs
        try:
            params = {k: v[0] for k, v in parse_qs(query, keep_blank_values=True, max_num_fields=8).items()}
        except ValueError:
            return self._error(400, 'bad_request', 'too many query fields')
        try:
            if path == '/api/st/find':
                return self._send_json(200, {'found': st_suggest(self.server.st_home, self.server.st_beside)})
            root = st_root(params.get('path', ''))
            if path == '/api/st/scan':
                return self._send_json(200, st_scan(root))
            data, ctype = st_read(root, params.get('rel', ''), self.server.st_max_file)
            return self._send_bytes(200, data, ctype)
        except StError as exc:
            return self._error(exc.status, exc.code, str(exc))
        except (OSError, ValueError):  # never echo an OS message: it carries the full path
            return self._error(404, 'not_found', 'the folder could not be read')

    # proxy -----------------------------------------------------------------
    def _proxy(self, path: str, query: str) -> None:
        target = parse_proxy_target(path[len('/api/proxy/'):] if path.startswith('/api/proxy/') else '')
        if isinstance(target, str):
            return self._error(400, 'bad_target', target)
        scheme, host, port, upath = target
        if not self.server.host_allowed(host):
            return self._error(403, 'host_not_allowed',
                               f'{host} is not loopback or on the allow-list (add it with --allow-host)')
        body = self._read_body()
        if body is None:
            return None
        method = self.command
        upstream_path = upath + (f'?{query}' if query else '')
        headers = {name: self.headers[name] for name in FORWARD_REQUEST_HEADERS if self.headers.get(name) is not None}
        headers['User-Agent'] = f'StoryForge/{self.server.version}'
        import ssl
        if scheme == 'https':
            conn: http.client.HTTPConnection = http.client.HTTPSConnection(
                host, port, timeout=CONNECT_TIMEOUT, context=ssl.create_default_context())
        else:
            conn = http.client.HTTPConnection(host, port, timeout=CONNECT_TIMEOUT)
        try:
            try:
                conn.connect()
            except (OSError, ssl.SSLError, http.client.HTTPException) as exc:
                return self._error(502, 'upstream_unreachable',
                                   f'cannot reach {scheme}://{format_hostport(host, port)}: {type(exc).__name__}: {exc}')
            if conn.sock is not None:
                conn.sock.settimeout(READ_TIMEOUT)
            try:
                send_body = body if (body or method in ('POST', 'PUT', 'PATCH')) else None
                conn.request(method, upstream_path, body=send_body, headers=headers)
                resp = conn.getresponse()
            except TimeoutError:
                return self._error(504, 'upstream_timeout', 'upstream did not answer in time')
            except (OSError, http.client.HTTPException) as exc:
                return self._error(502, 'upstream_error', f'upstream failed: {type(exc).__name__}: {exc}')
            self._relay(resp, scheme, host, port, upstream_path)
        finally:
            conn.close()

    def _relay(self, resp: http.client.HTTPResponse, scheme: str, host: str, port: int, upstream_path: str) -> None:
        # Nothing an upstream sends may start a new header line in our reply.
        def one_line(text: object) -> str:
            return str(text).replace('\r\n', ' ').replace('\n', ' ').replace('\r', ' ')
        location = None
        if 300 <= resp.status < 400 and resp.getheader('Location'):
            base = f'{scheme}://{format_hostport(host, port)}{upstream_path}'
            location = rewrite_redirect(urljoin(base, resp.getheader('Location', '')), self.server.host_allowed)
            if location is None:
                resp.close()
                return self._error(403, 'redirect_blocked', 'upstream redirected to a host outside the allow-list')
        self.send_response(resp.status, one_line(resp.reason or ''))
        for name, value in resp.getheaders():
            lower = name.lower()
            if lower in PASS_RESPONSE_HEADERS or lower.startswith(PASS_RESPONSE_PREFIXES):
                self.send_header(one_line(name), one_line(value))
        if location is not None:
            self.send_header('Location', one_line(location))
        chunked = 'chunked' in (resp.getheader('Transfer-Encoding') or '').lower()
        length = resp.getheader('Content-Length')
        if not chunked and length is not None and length.strip().isdigit():
            self.send_header('Content-Length', str(int(length.strip())))
        self.end_headers()
        if self.command == 'HEAD' or resp.status in (204, 304) or resp.status < 200:
            return
        # Relay chunk by chunk: read1 returns as soon as any bytes arrive (SSE stays live).
        while True:
            try:
                chunk = resp.read1(STREAM_CHUNK)
            except (OSError, http.client.HTTPException):
                break  # upstream died mid-stream; the client sees the connection close
            if not chunk:
                break
            self.wfile.write(chunk)
            self.wfile.flush()


def format_hostport(host: str, port: int) -> str:
    return f'[{host}]:{port}' if ':' in host else f'{host}:{port}'


_HOST_RE = re.compile(r'^([A-Za-z0-9](?:[A-Za-z0-9.-]{0,252}))(?::(\d{1,5}))?$')
_IPV6_RE = re.compile(r'^\[([0-9A-Fa-f:.]+)\](?::(\d{1,5}))?$')


def parse_proxy_target(rest: str) -> tuple[str, str, int, str] | str:
    """'https/host:port/path' -> (scheme, host, port, '/path'); an error message string otherwise."""
    scheme, _, rest = rest.partition('/')
    hostport, slash, upath = rest.partition('/')
    scheme = scheme.lower()
    if scheme not in ('http', 'https'):
        return 'scheme must be http or https'
    if not hostport:
        return 'missing host'
    if '@' in hostport or '%' in hostport or '\\' in hostport:
        return 'host must not contain user info or escapes'
    match = _IPV6_RE.match(hostport) or _HOST_RE.match(hostport)
    if not match:
        return 'invalid host'
    host = match.group(1).lower()
    port = int(match.group(2)) if match.group(2) else (443 if scheme == 'https' else 80)
    if not 0 < port < 65536:
        return 'invalid port'
    return scheme, host, port, '/' + upath


def rewrite_redirect(absolute: str, allowed: Callable[[str], bool]) -> str | None:
    """Map an upstream redirect target to a proxy path, or None when it leaves the allow-list."""
    try:
        parts = urlsplit(absolute)
        host = parts.hostname
        parts.port  # noqa: B018 - raises ValueError on a bad port
    except ValueError:
        return None
    if parts.scheme not in ('http', 'https') or not host or '@' in parts.netloc or not allowed(host):
        return None
    netloc = parts.netloc.lower()
    out = f'/api/proxy/{parts.scheme}/{netloc}{parts.path or "/"}'
    return out + (f'?{parts.query}' if parts.query else '')


# --------------------------------------------------------------------------- probes

def probe_port(port: int, timeout: float = 2.0) -> str:
    """'free' when nothing listens on 127.0.0.1:port, 'storyforge' when Story Forge answers, else 'other'."""
    try:
        with socket.create_connection((BIND_HOST, port), timeout=1.0):
            pass
    except OSError:
        return 'free'
    conn = http.client.HTTPConnection(BIND_HOST, port, timeout=timeout)
    try:
        conn.request('GET', '/api/ping', headers={'Host': f'localhost:{port}'})
        resp = conn.getresponse()
        data = json.loads(resp.read(65536).decode('utf-8'))
        return 'storyforge' if isinstance(data, dict) and data.get('app') == 'storyforge' else 'other'
    except (OSError, ValueError, http.client.HTTPException):
        return 'other'
    finally:
        conn.close()


def probe_http(host: str, port: int, path: str = '/', timeout: float = 2.0, tls: bool = False) -> tuple[bool, str]:
    """True when an HTTP server answers at all (any status)."""
    import ssl
    if tls:
        conn: http.client.HTTPConnection = http.client.HTTPSConnection(
            host, port, timeout=timeout, context=ssl.create_default_context())
    else:
        conn = http.client.HTTPConnection(host, port, timeout=timeout)
    try:
        conn.request('HEAD' if tls else 'GET', path, headers={'User-Agent': 'StoryForge-doctor'})
        resp = conn.getresponse()
        return True, f'HTTP {resp.status}'
    except (OSError, http.client.HTTPException, ssl.SSLError) as exc:
        return False, type(exc).__name__
    finally:
        conn.close()


def library_writable(path: Path) -> bool:
    """Writable check without creating the library: probe the folder or its nearest existing parent."""
    probe = path
    while not probe.exists():
        if probe.parent == probe:
            return False
        probe = probe.parent
    if not probe.is_dir():
        return False
    import tempfile
    try:
        fd, name = tempfile.mkstemp(prefix='.storyforge-probe-', dir=probe)
        os.close(fd)
        os.unlink(name)
        return True
    except OSError:
        return False


def probe_identify(port: int, path: str, key: str, timeout: float = 2.0) -> bool:
    """True when GET <path> on 127.0.0.1:<port> answers 200 with a JSON object holding <key>
    (or with a JSON list when key is '[]')."""
    conn = http.client.HTTPConnection(BIND_HOST, port, timeout=timeout)
    try:
        conn.request('GET', path, headers={'User-Agent': 'StoryForge-doctor', 'Accept': 'application/json'})
        resp = conn.getresponse()
        if resp.status != 200:
            return False
        data = json.loads(resp.read(1024 * 1024).decode('utf-8'))
        if key == '[]':
            return isinstance(data, list)
        return isinstance(data, dict) and key in data
    except (OSError, ValueError, http.client.HTTPException):
        return False
    finally:
        conn.close()


def local_target(target: Iterable[Any]) -> tuple[str, int, str, tuple[str, str] | None]:
    """Normalise a LOCAL_SERVERS row: (name, port, path) or (name, port, path, (identify, key))."""
    name, port, path, *rest = tuple(target)
    identify = tuple(rest[0]) if rest and rest[0] else None
    return str(name), int(port), str(path), identify  # type: ignore[return-value]


def probe_local(target: Iterable[Any], timeout: float = 2.0) -> bool:
    """Is this local server up? With an identify step it must also be the expected program."""
    _name, port, _path, identify = local_target(target)
    if identify:
        return probe_identify(port, identify[0], identify[1], timeout)
    return probe_http(BIND_HOST, port, '/', timeout)[0]


# --------------------------------------------------------------------------- detect (GET /api/detect)
# Bounded by construction: only 127.0.0.1, only the ports in SERVER_TABLE plus loopback ports the
# user configured in the stored settings, only fixed GET/POST paths, short timeouts per socket and
# one total cap for the whole run.

DETECT_CONNECT_TIMEOUT = 0.6
DETECT_HTTP_TIMEOUT = 2.5
DETECT_TOTAL = 6.0
DETECT_READ_LIMIT = 8 * 1024 * 1024
DETECT_EXTRA_MAX = 8
DETECT_MODELS_MAX = 500


def _port_open(port: int, timeout: float = DETECT_CONNECT_TIMEOUT) -> bool:
    try:
        with socket.create_connection((BIND_HOST, port), timeout=timeout):
            return True
    except OSError:
        return False


def _call(port: int, method: str, path: str, body: Any = None, timeout: float = DETECT_HTTP_TIMEOUT) -> tuple[int, Any]:
    """(status, JSON value or text) of one request to 127.0.0.1:<port>; (0, None) when it fails."""
    conn = http.client.HTTPConnection(BIND_HOST, port, timeout=timeout)
    try:
        data = json.dumps(body).encode('utf-8') if body is not None else None
        headers = {'User-Agent': 'StoryForge-detect', 'Accept': 'application/json'}
        if data is not None:
            headers['Content-Type'] = 'application/json'
        conn.request(method, path, body=data, headers=headers)
        resp = conn.getresponse()
        raw = resp.read(DETECT_READ_LIMIT + 1)
        if len(raw) > DETECT_READ_LIMIT:
            return resp.status, None
        text = raw.decode('utf-8', errors='replace')
        try:
            return resp.status, json.loads(text)
        except ValueError:
            return resp.status, text
    except (OSError, http.client.HTTPException, ValueError):
        return 0, None
    finally:
        conn.close()


def _pos_int(value: Any) -> int | None:
    try:
        number = int(value)
    except (TypeError, ValueError):
        return None
    return number if number > 0 else None


def _ids(items: Any, *keys: str) -> list[str]:
    out: list[str] = []
    for item in items if isinstance(items, list) else []:
        value = item if isinstance(item, str) else next(
            (item.get(k) for k in keys if isinstance(item, dict) and item.get(k)), None)
        if value and str(value) not in out:
            out.append(str(value))
    return out


def _openai_entries(port: int, prefix: str = '/v1') -> list[dict[str, Any]] | None:
    """Entries of GET <prefix>/models ({data: [...]} or {models: [...]}), None when it is not that list."""
    status, data = _call(port, 'GET', prefix.rstrip('/') + '/models')
    if status != 200 or not isinstance(data, dict):
        return None
    items = data.get('data') if isinstance(data.get('data'), list) else data.get('models')
    if not isinstance(items, list):
        return None
    return [m if isinstance(m, dict) else {'id': m} for m in items if isinstance(m, (dict, str))]


def _detect_openai(port: int, row: dict[str, Any]) -> dict[str, Any]:
    entries = _openai_entries(port, row.get('path') or '/v1')
    if entries is None:
        return {'ok': False}
    return {'ok': True, 'models': _ids(entries, 'id', 'name', 'model')}


def _detect_lmstudio(port: int, row: dict[str, Any]) -> dict[str, Any]:
    status, native = _call(port, 'GET', '/api/v0/models')  # LM Studio's own list says which model is loaded
    if status == 200 and isinstance(native, dict) and isinstance(native.get('data'), list):
        models, loaded, context = [], None, None
        for item in native['data']:
            if not isinstance(item, dict) or not item.get('id') or item.get('type') == 'embeddings':
                continue
            models.append(str(item['id']))
            if item.get('state') == 'loaded' and loaded is None:
                loaded = str(item['id'])
                context = _pos_int(item.get('loaded_context_length')) or _pos_int(item.get('max_context_length'))
        return {'ok': True, 'models': models, 'loadedModel': loaded, 'context': context}
    return _detect_openai(port, row)


def _detect_ollama(port: int, row: dict[str, Any]) -> dict[str, Any]:
    status, ver = _call(port, 'GET', '/api/version')
    if status != 200 or not isinstance(ver, dict) or 'version' not in ver:
        return {'ok': False}
    _status, tags = _call(port, 'GET', '/api/tags')
    _status, running = _call(port, 'GET', '/api/ps')
    first = next((m for m in (running.get('models') or [] if isinstance(running, dict) else [])
                  if isinstance(m, dict) and (m.get('name') or m.get('model'))), None)
    return {'ok': True, 'version': str(ver['version']),
            'models': _ids(tags.get('models') if isinstance(tags, dict) else [], 'name', 'model'),
            'loadedModel': str(first.get('name') or first.get('model')) if first else None,
            'context': _pos_int(first.get('context_length')) if first else None}


def _detect_koboldcpp(port: int, row: dict[str, Any]) -> dict[str, Any]:
    status, ver = _call(port, 'GET', '/api/extra/version')
    if status != 200 or not isinstance(ver, dict) or str(ver.get('result', '')).lower() != 'koboldcpp':
        return {'ok': False}
    _status, model = _call(port, 'GET', '/api/v1/model')
    _status, ctx = _call(port, 'GET', '/api/extra/true_max_context_length')
    entries = _openai_entries(port, '/v1') or []
    loaded = str(model['result']) if isinstance(model, dict) and model.get('result') else None
    return {'ok': True, 'version': str(ver.get('version') or '') or None,
            'models': _ids(entries, 'id') or ([loaded] if loaded else []), 'loadedModel': loaded,
            'context': _pos_int(ctx.get('value')) if isinstance(ctx, dict) else None}


def _detect_textgen(port: int, row: dict[str, Any]) -> dict[str, Any]:
    status, info = _call(port, 'GET', '/v1/internal/model/info')
    if status != 200 or not isinstance(info, dict) or 'model_name' not in info:
        return {'ok': False}
    name = info.get('model_name')
    loaded = str(name) if name not in (None, '', 'None') else None
    return {'ok': True, 'models': _ids(_openai_entries(port, '/v1') or [], 'id'), 'loadedModel': loaded}


def _detect_tabby(port: int, row: dict[str, Any]) -> dict[str, Any]:
    status, info = _call(port, 'GET', '/v1/model')
    if status == 200 and isinstance(info, dict) and info.get('id'):
        params = info.get('parameters') if isinstance(info.get('parameters'), dict) else {}
        return {'ok': True, 'models': _ids(_openai_entries(port, '/v1') or [], 'id') or [str(info['id'])],
                'loadedModel': str(info['id']), 'context': _pos_int(params.get('max_seq_len'))}
    if status in (401, 403):
        # TabbyAPI asks for its key on every route; text-generation-webui answers its own info route.
        if _call(port, 'GET', '/v1/internal/model/info')[0] != 200:
            return {'ok': True, 'needsKey': True, 'note': 'answers, but wants its API key (api_tokens.yml)'}
    return {'ok': False}


# Model aliases the owner forges give their llama-servers (Backroom text, Hermes vision): a server
# answering with one of them is that forge's, whatever port it runs on.
FORGE_ALIASES = {'backroom-advisor': ('critic', 'Backroom (second opinion)'),
                 'hermes-vision-uncensored': ('vision', 'Hermes Vision (picture reader)')}


def llama_role(props: dict[str, Any], alias: str, row_id: str) -> tuple[str, str | None]:
    """What a llama-server is for: ('vision', name) when its model reads pictures, ('critic', name)
    for the Backroom advisor, else ('writer', None). /props `modalities.vision` decides vision."""
    known = FORGE_ALIASES.get(alias.lower()) if alias else None
    modalities = props.get('modalities') if isinstance(props.get('modalities'), dict) else {}
    if modalities.get('vision') is True:
        return 'vision', known[1] if known and known[0] == 'vision' else None
    if known:
        return known
    if row_id == 'backroom':
        return 'critic', None
    return 'writer', None


def _detect_llamacpp(port: int, row: dict[str, Any]) -> dict[str, Any]:
    status, props = _call(port, 'GET', '/props')
    if status != 200 or not isinstance(props, dict) or not isinstance(props.get('default_generation_settings'), dict):
        return {'ok': False}
    ids = _ids(_openai_entries(port, '/v1') or [], 'id')
    path = str(props.get('model_path') or '')
    loaded = ids[0] if ids else (path.replace('\\', '/').rsplit('/', 1)[-1] or None)
    alias = str(props.get('model_alias') or loaded or '')
    role, name = llama_role(props, alias, str(row.get('id') or ''))
    out = {'ok': True, 'models': ids or ([loaded] if loaded else []), 'loadedModel': loaded,
           'context': _pos_int(props['default_generation_settings'].get('n_ctx')) or _pos_int(props.get('n_ctx')),
           'version': str(props['build_info']) if props.get('build_info') else None, 'role': role}
    if role == 'vision':
        out['vision'] = True
        out['note'] = 'reads pictures: used as the picture reader, never as the writer'
    elif role == 'critic':
        out['note'] = 'the second-opinion model: checks replies, never writes them'
    if name:
        out['name'] = name
    return out


def _detect_vllm(port: int, row: dict[str, Any]) -> dict[str, Any]:
    status, ver = _call(port, 'GET', '/version')
    if status != 200 or not isinstance(ver, dict) or 'version' not in ver:
        return {'ok': False}
    entries = _openai_entries(port, '/v1') or []
    if not any(e.get('owned_by') == 'vllm' for e in entries):
        return {'ok': False}  # port 8000 is a common default; only vLLM's own model list counts
    ids = _ids(entries, 'id')
    return {'ok': True, 'version': str(ver['version']), 'models': ids, 'loadedModel': ids[0] if ids else None,
            'context': _pos_int(entries[0].get('max_model_len')) if entries else None}


def _detect_swarmui(port: int, row: dict[str, Any]) -> dict[str, Any]:
    status, session = _call(port, 'POST', '/API/GetNewSession', {})
    if status != 200 or not isinstance(session, dict) or not session.get('session_id'):
        return {'ok': False}
    _status, listed = _call(port, 'POST', '/API/ListModels', {
        'session_id': session['session_id'], 'path': '', 'depth': 10, 'subtype': 'Stable-Diffusion',
        'sortBy': 'Name', 'allowRemote': True})
    files = [f for f in (listed.get('files') or [] if isinstance(listed, dict) else []) if isinstance(f, dict)]
    loaded = next((str(f['name']) for f in files if f.get('loaded') and f.get('name')), None)
    return {'ok': True, 'version': str(session.get('version') or '') or None, 'models': _ids(files, 'name'),
            'loadedModel': loaded}


def _detect_a1111(port: int, row: dict[str, Any]) -> dict[str, Any]:
    status, listed = _call(port, 'GET', '/sdapi/v1/sd-models')
    if status == 200 and isinstance(listed, list):
        _status, options = _call(port, 'GET', '/sdapi/v1/options')
        current = options.get('sd_model_checkpoint') if isinstance(options, dict) else None
        return {'ok': True, 'models': _ids(listed, 'title', 'model_name'), 'loadedModel': str(current) if current else None}
    if status == 404 and _call(port, 'GET', '/')[0] == 200:
        return {'ok': False, 'note': 'answers, but its API is off: start it with --api'}
    return {'ok': False}


def _detect_comfyui(port: int, row: dict[str, Any]) -> dict[str, Any]:
    status, stats = _call(port, 'GET', '/api/system_stats')
    if status != 200 or not isinstance(stats, dict) or not isinstance(stats.get('system'), dict):
        return {'ok': False}
    _status, checkpoints = _call(port, 'GET', '/api/models/checkpoints')
    _status, diffusion = _call(port, 'GET', '/api/models/diffusion_models')
    return {'ok': True, 'version': str(stats['system'].get('comfyui_version') or '') or None,
            'models': _ids(checkpoints, 'name'), 'diffusionModels': len(_ids(diffusion, 'name'))}


def _detect_voice_list(path: str, key: str | None) -> Callable[[int, dict[str, Any]], dict[str, Any]]:
    def detect(port: int, row: dict[str, Any]) -> dict[str, Any]:
        status, data = _call(port, 'GET', path)
        voices = data if key is None else (data.get(key) if isinstance(data, dict) else None)
        if status != 200 or not isinstance(voices, list):
            return {'ok': False}
        return {'ok': True, 'models': _ids(voices, 'name', 'id', 'voice_id')}
    return detect


DETECTORS: dict[str, Callable[[int, dict[str, Any]], dict[str, Any]]] = {
    'openai': _detect_openai, 'lmstudio': _detect_lmstudio, 'ollama': _detect_ollama,
    'koboldcpp': _detect_koboldcpp, 'textgen': _detect_textgen, 'tabby': _detect_tabby,
    'llamacpp': _detect_llamacpp, 'vllm': _detect_vllm, 'swarmui': _detect_swarmui, 'a1111': _detect_a1111,
    'comfyui': _detect_comfyui, 'kokoro': _detect_voice_list('/v1/audio/voices', 'voices'),
    'alltalk': _detect_voice_list('/api/voices', 'voices'), 'xtts': _detect_voice_list('/speakers_list', None),
    'backroom': _detect_llamacpp,
}


def server_url(row: dict[str, Any]) -> str:
    path = str(row.get('path') or '/').rstrip('/')
    return f"http://{BIND_HOST}:{row['port']}{path}"


def _detect_base(row: dict[str, Any]) -> dict[str, Any]:
    return {'id': row['id'], 'kind': row['kind'], 'name': row['name'], 'url': server_url(row), 'port': row['port'],
            'provider': row.get('provider'), 'source': row.get('source', 'table'), 'ok': False, 'models': [],
            'loadedModel': None, 'version': None, 'context': None}


def detect_one(row: dict[str, Any]) -> dict[str, Any]:
    """Probe one table row: closed port, someone else on the port, or the program with what it offers."""
    out = _detect_base(row)
    if not _port_open(int(row['port'])):
        out['note'] = 'not running'
        return out
    try:
        found = DETECTORS.get(row['id'], _detect_openai)(int(row['port']), row)
    except Exception as exc:  # a detector bug must not hide the other servers
        found = {'ok': False, 'note': f'could not read its answer ({type(exc).__name__})'}
    out.update({k: v for k, v in found.items() if v is not None})
    out['models'] = list(out.get('models') or [])[:DETECT_MODELS_MAX]
    if not out['ok'] and not out.get('note'):
        out['note'] = 'something else answers on this port'
    return out


def configured_servers(library_root: Path | str | None, table: Iterable[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    """Extra rows for loopback servers the user set up on a port the table does not know: text
    providers (OpenAI-compatible) and the local picture servers, read from the stored settings."""
    if library_root is None:
        return []
    try:
        doc = json.loads((Path(library_root) / 'settings' / 'app.json').read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return []
    if not isinstance(doc, dict):
        return []
    known = {int(row['port']) for row in (SERVER_TABLE if table is None else table)}
    names = {row['id']: row['name'] for row in SERVER_TABLE}
    candidates: list[tuple[str, str, str, str, str]] = []  # (detector, kind, name, base url, provider)
    for provider in doc.get('providers') if isinstance(doc.get('providers'), list) else []:
        if isinstance(provider, dict) and isinstance(provider.get('baseUrl'), str):
            candidates.append(('openai', 'text', str(provider.get('name') or 'Your server'), provider['baseUrl'],
                               str(provider.get('id') or 'custom')))
    images = doc.get('imageProviders') if isinstance(doc.get('imageProviders'), dict) else {}
    for pid in ('swarmui', 'comfyui', 'a1111'):
        conf = images.get(pid)
        if isinstance(conf, dict) and isinstance(conf.get('baseUrl'), str):
            candidates.append((pid, 'image', names.get(pid, pid), conf['baseUrl'], pid))
    out: list[dict[str, Any]] = []
    for detector, kind, name, base, provider in candidates:
        try:
            parts = urlsplit(base.strip())
            port = parts.port
        except ValueError:
            continue
        if parts.scheme != 'http' or (parts.hostname or '') not in LOOPBACK_HOSTS or not port or port in known:
            continue
        known.add(port)
        out.append({'id': detector, 'kind': kind, 'name': name[:60], 'port': port,
                    'path': (parts.path or '/') if kind == 'text' else '/', 'identify': None,
                    'provider': provider, 'source': 'settings'})
        if len(out) >= DETECT_EXTRA_MAX:
            break
    return out


def detect_servers(table: Iterable[dict[str, Any]] | None = None, extra: Iterable[dict[str, Any]] = (),
                   total: float = DETECT_TOTAL) -> list[dict[str, Any]]:
    """Every row probed in parallel; a row still running when `total` seconds are up is reported
    as not answering in time (its sockets time out on their own shortly after)."""
    import concurrent.futures
    rows = [dict(row) for row in (SERVER_TABLE if table is None else table)] + [dict(row) for row in extra]
    if not rows:
        return []
    pool = concurrent.futures.ThreadPoolExecutor(max_workers=min(32, len(rows)))
    try:
        futures = [pool.submit(detect_one, row) for row in rows]
        done, _pending = concurrent.futures.wait(futures, timeout=total)
    finally:
        pool.shutdown(wait=False, cancel_futures=True)  # never wait past the cap
    out = []
    for row, future in zip(rows, futures):
        if future in done and future.exception() is None:
            out.append(future.result())
        else:
            item = _detect_base(row)
            item['note'] = 'did not answer in time'
            out.append(item)
    return out


# --------------------------------------------------------------------------- SillyTavern folder (read-only)
# GET /api/st/find, /api/st/scan?path=..., /api/st/file?path=...&rel=... Nothing is ever written
# into the folder. A read is allowed only inside a user folder's known subfolders, after a realpath
# check (no traversal, no symlink out of the subfolder), for allow-listed extensions and sizes.
# settings.json is served only as a projection with the personas and world selections in it;
# secrets.json and everything else at the user root are never readable.

ST_FOLDERS = ('characters', 'worlds', 'chats', 'group chats', 'groups', 'User Avatars', 'OpenAI Settings',
              'TextGen Settings', 'instruct', 'context', 'sysprompt', 'QuickReplies', 'backgrounds')
ST_NESTED = ('chats',)  # chats/<character>/<file>.jsonl; every other folder is flat
ST_EXTENSIONS = {'.png', '.json', '.jsonl', '.webp', '.jpg', '.jpeg', '.txt'}
ST_MIME = {'.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
           '.json': 'application/json; charset=utf-8', '.jsonl': 'application/x-ndjson; charset=utf-8',
           '.txt': 'text/plain; charset=utf-8'}
# A picture read here comes back to the library as a base64 data URL (4/3 bigger), which must still
# fit one store PUT (MAX_BODY).
ST_MAX_FILE = 40 * 1024 * 1024
ST_LIST_MAX = 5000
ST_PATH_MAX = 1024


class StError(Exception):
    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.code = code


def _st_shaped(folder: Path) -> bool:
    """A SillyTavern install: data/<user>/characters (1.12+) or public/characters (older)."""
    try:
        if (folder / 'public' / 'characters').is_dir():
            return True
        data = folder / 'data'
        if data.is_dir():
            with os.scandir(data) as entries:
                for entry in entries:
                    if (entry.is_dir(follow_symlinks=False) and not entry.name.startswith(('_', '.'))
                            and (Path(entry.path) / 'characters').is_dir()):
                        return True
    except OSError:
        return False
    return False


def st_root(path_text: str) -> Path:
    """The SillyTavern folder for a pasted path (the folder itself, its data folder or a user
    folder inside it are accepted). Raises StError for anything else."""
    text = (path_text or '').strip().strip('"').strip()
    if not text:
        raise StError(400, 'bad_path', 'name the SillyTavern folder')
    if len(text) > ST_PATH_MAX or '\x00' in text:
        raise StError(400, 'bad_path', 'that is not a folder path')
    if text.startswith(('\\\\', '//')):
        raise StError(400, 'bad_path', 'network and device paths are not read; copy the folder to this PC')
    path = Path(os.path.expanduser(text))
    if not path.is_absolute():
        raise StError(400, 'bad_path', 'give the full path of the folder, for example the one with Start.bat in it')
    real = path
    try:
        real = Path(os.path.realpath(path))
        is_dir = real.is_dir()
    except (OSError, ValueError):
        is_dir = False
    if not is_dir:
        raise StError(404, 'not_found', 'that folder does not exist')
    for candidate in (real, real.parent, real.parent.parent):
        if _st_shaped(candidate):
            return candidate
    # One level down: a launcher folder wrapping the install (SillyTavern-Launcher/SillyTavern).
    try:
        with os.scandir(real) as entries:
            children = sorted((Path(e.path) for e in entries
                                 if e.is_dir(follow_symlinks=False) and not e.name.startswith(('.', '_'))
                                 and not _st_linked(e)),
                                key=lambda p: p.name.lower())
    except OSError:
        children = []
    for child in children[:32]:
        if _st_shaped(child):
            return child
    raise StError(404, 'not_sillytavern', 'that folder does not look like SillyTavern (no data/<user>/characters '
                                          'or public/characters in it or a folder inside it)')


def st_users(root: Path) -> list[tuple[str, Path]]:
    """User folders: data/<user> with a characters folder, plus 'public' for an older install."""
    users: list[tuple[str, Path]] = []
    data = root / 'data'
    try:
        if data.is_dir():
            with os.scandir(data) as entries:
                for entry in sorted(entries, key=lambda e: e.name.lower()):
                    if (entry.is_dir(follow_symlinks=False) and not entry.name.startswith(('_', '.'))
                            and (Path(entry.path) / 'characters').is_dir()):
                        users.append((entry.name, Path(entry.path)))
    except OSError:
        pass
    if (root / 'public' / 'characters').is_dir() and not any(name == 'public' for name, _ in users):
        users.append(('public', root / 'public'))
    return users


def _st_linked(entry: os.DirEntry) -> bool:
    """A symlink or (Windows) a junction: the scan never follows either out of the folder."""
    if entry.is_symlink() or (hasattr(entry, 'is_junction') and entry.is_junction()):
        return True
    try:  # Python 3.10/3.11 have no is_junction: a junction resolves somewhere else
        parent = os.path.realpath(os.path.dirname(entry.path))
        return os.path.normcase(os.path.realpath(entry.path)) != os.path.normcase(os.path.join(parent, entry.name))
    except OSError:
        return True


def _st_plain_dir(parent: Path, name: str) -> bool:
    """`parent/name` is a real folder inside `parent`: not a symlink, not a junction."""
    sub = parent / name
    try:
        if sub.is_symlink() or not sub.is_dir():
            return False
        return os.path.normcase(os.path.realpath(sub)) == os.path.normcase(os.path.join(os.path.realpath(parent), name))
    except OSError:
        return False


def _st_files(folder: Path) -> list[dict[str, Any]]:
    files: list[dict[str, Any]] = []
    try:
        with os.scandir(folder) as entries:
            for entry in entries:
                if len(files) >= ST_LIST_MAX:
                    break
                if entry.name.startswith('.') or not entry.is_file(follow_symlinks=False):
                    continue
                if os.path.splitext(entry.name)[1].lower() not in ST_EXTENSIONS:
                    continue
                stat = entry.stat(follow_symlinks=False)
                files.append({'name': entry.name, 'size': stat.st_size,
                              'modified': datetime.fromtimestamp(stat.st_mtime, timezone.utc).isoformat(timespec='seconds')})
    except OSError:
        return []
    return sorted(files, key=lambda f: f['name'].lower())


def st_scan(root: Path) -> dict[str, Any]:
    """Counts and lists (name, size, modified) per kind and per user folder. Symlinks are skipped."""
    users = []
    for name, folder in st_users(root):
        kinds: dict[str, Any] = {}
        for kind in ST_FOLDERS:
            sub = folder / kind
            if not _st_plain_dir(folder, kind):
                kinds[kind] = {'count': 0, 'files': []}
                continue
            if kind in ST_NESTED:
                groups = []
                try:
                    with os.scandir(sub) as entries:
                        dirs = sorted((e for e in entries if e.is_dir(follow_symlinks=False) and not e.name.startswith('.')
                                       and not _st_linked(e)), key=lambda e: e.name.lower())
                except OSError:
                    dirs = []
                for entry in dirs[:ST_LIST_MAX]:
                    files = [f for f in _st_files(Path(entry.path)) if f['name'].lower().endswith('.jsonl')]
                    if files:
                        groups.append({'name': entry.name, 'files': files})
                kinds[kind] = {'count': sum(len(g['files']) for g in groups), 'folders': groups}
            else:
                files = _st_files(sub)
                kinds[kind] = {'count': len(files), 'files': files}
        settings = folder / 'settings.json'
        users.append({'name': name, 'settings': settings.is_file() and not settings.is_symlink(), 'kinds': kinds})
    return {'root': str(root), 'users': users, 'limits': {'file': ST_MAX_FILE, 'list': ST_LIST_MAX}}


ST_REGEX_MAX = 500
ST_REGEX_TEXT = 20000
ST_REGEX_FIELDS: dict[str, tuple[type, ...]] = {
    'id': (str,), 'scriptName': (str,), 'findRegex': (str,), 'replaceString': (str,), 'disabled': (bool,),
    'markdownOnly': (bool,), 'promptOnly': (bool,), 'runOnEdit': (bool,), 'substituteRegex': (int, bool),
    'minDepth': (int, float), 'maxDepth': (int, float),
}


def st_personas(data: Any) -> dict[str, Any]:
    """The part of a SillyTavern settings.json Story Forge imports: personas, their descriptions,
    the default persona, the world info selections and the global regex scripts. Nothing else
    leaves the file."""
    data = data if isinstance(data, dict) else {}
    power = data.get('power_user') if isinstance(data.get('power_user'), dict) else {}
    wis = data.get('world_info_settings') if isinstance(data.get('world_info_settings'), dict) else {}
    wi = wis.get('world_info') if isinstance(wis.get('world_info'), dict) else {}

    def strings(value: Any) -> dict[str, str]:
        return {str(k): str(v) for k, v in value.items() if isinstance(v, (str, int, float))} if isinstance(value, dict) else {}

    descriptions = {}
    raw = power.get('persona_descriptions') if isinstance(power.get('persona_descriptions'), dict) else {}
    for avatar, item in raw.items():
        if isinstance(item, dict):
            descriptions[str(avatar)] = {k: item[k] for k in ('description', 'position', 'depth', 'role', 'lorebook', 'title')
                                         if isinstance(item.get(k), (str, int, float))}
    char_lore = []
    for item in wis.get('charLore') if isinstance(wis.get('charLore'), list) else []:
        if isinstance(item, dict) and isinstance(item.get('name'), str):
            char_lore.append({'name': item['name'], 'extraBooks': [str(b) for b in item.get('extraBooks') or []
                                                                  if isinstance(b, str)]})
    # 0.5.0: SillyTavern's global regex scripts (extension_settings.regex), known fields only.
    ext = data.get('extension_settings') if isinstance(data.get('extension_settings'), dict) else {}
    regex = []
    for item in (ext.get('regex') if isinstance(ext.get('regex'), list) else [])[:ST_REGEX_MAX]:
        if not isinstance(item, dict):
            continue
        script: dict[str, Any] = {}
        for key, kinds in ST_REGEX_FIELDS.items():
            value = item.get(key)
            ok = (bool in kinds) if isinstance(value, bool) else isinstance(value, kinds)
            if ok:
                script[key] = value[:ST_REGEX_TEXT] if isinstance(value, str) else value
        if isinstance(item.get('trimStrings'), list):
            script['trimStrings'] = [str(t)[:ST_REGEX_TEXT] for t in item['trimStrings'][:50] if isinstance(t, str)]
        if isinstance(item.get('placement'), list):
            script['placement'] = [int(p) for p in item['placement'][:10] if isinstance(p, int) and not isinstance(p, bool)]
        if 'findRegex' in script or 'scriptName' in script:
            regex.append(script)
    return {
        'regex': regex,
        'personas': strings(power.get('personas')),
        'persona_descriptions': descriptions,
        'default_persona': power.get('default_persona') if isinstance(power.get('default_persona'), str) else None,
        'world_info': {'globalSelect': [str(x) for x in wi.get('globalSelect') or [] if isinstance(x, str)]
                       if isinstance(wi.get('globalSelect'), list) else [],
                       'charLore': char_lore},
    }


def _st_rel_parts(rel: str) -> list[str]:
    if not rel or len(rel) > ST_PATH_MAX or any(ch in rel for ch in ('\x00', '\\', ':')) or rel.startswith('/'):
        raise StError(400, 'bad_path', 'invalid file path')
    parts = rel.split('/')
    if any(not p or p in ('.', '..') or p.startswith('.') for p in parts):
        raise StError(400, 'bad_path', 'invalid file path')
    return parts


def st_read(root: Path, rel: str, max_size: int = ST_MAX_FILE) -> tuple[bytes, str]:
    """(bytes, content type) of one file: <user>/<known folder>/<file> (chats one level deeper), or
    <user>/settings.json as the persona projection. Raises StError."""
    parts = _st_rel_parts(rel)
    users = dict(st_users(root))
    if parts[0] not in users:
        raise StError(404, 'not_found', 'no such user folder')
    folder = users[parts[0]]
    if parts[1:] == ['settings.json']:
        settings = folder / 'settings.json'
        try:
            if settings.is_symlink() or not settings.is_file():
                raise StError(404, 'not_found', 'this user folder has no settings.json')
            if settings.stat().st_size > max_size:
                raise StError(413, 'too_large', 'settings.json is too large')
            data = json.loads(settings.read_text(encoding='utf-8-sig'))
        except (OSError, ValueError):
            raise StError(404, 'not_found', 'settings.json could not be read') from None
        return json_bytes(st_personas(data)), 'application/json; charset=utf-8'
    if len(parts) < 3 or parts[1] not in ST_FOLDERS or len(parts) > (4 if parts[1] in ST_NESTED else 3):
        raise StError(403, 'bad_path', 'only files in the known SillyTavern folders can be read')
    ext = os.path.splitext(parts[-1])[1].lower()
    if ext not in ST_EXTENSIONS:
        raise StError(415, 'bad_type', f'files of type {ext or "(none)"} are not read')
    if not _st_plain_dir(folder, parts[1]):  # a linked kind folder is never followed out
        raise StError(404, 'not_found', 'file not found')
    try:
        base = Path(os.path.realpath(folder / parts[1]))
        target = Path(os.path.realpath(base.joinpath(*parts[2:])))
        if target == base or not target.is_relative_to(base) or not target.is_file():
            raise StError(404, 'not_found', 'file not found')
        size = target.stat().st_size
        if size > max_size:
            raise StError(413, 'too_large', f'the file is larger than {max_size // (1024 * 1024)} MB')
        with target.open('rb') as handle:
            data = handle.read(max_size + 1)
    except (OSError, ValueError):
        raise StError(404, 'not_found', 'the file could not be read') from None
    if len(data) > max_size:
        raise StError(413, 'too_large', 'the file grew while it was read')
    return data, ST_MIME[ext]


def st_suggest(home: Path | None = None, beside: Path | None = None) -> list[dict[str, Any]]:
    """SillyTavern folders in the usual places: under the home folder (and its Documents, Desktop,
    Downloads) and next to the Story Forge folder."""
    home = home if home is not None else Path(os.path.expanduser('~'))
    beside = beside if beside is not None else REPO_ROOT.parent
    names = ('SillyTavern', 'SillyTavern-Launcher/SillyTavern', 'SillyTavern-release', 'SillyTavern-staging')
    places = [home, home / 'Documents', home / 'Desktop', home / 'Downloads', beside]
    seen: set[str] = set()
    found = []
    for place in places:
        for name in names:
            candidate = place / name
            try:
                if not candidate.is_dir() or not _st_shaped(candidate):
                    continue
                real = os.path.realpath(candidate)
            except OSError:
                continue
            if os.path.normcase(real) in seen:
                continue
            seen.add(os.path.normcase(real))
            users = st_users(Path(real))
            found.append({'path': real, 'users': [u for u, _ in users],
                          'characters': sum(len(_st_files(p / 'characters')) for _, p in users)})
    return found


# --------------------------------------------------------------------------- sound (docs/AUDIO.md)
# Sound effects come from AssetForge (`assetforge run audio-sfx`, MOSS-SoundEffect v2) when it is
# installed: found by a capability probe (the ASSETFORGE environment variable, else `assetforge` on
# PATH), never assumed. Missing is an optional fallback, never an error. The launcher starts it with
# an argument list (never a shell string). The prompt never reaches the command line: it goes in a
# prompts file inside the work project, because `assetforge` on Windows is a .cmd file that cmd.exe
# parses, and cmd.exe does not honour the quoting Python adds. Each job is recorded by its PID; a
# cancel or a timeout stops that process and the processes it started (taskkill /T on Windows, the
# process group elsewhere), never anything found by name.

SOUND_TIMEOUT = 600.0          # seconds one sound-effect job may run (first use loads the model)
SOUND_PROBE_TIMEOUT = 30.0     # seconds `assetforge --version` / `providers --json` may take
# doctor and capabilities only report on sound: they wait this long, not the job path's 30 s.
# `assetforge providers --json` sweeps every provider (Blender, GIMP, Godot...) and took 20 s on
# a busy machine, which made a plain doctor run take as long.
SOUND_REPORT_TIMEOUT = 10.0
SOUND_STATUS_TTL = 60.0        # seconds the probe result is reused
SOUND_GPU_WAIT = '120'         # seconds our jobs wait for the card, once for another AssetForge job (its default: hours)
                               # and once for memory another program holds (since 0.35.0; its default: 300)
SOUND_MAX_SECONDS = 30         # MOSS-SoundEffect v2 makes at most 30 s
SOUND_MAX_TAKES = 4
SOUND_PROMPT_MAX = 400
SOUND_PORTS = (8188, *range(7820, 7833))  # standalone ComfyUI, then SwarmUI's ComfyUI backends
SOUND_JOB_RE = re.compile(r'^[A-Za-z0-9_-]{1,64}$')
AUDIO_MIME = {'.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg',
              '.flac': 'audio/flac'}
# Characters cmd.exe treats specially; none may appear in an argument handed to a .cmd/.bat file.
CMD_UNSAFE = re.compile(r'["&|<>^%!\r\n]')


class SoundError(Exception):
    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.code = code


def default_sound_work() -> Path:
    import tempfile
    return Path(tempfile.gettempdir()) / 'storyforge-sound'


def find_assetforge(environ: dict[str, str] | None = None) -> list[str] | None:
    """The command that runs AssetForge, as an argument list, or None. ASSETFORGE (a path to the
    executable, or to a .py entry run with this Python) wins over PATH."""
    import shutil
    env = os.environ if environ is None else environ
    given = (env.get('ASSETFORGE') or '').strip().strip('"')
    if given:
        path = Path(given)
        if path.is_file():
            return [sys.executable, str(path)] if path.suffix.lower() == '.py' else [str(path)]
        found = shutil.which(given)
        return [found] if found else None
    found = shutil.which('assetforge')
    return [found] if found else None


# --------------------------------------------------------------------------- local forges (0.5.0)
# The Backroom forge (a local text advisor plus the Hermes picture reader) gives the
# second opinion on replies and pictures. Story Forge never bundles or edits it: it finds it,
# reads its preset (system preamble, sampling, logit-bias words) and asks it to start a server.
# GET /api/forges, POST /api/forges/backroom/start {"target": "text"|"vision"}.

BACKROOM_TEXT_PORT = 8081
BACKROOM_VISION_PORT = 8080
FORGE_START_TIMEOUT = 300.0    # loading a 14B model from disk on a cold start
FORGE_PRESET_MAX = 256 * 1024


def find_backroom(environ: dict[str, str] | None = None, beside: Path | None = None) -> list[str] | None:
    """The command that runs the Backroom forge CLI, as an argument list, or None. BACKROOM_FORGE
    (backroom.py, its folder, or a launcher) wins, then `backroom-forge` on PATH, then a
    Backroom-Forge folder beside Story Forge's own folder."""
    import shutil
    env = os.environ if environ is None else environ
    given = (env.get('BACKROOM_FORGE') or '').strip().strip('"')
    if given:
        path = Path(given)
        if path.is_dir():
            path = path / 'backroom.py'
        if path.is_file():
            return [sys.executable, str(path)] if path.suffix.lower() == '.py' else [str(path)]
        found = shutil.which(given)
        return [found] if found else None
    found = shutil.which('backroom-forge')
    if found:
        return [found]
    near = (REPO_ROOT.parent if beside is None else beside) / 'Backroom-Forge' / 'backroom.py'
    return [sys.executable, str(near)] if near.is_file() else None


def backroom_root(cmd: list[str] | None) -> Path | None:
    """The forge folder a command runs from (backroom.py's folder or a launcher's). A launcher
    shim elsewhere (a tool bundle's bin folder on PATH) that names the forge's own launcher or
    backroom.py points at that folder instead, so the preset is found."""
    if not cmd:
        return None
    last = Path(cmd[-1])
    if not last.is_file():
        return None
    if (last.parent / 'presets').is_dir() or last.suffix.lower() == '.py':
        return last.parent
    try:
        text = last.read_text(encoding='utf-8', errors='replace')[:FORGE_PRESET_MAX] if last.stat().st_size <= FORGE_PRESET_MAX else ''
    except OSError:
        text = ''
    for found in re.findall(r'"([^"%]*?(?:backroom-forge\.cmd|backroom\.py))"', text):
        target = Path(found)
        if target.is_absolute() and target.is_file() and (target.parent / 'presets').is_dir():
            return target.parent
    return last.parent


def backroom_preset(root: Path | None) -> dict[str, Any] | None:
    """The forge's bundled preset: name, system preamble, sampling and the logit-bias words.
    None when it cannot be read. Only these fields leave the server."""
    if root is None:
        return None
    path = root / 'presets' / 'backroom-advisor.json'
    try:
        if path.stat().st_size > FORGE_PRESET_MAX:
            return None
        doc = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return None
    if not isinstance(doc, dict):
        return None
    sampling = doc.get('sampling') if isinstance(doc.get('sampling'), dict) else {}
    bias = []
    for item in doc.get('logit_bias') if isinstance(doc.get('logit_bias'), list) else []:
        if isinstance(item, dict) and isinstance(item.get('text'), str) and isinstance(item.get('value'), (int, float)):
            bias.append({'text': item['text'][:80], 'value': max(-100, min(100, float(item['value'])))})
    return {'name': str(doc.get('name') or 'Backroom preset')[:120],
            'systemPreamble': str(doc.get('system_preamble') or '')[:20000],
            'sampling': {k: float(v) for k, v in sampling.items()
                         if k in ('temperature', 'top_p', 'min_p', 'top_k') and isinstance(v, (int, float))},
            'logitBias': bias[:64]}


def _llama_summary(port: int) -> dict[str, Any]:
    url = f'http://{BIND_HOST}:{port}/v1'
    if not _port_open(port):
        return {'url': url, 'up': False, 'loading': False, 'model': None, 'role': None}
    found = _detect_llamacpp(port, {'id': 'backroom' if port == BACKROOM_TEXT_PORT else 'llamacpp'})
    # A llama-server still loading its model listens and answers /health with 503: it is on its
    # way up, so callers wait instead of starting a second one or swapping the GPU.
    loading = not found.get('ok') and _call(port, 'GET', '/health')[0] == 503
    return {'url': url, 'up': bool(found.get('ok')), 'loading': loading, 'model': found.get('loadedModel'),
            'role': found.get('role'), 'context': found.get('context')}


def forges_report(cmd: list[str] | None | Any = ...) -> dict[str, Any]:
    """What the launcher knows about the local forges: found or not, servers up, the preset."""
    cmd = find_backroom() if cmd is ... else cmd
    root = backroom_root(cmd)
    return {'backroom': {'found': bool(cmd), 'text': _llama_summary(BACKROOM_TEXT_PORT),
                         'vision': _llama_summary(BACKROOM_VISION_PORT), 'preset': backroom_preset(root)}}


def start_backroom(cmd: list[str], target: str, timeout: float = FORGE_START_TIMEOUT) -> tuple[bool, str]:
    """Bring one forge server up through the forge's own CLI. Text and vision share the card, so
    the other one is stopped first (the forge's own swap order). (ok, message); never throws."""
    if target not in ('text', 'vision'):
        return False, 'target must be text or vision'
    steps = (['stop-vision'], ['start']) if target == 'text' else (['stop'], ['start-vision'])
    root = backroom_root(cmd)
    message = ''
    for args in steps:
        code, out, err = _run_tool(cmd, args, root, timeout)
        message = one_line_tail(err or out)
        if code != 0 and args[0].startswith('start'):
            return False, message or f'the forge exited with {code}'
    return True, message


def one_line_tail(text: str, limit: int = 300) -> str:
    """The last non-empty line of a tool's output, without machine paths' drive or home prefix."""
    lines = [ln.strip() for ln in str(text or '').splitlines() if ln.strip()]
    tail = lines[-1] if lines else ''
    tail = re.sub(r'[A-Za-z]:\\[^\s"\']+', '<path>', tail)
    return tail[:limit]


def _is_batch(cmd: list[str]) -> bool:
    return bool(cmd) and Path(cmd[0]).suffix.lower() in ('.cmd', '.bat')


def _sound_env() -> dict[str, str]:
    env = dict(os.environ)
    # A value the user set wins: AssetForge's own messages name these variables as the way to wait longer.
    for name in ('ASSETFORGE_AUDIO_GPU_WAIT', 'ASSETFORGE_GPU_MEMORY_WAIT'):
        if not env.get(name, '').strip():
            env[name] = SOUND_GPU_WAIT
    env['PYTHONIOENCODING'] = 'utf-8'
    return env


def _popen_flags() -> dict[str, Any]:
    import subprocess
    if os.name == 'nt':
        return {'creationflags': getattr(subprocess, 'CREATE_NEW_PROCESS_GROUP', 0) | getattr(subprocess, 'CREATE_NO_WINDOW', 0)}
    return {'start_new_session': True}


def stop_process_tree(proc: Any) -> None:
    """Stop one process we started and its children, by its PID. Never throws."""
    import subprocess
    if proc is None or proc.poll() is not None:
        return
    try:
        if os.name == 'nt':
            subprocess.run(['taskkill', '/PID', str(proc.pid), '/T', '/F'], capture_output=True, timeout=20,
                           stdin=subprocess.DEVNULL, **_popen_flags())
        else:
            import signal
            os.killpg(proc.pid, signal.SIGKILL)
    except (OSError, subprocess.SubprocessError):
        pass
    try:
        if proc.poll() is None:
            proc.kill()
        proc.wait(timeout=10)
    except (OSError, subprocess.SubprocessError):
        pass


def _run_tool(cmd: list[str], args: list[str], cwd: Path | None, timeout: float) -> tuple[int, str, str]:
    import subprocess
    argv = [*cmd, *args]
    if _is_batch(cmd) and any(CMD_UNSAFE.search(a) for a in argv[1:]):
        return 2, '', 'an argument holds a character cmd.exe would interpret'
    try:
        proc = subprocess.Popen(argv, cwd=str(cwd) if cwd else None, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                stdin=subprocess.DEVNULL, env=_sound_env(), **_popen_flags())
    except OSError as exc:
        return 127, '', f'{type(exc).__name__}'
    try:
        out, err = proc.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        stop_process_tree(proc)
        return 124, '', 'timed out'
    return proc.returncode, out.decode('utf-8', 'replace'), err.decode('utf-8', 'replace')


def _first_json(text: str) -> Any:
    text = text.strip()
    try:
        return json.loads(text)
    except ValueError:
        start = text.find('{')
        if start < 0:
            return None
        try:
            return json.loads(text[start:])
        except ValueError:
            return None


def assetforge_status(cmd: list[str] | None, timeout: float = SOUND_PROBE_TIMEOUT) -> dict[str, Any]:
    """{found, ready, version, reason}: is AssetForge there, and is its sound-effect runtime ready
    (`assetforge providers --json`, provider audio-sfx available)? No paths in the answer."""
    import concurrent.futures
    if not cmd:
        return {'found': False, 'ready': False, 'version': '',
                'reason': 'AssetForge was not found (set ASSETFORGE or put assetforge on PATH).'}
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        ver_f = pool.submit(_run_tool, cmd, ['--version'], None, timeout)
        prov_f = pool.submit(_run_tool, cmd, ['providers', '--json'], None, timeout)
        code_v, out_v, _err_v = ver_f.result()
        code_p, out_p, _err_p = prov_f.result()
    version = ''
    if code_v == 0:
        match = re.search(r'(\d+\.\d+[\w.+-]*)', out_v)
        version = match.group(1) if match else ''
    data = _first_json(out_p) if code_p == 0 else None
    providers = data.get('providers') if isinstance(data, dict) else None
    sfx = None
    if isinstance(providers, dict):
        sfx = providers.get('audio-sfx')
    elif isinstance(providers, list):
        sfx = next((p for p in providers if isinstance(p, dict) and p.get('id') == 'audio-sfx'), None)
    if code_v != 0 and code_p != 0:
        why = (f'AssetForge did not answer within {timeout:g} s.' if code_v == 124 or code_p == 124
               else 'AssetForge was found but did not answer.')
        return {'found': True, 'ready': False, 'version': '', 'reason': why}
    if code_p == 124:
        return {'found': True, 'ready': False, 'version': version,
                'reason': f'assetforge providers --json did not answer within {timeout:g} s; the sound endpoint asks again when used.'}
    if not isinstance(sfx, dict):
        return {'found': True, 'ready': False, 'version': version,
                'reason': 'This AssetForge has no audio-sfx provider (update AssetForge).'}
    if not sfx.get('available'):
        return {'found': True, 'ready': False, 'version': version,
                'reason': 'The sound-effect runtime is not installed: assetforge audio-setup sfx'}
    return {'found': True, 'ready': True, 'version': version, 'reason': ''}


def ensure_sound_project(cmd: list[str], work: Path, timeout: float = SOUND_PROBE_TIMEOUT) -> None:
    """AssetForge runs recipes inside a project; the launcher keeps one in its work folder."""
    if (work / 'assetforge.json').is_file():
        return
    work.mkdir(parents=True, exist_ok=True)
    code, _out, _err = _run_tool(cmd, ['init', '--json', '.'], work, timeout)
    if code != 0 or not (work / 'assetforge.json').is_file():
        raise SoundError(500, 'sfx_failed', 'AssetForge could not create its work project')


def _clean_message(text: str, work: Path) -> str:
    """An error from AssetForge without this machine's paths."""
    msg = str(text or '').replace(str(work), '<work>').replace(str(work).replace('\\', '/'), '<work>')
    msg = re.sub(r'[A-Za-z]:[\\/][^\s"\']+', '<path>', msg)
    msg = re.sub(r'(?<![\w<])/(?:home|Users|tmp|var)/[^\s"\']+', '<path>', msg)
    msg = msg.strip()
    # A long list of programs sits in the middle; how to help yourself is at the end.
    return msg if len(msg) <= 500 else f'{msg[:240].rstrip()} ... {msg[-250:].lstrip()}'


def sound_prompt(text: Any) -> str:
    """One line, no control characters, at most SOUND_PROMPT_MAX characters."""
    return re.sub(r'\s+', ' ', re.sub(r'[\x00-\x1f\x7f]+', ' ', str(text or ''))).strip()[:SOUND_PROMPT_MAX]


def run_sfx(cmd: list[str], work: Path, *, prompt: str, seconds: int, takes: int, seed: int, job: str,
            timeout: float = SOUND_TIMEOUT, on_start: Callable[[Any], None] | None = None,
            cancelled: Callable[[], bool] | None = None) -> tuple[bytes, str]:
    """Run `assetforge run audio-sfx` for one prompt and return (file bytes, mime). The asset folder
    it made is removed afterwards. Raises SoundError."""
    import shutil
    import subprocess
    ensure_sound_project(cmd, work)
    prompts = work / f'prompts-{job}.json'
    prompts.write_text(json.dumps({'cue': prompt}, ensure_ascii=False), encoding='utf-8')
    args = ['run', '--json', 'audio-sfx', '--input', f'prompts={prompts.name}', '--set', f'seconds={seconds}',
            '--set', f'takes={takes}', '--set', f'seed={seed}', '--asset', f'sf-{job}']
    argv = [*cmd, *args]
    if _is_batch(cmd) and any(CMD_UNSAFE.search(a) for a in argv[1:]):
        prompts.unlink(missing_ok=True)
        raise SoundError(500, 'sfx_failed', 'an argument holds a character cmd.exe would interpret')
    asset_dir: Path | None = None
    try:
        try:
            proc = subprocess.Popen(argv, cwd=str(work), stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                    stdin=subprocess.DEVNULL, env=_sound_env(), **_popen_flags())
        except OSError as exc:
            raise SoundError(503, 'sfx_unavailable', f'AssetForge could not be started ({type(exc).__name__})') from exc
        if on_start:
            on_start(proc)
        try:
            out, err = proc.communicate(timeout=timeout)
        except subprocess.TimeoutExpired:
            stop_process_tree(proc)
            raise SoundError(504, 'sfx_timeout', f'the sound effect took longer than {int(timeout)} s and was stopped')
        if cancelled and cancelled():
            raise SoundError(409, 'sfx_cancelled', 'the sound effect was cancelled')
        text = out.decode('utf-8', 'replace')
        data = _first_json(text)
        asset = data.get('asset') if isinstance(data, dict) else None
        artifacts = asset.get('artifacts') if isinstance(asset, dict) else None
        audio = next((a for a in (artifacts or []) if isinstance(a, dict) and a.get('role') == 'audio' and a.get('path')), None)
        # Exit 0 = done; 5 = done, but a check of the asset failed (a CLAP score under the bar):
        # the file is still there and is used. Anything else is a failure.
        if proc.returncode not in (0, 5) or audio is None:
            why = ''
            if isinstance(data, dict) and isinstance(data.get('error'), dict):
                why = str(data['error'].get('message') or '')
            if not why:
                why = (err.decode('utf-8', 'replace').strip().splitlines() or [''])[-1]
            raise SoundError(502, 'sfx_failed', _clean_message(why, work) or f'AssetForge exited with code {proc.returncode}')
        root = work.resolve()
        target = (root / str(audio['path'])).resolve()
        if not target.is_relative_to(root) or not target.is_file():
            raise SoundError(502, 'sfx_failed', 'AssetForge reported a sound file outside its project')
        rel = target.relative_to(root).parts
        if len(rel) >= 2 and rel[0] == 'assets':
            asset_dir = root / rel[0] / rel[1]
        body = target.read_bytes()
        return body, AUDIO_MIME.get(target.suffix.lower(), 'application/octet-stream')
    finally:
        prompts.unlink(missing_ok=True)
        if asset_dir is not None and asset_dir.is_dir() and asset_dir.resolve().is_relative_to(work.resolve()):
            shutil.rmtree(asset_dir, ignore_errors=True)


def probe_comfy_audio(ports: Iterable[int] = SOUND_PORTS) -> list[dict[str, Any]]:
    """ComfyUI servers on the usual ports ({url, version}), all asked at once."""
    import concurrent.futures
    ports = list(ports)
    if not ports:
        return []

    def one(port: int) -> dict[str, Any] | None:
        if not _port_open(port):
            return None
        status, stats = _call(port, 'GET', '/api/system_stats')
        if status != 200 or not isinstance(stats, dict) or not isinstance(stats.get('system'), dict):
            return None
        return {'url': f'http://{BIND_HOST}:{port}', 'version': str(stats['system'].get('comfyui_version') or '')}

    with concurrent.futures.ThreadPoolExecutor(max_workers=len(ports)) as pool:
        return [r for r in pool.map(one, ports) if r]


def sound_report(probe: bool = True, cmd: list[str] | None | Any = ..., ports: Iterable[int] = SOUND_PORTS,
                 timeout: float = SOUND_REPORT_TIMEOUT) -> dict[str, Any]:
    """What doctor and capabilities say about sound: AssetForge for effects, ComfyUI for music.
    AssetForge gets `timeout` seconds to answer; a slower one is reported as not answering in time
    (POST /api/sound/sfx asks again with the full SOUND_PROBE_TIMEOUT)."""
    routes = {'music': 'ACE-Step 1.5 through ComfyUI (the app asks /object_info for the nodes and files)',
              'sfx': 'AssetForge audio-sfx (MOSS-SoundEffect v2) through POST /api/sound/sfx, '
                     'else Stable Audio Open through ComfyUI when the server has it',
              'video': 'picture to video through the picture server (ComfyUI video workflow or a SwarmUI video model)'}
    if not probe:
        return {'probed': False, 'routes': routes, 'assetforge': None, 'comfyui': None}
    tool = find_assetforge() if cmd is ... else cmd
    import concurrent.futures
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        af_f = pool.submit(assetforge_status, tool, timeout)
        comfy_f = pool.submit(probe_comfy_audio, ports)
        af = af_f.result()
        comfy = comfy_f.result()
    af = {**af, 'path': tool[-1] if tool else None}
    return {'probed': True, 'routes': routes, 'assetforge': af, 'comfyui': comfy}


def find_node() -> str | None:
    import shutil
    return shutil.which('node')


def find_browser() -> str | None:
    """Microsoft Edge or Chrome for the headless self-test (the search tests/e2e/smoke.py makes)."""
    import shutil
    candidates = []
    for env in ('PROGRAMFILES(X86)', 'PROGRAMFILES', 'LOCALAPPDATA'):
        base = os.environ.get(env)
        if base:
            candidates.append(Path(base) / 'Microsoft' / 'Edge' / 'Application' / 'msedge.exe')
    for env in ('PROGRAMFILES', 'PROGRAMFILES(X86)', 'LOCALAPPDATA'):
        base = os.environ.get(env)
        if base:
            candidates.append(Path(base) / 'Google' / 'Chrome' / 'Application' / 'chrome.exe')
    for candidate in candidates:
        if candidate.exists():
            return str(candidate)
    for name in ('msedge', 'microsoft-edge', 'google-chrome', 'chrome', 'chromium', 'chromium-browser'):
        found = shutil.which(name)
        if found:
            return found
    return None


DOCTOR_GROUPS = ('toolchain', 'payload', 'library', 'port')
APP_REF_RE = re.compile(r"""<(?:script|link)\b[^>]*?\b(?:src|href)\s*=\s*["']([^"']+)["']""", re.I)
EXTERNAL_REF_RE = re.compile(r'^(?:[a-z][a-z0-9+.-]*:|//|#)', re.I)
RESTORE_APP_FIX = ('Restore the app folder: `git checkout -- app` in a Git checkout, or unpack '
                   'StoryForge-<version>.zip again over the whole folder')


JS_IMPORT_RE = re.compile(r"""(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.{1,2}/[^'"\s]+\.m?js)['"]""")


def missing_imports(app: Path, entries: Iterable[str]) -> list[str]:
    """Relative ES module imports, followed from the entry modules, whose file is missing.
    Static `import ... from './x.js'`, `import './x.js'` and `import('./x.js')` with a literal path."""
    root = app.resolve()
    seen: set[Path] = set()
    missing: list[str] = []
    queue = [root / entry for entry in entries]
    while queue:
        path = queue.pop()
        if path in seen:
            continue
        seen.add(path)
        text = _read_text(path)
        if text is None:
            continue
        for ref in JS_IMPORT_RE.findall(text):
            target = (path.parent / ref).resolve()
            if not target.is_relative_to(root):
                continue
            if target.is_file():
                queue.append(target)
            else:
                rel = target.relative_to(root).as_posix()
                if rel not in missing:
                    missing.append(rel)
    return missing


def _issue(check: str, message: str, fix: str) -> dict[str, str]:
    return {'check': check, 'message': message, 'fix': fix}


def check_payload(app: Path, expected_version: str) -> tuple[dict[str, Any], list[dict[str, str]],
                                                             list[dict[str, str]]]:
    """Is the app folder present, complete and from the same release as this server?"""
    problems: list[dict[str, str]] = []
    warnings: list[dict[str, str]] = []
    missing: list[str] = []
    index = app / 'index.html'
    version = app_version_strict(app)
    if not index.is_file():
        problems.append(_issue('index_html', f'app/index.html is missing in {app}', RESTORE_APP_FIX))
    else:
        try:
            text = index.read_text(encoding='utf-8', errors='replace')
        except OSError:
            text = ''
        modules = []
        for ref in APP_REF_RE.findall(text):
            if EXTERNAL_REF_RE.match(ref):
                continue  # data:, http(s):, protocol-relative and fragment references are not files
            rel = ref.split('?', 1)[0].split('#', 1)[0]
            while rel.startswith('./'):
                rel = rel[2:]
            if rel and not (app / rel).is_file():
                missing.append(rel)
            elif rel.endswith(('.js', '.mjs')):
                modules.append(rel)
        # Follow the module graph from the entry scripts, so a partial copy (or a release built
        # without a file the code imports) is caught here and not as a blank page.
        missing.extend(m for m in missing_imports(app, modules) if m not in missing)
    if version is None:
        problems.append(_issue('version_js', f'app/js/version.js is missing or has no VERSION in {app}',
                               RESTORE_APP_FIX))
    elif expected_version not in ('', 'unknown') and version != expected_version:
        problems.append(_issue(
            'version_match', f'app/js/version.js says {version} but the server is {expected_version}',
            'The app folder and the server come from different releases. Update both together: '
            '`git pull` in a Git checkout, or unpack one StoryForge-<version>.zip over the whole folder'))
    views = parse_views(app)
    if views['source_ok']:
        missing.extend(f'js/ui/views/{name}.js' for name in views['missing_files'])
    elif index.is_file():
        warnings.append(_issue('router', 'could not read the view list from app/js/ui/router.js',
                               RESTORE_APP_FIX))
    if missing:
        shown = ', '.join(missing[:5]) + (f' and {len(missing) - 5} more' if len(missing) > 5 else '')
        problems.append(_issue('app_files', f'{len(missing)} app file(s) missing: {shown}', RESTORE_APP_FIX))
    info = {'path': str(app), 'index_html': index.is_file(), 'version_js': version is not None,
            'app_version': version, 'server_version': expected_version, 'missing': missing}
    return info, problems, warnings


def configured_path_warnings(environ: dict[str, str] | None = None) -> list[tuple[str, dict[str, str]]]:
    """[(doctor group, warning)] for each configured path (environment variable) that no longer
    leads anywhere. Every one of them is optional, so none is a problem."""
    env = os.environ if environ is None else environ
    found: list[tuple[str, dict[str, str]]] = []
    library = (env.get('STORYFORGE_LIBRARY') or '').strip().strip('"')
    if library and not Path(library).expanduser().exists():
        found.append(('library', _issue(
            'configured', f'STORYFORGE_LIBRARY points at a folder that does not exist: {library} '
                          '(serve creates it empty)',
            'Point STORYFORGE_LIBRARY at your library folder, or remove it to use the library/ folder beside the app')))
    for name, finder, what in (('ASSETFORGE', find_assetforge, 'sound effects stay off'),
                               ('BACKROOM_FORGE', find_backroom, 'the second opinion cannot start the Backroom forge')):
        given = (env.get(name) or '').strip().strip('"')
        if given and finder(env) is None:
            found.append(('toolchain', _issue(
                'configured', f'{name} is set to {given}, which is neither a file nor a command on PATH ({what})',
                f'Set {name} to the tool\'s current path, or remove it so Story Forge looks on PATH')))
    return found


def doctor_report(app_dir: Path | str | None = None, library_dir: Path | str | None = None,
                  port: int = DEFAULT_PORT, online: bool = False,
                  local_targets: Iterable[Iterable[Any]] | None = None,
                  tools: dict[str, str | None] | None = None,
                  sound: dict[str, Any] | None = None,
                  environ: dict[str, str] | None = None) -> dict[str, Any]:
    """Health split by cause. `tools` ({'node': path|None, 'browser': path|None}), `sound` (a
    sound_report) and `environ` are injectable for tests. Sound is information, never a problem: every
    sound route is optional. A configured path that is gone is a warning with its fix."""
    import concurrent.futures
    import platform
    app = Path(app_dir or DEFAULT_APP_DIR)
    library = Path(library_dir or DEFAULT_LIBRARY_DIR)
    targets = [local_target(t) for t in (LOCAL_SERVERS if local_targets is None else local_targets)]
    version = read_version(app)
    present = (app / 'index.html').is_file()
    writable = library_writable(library)
    py_ok = sys.version_info >= (3, 10)

    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, len(targets) + 5)) as pool:
        port_future = pool.submit(probe_port, port)
        tools_future = None if tools is not None else (pool.submit(find_node), pool.submit(find_browser))
        # ComfyUI is already in `local`; only AssetForge is probed here (no extra ports).
        sound_future = None if sound is not None else pool.submit(sound_report, True, ..., ())
        local_futures = [(name, p, path, pool.submit(probe_local, (name, p, path, ident), 2.0))
                         for name, p, path, ident in targets]
        online_futures = []
        if online:
            for name, url in ONLINE_TARGETS:
                parts = urlsplit(url)
                online_futures.append((name, url, pool.submit(
                    probe_http, parts.hostname or '', parts.port or 443, parts.path or '/', 5.0, True)))
        port_state = port_future.result()
        if tools is None:
            tools = {'node': tools_future[0].result(), 'browser': tools_future[1].result()}  # type: ignore[index]
        if sound is None:
            sound = sound_future.result()  # type: ignore[union-attr]
        local = [{'name': name, 'url': f'http://{BIND_HOST}:{p}{path}', 'up': fut.result()}
                 for name, p, path, fut in local_futures]
        online_result = None
        if online:
            online_result = {}
            for name, url, fut in online_futures:
                up, detail = fut.result()
                online_result[name] = {'url': url, 'up': up, 'detail': detail}

    issues: dict[str, dict[str, list[dict[str, str]]]] = {g: {'problems': [], 'warnings': []} for g in DOCTOR_GROUPS}
    toolchain = issues['toolchain']
    if not py_ok:
        toolchain['problems'].append(_issue(
            'python', f'Python {platform.python_version()} is too old; 3.10 or newer is required',
            'Install Python 3.10 or newer from https://www.python.org/downloads/ and start StoryForge.cmd again'))
    if not tools.get('node'):
        toolchain['warnings'].append(_issue(
            'node', 'Node.js was not found; only the engine tests (node --test tests/) need it',
            'Install Node.js 20 or newer from https://nodejs.org/ to run the engine tests; the app does not need it'))
    if not tools.get('browser'):
        toolchain['warnings'].append(_issue(
            'browser', 'no Microsoft Edge or Chrome found; only the headless self-test (tests/e2e/smoke.py) needs it',
            'Install Microsoft Edge or Google Chrome, or run python tests/e2e/smoke.py --browser <path>'))
    payload, payload_problems, payload_warnings = check_payload(app, server_version())
    issues['payload']['problems'].extend(payload_problems)
    issues['payload']['warnings'].extend(payload_warnings)
    for group, item in configured_path_warnings(environ):
        issues[group]['warnings'].append(item)
    if not writable:
        issues['library']['problems'].append(_issue(
            'writable', f'library folder is not writable: {library}',
            'Pick a writable folder: storyforge serve --library <folder> (or set STORYFORGE_LIBRARY)'))
    if port_state == 'other':
        other = 7710 if port != 7710 else 7711
        issues['port']['problems'].append(_issue(
            'free', f'port {port} is used by another program',
            f'Start on another port: storyforge serve --port {other} (or --port 0 for any free port)'))
    groups = {g: {'ok': not issues[g]['problems'], 'problems': issues[g]['problems'],
                  'warnings': issues[g]['warnings']} for g in DOCTOR_GROUPS}
    ok = all(group['ok'] for group in groups.values())
    return {
        'ok': ok,
        'health': {'ok': ok, 'groups': groups},
        'version': version,
        'python': platform.python_version(),
        'app': {'path': str(app), 'present': present},
        'library': {'path': str(library), 'writable': writable},
        'port': {'number': port, 'state': port_state},
        'local': local,
        'online': online_result,
        'toolchain': {'python': platform.python_version(), 'python_ok': py_ok,
                      'node': tools.get('node'), 'browser': tools.get('browser')},
        'payload': payload,
        # Optional sound routes (docs/AUDIO.md): AssetForge for effects; ComfyUI shows under `local`.
        'sound': sound,
        # Flat message lists, kept for callers of the 0.1.0 shape; the fixes are in health.groups.
        'problems': [p['message'] for g in DOCTOR_GROUPS for p in groups[g]['problems']],
        'warnings': [w['message'] for g in DOCTOR_GROUPS for w in groups[g]['warnings']],
    }


def format_doctor(report: dict[str, Any]) -> str:
    tools = report.get('toolchain') or {}
    lines = ['Story Forge doctor',
             f"  version  {report['version']}",
             f"  python   {report['python']}",
             f"  node     {tools.get('node') or 'not found (engine tests only)'}",
             f"  browser  {tools.get('browser') or 'not found (self-test only)'}",
             f"  app      {report['app']['path']} ({'ok' if report['app']['present'] else 'index.html missing'})",
             f"  library  {report['library']['path']} ({'writable' if report['library']['writable'] else 'NOT writable'})",
             f"  port     {report['port']['number']} {report['port']['state']}"]
    for item in report['local']:
        kind = LOCAL_SERVER_KINDS.get(item['name'], '')
        lines.append(f"  local    {kind:<5} {item['name']:<26} {item['url']:<28} {'up' if item['up'] else 'down'}")
    af = (report.get('sound') or {}).get('assetforge')
    if isinstance(af, dict):
        if af.get('ready'):
            state = f"ready{' ' + af['version'] if af.get('version') else ''} ({af.get('path')})"
        elif af.get('found'):
            state = f"found, not ready: {af.get('reason')}"
        else:
            state = 'not found (optional: sound effects stay off)'
        lines.append(f"  sound    sfx   AssetForge {state}")
    if report['online'] is None:
        lines.append('  online   not checked (use --online)')
    else:
        for name, item in report['online'].items():
            lines.append(f"  online   {name:<26} {'up' if item['up'] else 'down'} ({item['detail']})")
    groups = report['health']['groups']
    lines.append('  health   ' + '  '.join(f"{g} {'ok' if groups[g]['ok'] else 'FAIL'}" for g in groups))
    for kind, title in (('problems', 'Problems'), ('warnings', 'Warnings')):
        entries = [(g, item) for g in groups for item in groups[g][kind]]
        if entries:
            lines.append(f'{title}:')
            for group, item in entries:
                lines.append(f"  - [{group}] {item['message']}")
                lines.append(f"    fix: {item['fix']}")
    lines.append('Result: ready' if report['ok'] else 'Result: NOT ready')
    return '\n'.join(lines)


# --------------------------------------------------------------------------- app facts from the JS sources
# capabilities, route and doctor read these from the app's own modules, so a view or provider added
# there shows up here without a hand-kept list. The parsers are defensive: a file another change
# left half-edited gives a warning and an empty list, never a crash.

_JS_STRING_RE = re.compile(r"'((?:\\.|[^'\\])*)'|\"((?:\\.|[^\"\\])*)\"")
_JS_FIELD_VALUE = r"""('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|true|false|-?\d+(?:\.\d+)?)"""


def _read_text(path: Path) -> str | None:
    try:
        return path.read_text(encoding='utf-8')
    except (OSError, UnicodeDecodeError):
        return None


def _js_unquote(match: re.Match[str]) -> str:
    raw = match.group(1) if match.group(1) is not None else match.group(2)
    return re.sub(r'\\(.)', r'\1', raw)


def _js_skip(src: str, i: int) -> int | None:
    """When a string or comment starts at src[i], the index just after it; else None."""
    ch = src[i]
    if ch in '\'"`':
        j = i + 1
        while j < len(src) and src[j] != ch:
            j += 2 if src[j] == '\\' else 1
        return j + 1
    if src.startswith('//', i):
        end = src.find('\n', i)
        return len(src) if end < 0 else end
    if src.startswith('/*', i):
        end = src.find('*/', i + 2)
        return len(src) if end < 0 else end + 2
    return None


def _js_balanced(src: str, start: int) -> str | None:
    """The bracketed block that opens at src[start], skipping strings and comments; None when unbalanced."""
    pairs = {'[': ']', '{': '}', '(': ')'}
    stack: list[str] = []
    i = start
    while i < len(src):
        skip = _js_skip(src, i)
        if skip is not None:
            i = skip
            continue
        ch = src[i]
        if ch in pairs:
            stack.append(pairs[ch])
        elif ch in ')]}':
            if not stack or stack.pop() != ch:
                return None
            if not stack:
                return src[start:i + 1]
        i += 1
    return None


def js_const_block(src: str, name: str) -> str | None:
    """The array or object literal of `export const <name> = [...]` (Object.freeze(...) allowed)."""
    match = re.search(r'\bexport\s+const\s+' + re.escape(name) + r'\s*=\s*(?:Object\.freeze\(\s*)?([\[{])', src)
    return _js_balanced(src, match.start(1)) if match else None


def js_string_list(src: str | None, name: str) -> list[str] | None:
    """The string items of `export const <name> = [...]`; None when it is missing or not an array."""
    block = js_const_block(src, name) if src else None
    if block is None or not block.startswith('['):
        return None
    return [_js_unquote(m) for m in _JS_STRING_RE.finditer(block)]


def js_objects(block: str) -> list[str]:
    """The top-level {...} literals inside an array block, also inside calls such as tpl({...})."""
    out: list[str] = []
    i = 1
    while i < len(block) - 1:
        skip = _js_skip(block, i)
        if skip is not None:
            i = skip
            continue
        if block[i] == '{':
            obj = _js_balanced(block, i)
            if obj is None:
                break
            out.append(obj)
            i += len(obj)
            continue
        i += 1
    return out


def js_field(obj: str, key: str) -> Any:
    """A literal `key: 'x' | true | false | 12` in an object literal; None when absent or not a literal."""
    match = re.search(r'(?:^|[{,\s])' + re.escape(key) + r'\s*:\s*' + _JS_FIELD_VALUE, obj)
    if not match:
        return None
    value = match.group(1)
    if value[0] in '\'"':
        return _js_unquote(_JS_STRING_RE.match(value))  # type: ignore[arg-type]
    if value in ('true', 'false'):
        return value == 'true'
    return float(value) if '.' in value else int(value)


def js_resolve_const(src: str, name: str, folder: Path, depth: int = 0) -> Any:
    """The literal value of constant `name`: declared in src, or imported from a module in folder."""
    match = re.search(r'\bconst\s+' + re.escape(name) + r'\s*=\s*' + _JS_FIELD_VALUE, src)
    if match:
        return js_field(f'{{v: {match.group(1)}}}', 'v')
    for imp in re.finditer(r'import\s*\{([^}]*)\}\s*from\s*[\'"](\./[^\'"]+)[\'"]', src):
        names = [part.strip().split(' as ')[-1].strip() for part in imp.group(1).split(',')]
        if name in names and depth < 2:
            target = (folder / imp.group(2)).resolve()
            other = _read_text(target)
            if other is not None:
                return js_resolve_const(other, name, target.parent, depth + 1)
    return None


def _is_loopback_url(url: str) -> bool:
    try:
        return (urlsplit(url).hostname or '') in LOOPBACK_HOSTS
    except ValueError:
        return False


def parse_views(app: Path | str = DEFAULT_APP_DIR) -> dict[str, Any]:
    """Routes from app/js/ui/router.js (TOP_VIEWS, PROJECT_VIEWS) checked against app/js/ui/views/*.js."""
    app = Path(app)
    src = _read_text(app / 'js' / 'ui' / 'router.js')
    top = js_string_list(src, 'TOP_VIEWS')
    project = js_string_list(src, 'PROJECT_VIEWS')
    views_dir = app / 'js' / 'ui' / 'views'
    files = sorted(p.stem for p in views_dir.glob('*.js')) if views_dir.is_dir() else []
    routed = [*(top or []), *(project or [])]
    hashes = {name: f'#/{name}' for name in top or []}
    hashes.update({name: f'#/p/<project-id>/{name}' for name in project or []})
    return {
        'source': 'app/js/ui/router.js',
        'source_ok': top is not None and project is not None,
        'top': top or [], 'project': project or [], 'all': routed,
        # view modules the router never mounts by name (onboarding, placeholder)
        'helpers': [name for name in files if name not in routed],
        'missing_files': [name for name in routed if name not in files],
        'hashes': hashes,
    }


def parse_text_routes(app: Path | str = DEFAULT_APP_DIR) -> tuple[list[dict[str, Any]], list[str]]:
    """Text providers from PROVIDER_TEMPLATES (app/js/core/llm-providers.js); first-run ones from settings.js."""
    app = Path(app)
    warnings: list[str] = []
    src = _read_text(app / 'js' / 'core' / 'llm-providers.js')
    block = js_const_block(src, 'PROVIDER_TEMPLATES') if src else None
    first_run = js_string_list(_read_text(app / 'js' / 'core' / 'settings.js'), 'FIRST_RUN_PROVIDERS')
    if block is None:
        warnings.append('could not read PROVIDER_TEMPLATES from app/js/core/llm-providers.js')
        return [], warnings
    if first_run is None:
        warnings.append('could not read FIRST_RUN_PROVIDERS from app/js/core/settings.js')
    routes = []
    for obj in js_objects(block):
        provider_id = js_field(obj, 'id')
        if not isinstance(provider_id, str):
            continue
        base = js_field(obj, 'baseUrl')
        base = base if isinstance(base, str) else ''
        routes.append({'id': provider_id, 'kind': js_field(obj, 'kind'), 'name': js_field(obj, 'name'),
                       'base_url': base, 'local': _is_loopback_url(base), 'proxy': js_field(obj, 'useProxy') is True,
                       'needs_key': js_field(obj, 'needsKey') is True,
                       'first_run': provider_id in (first_run or [])})
    return routes, warnings


def parse_image_routes(app: Path | str = DEFAULT_APP_DIR) -> tuple[list[dict[str, Any]], list[str]]:
    """Image providers from IMAGE_PROVIDERS (app/js/core/images-providers.js), with default base URLs."""
    app = Path(app)
    warnings: list[str] = []
    src = _read_text(app / 'js' / 'core' / 'images-providers.js')
    block = js_const_block(src, 'IMAGE_PROVIDERS') if src else None
    if block is None:
        warnings.append('could not read IMAGE_PROVIDERS from app/js/core/images-providers.js')
        return [], warnings
    defaults: dict[str, str] = {}
    defaults_block = js_const_block(src or '', 'IMAGE_PROVIDER_DEFAULTS')
    if defaults_block:
        for match in re.finditer(r'([A-Za-z0-9_$]+|\'[^\']+\'|"[^"]+")\s*:\s*\{', defaults_block):
            inner = _js_balanced(defaults_block, match.end() - 1) or ''
            base = js_field(inner, 'baseUrl')
            if base is None:  # `baseUrl: SOME_CONSTANT`, defined here or imported from a sibling module
                ident = re.search(r'(?:^|[{,\s])baseUrl\s*:\s*([A-Za-z_$][\w$]*)', inner)
                base = js_resolve_const(src or '', ident.group(1), app / 'js' / 'core') if ident else None
            if isinstance(base, str):
                defaults[match.group(1).strip('\'"')] = base
    routes = []
    for obj in js_objects(block):
        provider_id = js_field(obj, 'id')
        if not isinstance(provider_id, str):
            continue
        base = defaults.get(provider_id, '')
        local = js_field(obj, 'local')
        routes.append({'id': provider_id, 'name': js_field(obj, 'name'), 'free': js_field(obj, 'free') is True,
                       'needs_key': js_field(obj, 'needsKey') is True,
                       'local': local if isinstance(local, bool) else _is_loopback_url(base), 'base_url': base})
    return routes, warnings


# (direction, id, label, view, file under app/, exported function). A row is listed only when that
# function is exported from that file, so a format whose code is removed drops out by itself.
FORMATS = (
    ('import', 'card-json', 'SillyTavern character card JSON (V1, V2, V3)', 'codex', 'js/core/cards.js', 'parseCard'),
    ('import', 'card-png', 'SillyTavern character card PNG (chara / ccv3)', 'codex', 'js/core/cards.js', 'cardFromPng'),
    ('import', 'worldinfo', 'SillyTavern world info (lorebook) JSON', 'codex', 'js/core/cards-lore.js', 'importWorldInfo'),
    ('import', 'st-preset', 'SillyTavern chat-completion preset JSON', 'presets', 'js/core/cards-lore.js', 'importSTPreset'),
    ('import', 'st-folder', 'A whole SillyTavern folder: characters, lorebooks, personas, groups, presets, chats',
     'home', 'js/core/st-import.js', 'runStImport'),
    ('import', 'st-files', 'Dropped SillyTavern files (PNG, JSON, JSONL) as one import', 'home', 'js/core/st-import.js',
     'scanStFiles'),
    ('import', 'preset-json', 'Story Forge preset JSON', 'presets', 'js/ui/presets-io.js', 'importPresetJson'),
    ('import', 'project-json', 'Story Forge project JSON', 'home', 'js/core/exporters.js', 'projectFromJson'),
    ('export', 'markdown', 'Markdown', 'write', 'js/core/exporters.js', 'storyToMarkdown'),
    ('export', 'text', 'Plain text', 'write', 'js/core/exporters.js', 'storyToText'),
    ('export', 'html', 'Standalone HTML', 'write', 'js/core/exporters.js', 'storyToHtml'),
    ('export', 'epub', 'EPUB 3', 'write', 'js/core/exporters.js', 'makeEpub'),
    ('export', 'project-json', 'Story Forge project JSON', 'home', 'js/core/exporters.js', 'projectToJson'),
    ('export', 'card-v2', 'Character card V2 JSON', 'codex', 'js/core/cards.js', 'toCardV2'),
    ('export', 'card-v3', 'Character card V3 JSON', 'codex', 'js/core/cards.js', 'toCardV3'),
    ('export', 'card-png', 'Character card PNG', 'codex', 'js/core/cards.js', 'cardToPng'),
    ('export', 'worldinfo', 'SillyTavern world info JSON', 'codex', 'js/core/cards-lore.js', 'exportWorldInfo'),
    ('export', 'vn-html', 'Visual novel player (one HTML file)', 'vn', 'js/core/vn-export.js', 'buildVnPlayerHtml'),
    ('export', 'manga-png', 'Manga page PNG', 'manga', 'js/ui/manga-render.js', 'renderPagePng'),
    ('export', 'cbz', 'Comic book archive (CBZ)', 'manga', 'js/core/exporters.js', 'makeCbz'),
    ('export', 'preset-json', 'Story Forge preset JSON', 'presets', 'js/ui/presets-io.js', 'presetFile'),
)


def parse_formats(app: Path | str = DEFAULT_APP_DIR) -> dict[str, list[dict[str, str]]]:
    app = Path(app)
    cache: dict[str, str] = {}
    out: dict[str, list[dict[str, str]]] = {'import': [], 'export': []}
    for direction, fmt_id, label, view, rel, func in FORMATS:
        if rel not in cache:
            cache[rel] = _read_text(app / rel) or ''
        if re.search(r'\bexport\s+(?:async\s+)?function\s*\*?\s*' + re.escape(func) + r'\b', cache[rel]):
            out[direction].append({'id': fmt_id, 'label': label, 'view': view, 'source': f'app/{rel}#{func}'})
    return out


_TABLE_BY_NAME = {row['name']: row for row in SERVER_TABLE}


def _server_facts(name: str) -> dict[str, Any]:
    row = _TABLE_BY_NAME.get(name) or {}
    source = row.get('source')
    return {'id': row.get('id'), 'provider': row.get('provider'), 'source': source,
            'source_note': SOURCE_NOTES.get(source or '', '')}


def probe_local_servers(targets: Iterable[Iterable[Any]] | None = None) -> list[dict[str, Any]]:
    import concurrent.futures
    rows = [local_target(t) for t in (LOCAL_SERVERS if targets is None else targets)]
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, len(rows))) as pool:
        futures = [pool.submit(probe_local, row, 2.0) for row in rows]
        return [{'name': name, 'kind': LOCAL_SERVER_KINDS.get(name, 'other'), 'url': f'http://{BIND_HOST}:{port}{path}',
                 'identify': identify[0] if identify else None, 'up': fut.result(), **_server_facts(name)}
                for (name, port, path, identify), fut in zip(rows, futures)]


# The launcher's HTTP routes (docs/SERVER.md lists them with their checks; capabilities prints this).
API_ENDPOINTS = (
    {'path': '/api/ping', 'methods': 'GET', 'summary': 'version, library folder and what the launcher offers'},
    {'path': '/api/store/<collection>[/<id>]', 'methods': 'GET, PUT, DELETE', 'summary': 'the library on disk'},
    {'path': '/api/proxy/<scheme>/<host>/<path>', 'methods': 'any',
     'summary': 'streamed pass-through to loopback and allow-listed hosts'},
    {'path': '/api/detect', 'methods': 'GET',
     'summary': 'which local text, picture and voice servers answer, with their models'},
    {'path': '/api/st/find', 'methods': 'GET', 'summary': 'SillyTavern folders in the usual places'},
    {'path': '/api/st/scan?path=<folder>', 'methods': 'GET',
     'summary': 'what a SillyTavern folder holds, per user and kind (read-only)'},
    {'path': '/api/st/file?path=<folder>&rel=<user>/<kind>/<file>', 'methods': 'GET',
     'summary': 'one file from a known SillyTavern subfolder (read-only)'},
    {'path': '/api/sound', 'methods': 'GET',
     'summary': 'sound routes: is AssetForge ready for effects, which ComfyUI servers answer (for music)'},
    {'path': '/api/sound/sfx', 'methods': 'POST',
     'summary': 'one short sound effect from AssetForge (audio-sfx); answers the audio file'},
    {'path': '/api/sound/cancel', 'methods': 'POST', 'summary': 'stop a running sound-effect job by its id'},
    {'path': '/api/forges', 'methods': 'GET',
     'summary': 'the local Backroom forge: found or not, its text and picture servers, its preset'},
    {'path': '/api/forges/backroom/start', 'methods': 'POST',
     'summary': 'start the Backroom text or picture server through the forge CLI (they swap on the card)'},
)


def describe_parser(parser: Any) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """(global options, commands with their arguments) read from the argparse parser itself."""
    import argparse

    def describe(action: Any) -> dict[str, Any]:
        hidden = action.help == argparse.SUPPRESS
        default = action.default if isinstance(action.default, (str, int, float, bool, type(None))) else None
        return {'flags': list(action.option_strings) or [action.dest], 'dest': action.dest,
                'positional': not action.option_strings, 'help': '' if hidden else (action.help or ''),
                'hidden': hidden, 'takes_value': action.nargs != 0,
                'repeatable': isinstance(action, argparse._AppendAction),
                'type': getattr(action.type, '__name__', None), 'default': default,
                'required': bool(action.required), 'choices': list(action.choices) if action.choices else None}

    global_options = []
    commands = []
    for action in parser._actions:
        if isinstance(action, argparse._SubParsersAction):
            helps = {choice.dest: choice.help for choice in action._choices_actions}
            for name, sub in action.choices.items():
                commands.append({'name': name, 'help': helps.get(name) or '', 'example': getattr(sub, 'example', ''),
                                 'arguments': [describe(a) for a in sub._actions
                                               if not isinstance(a, argparse._HelpAction)]})
        elif not isinstance(action, argparse._HelpAction):
            global_options.append(describe(action))
    return global_options, commands


def capabilities_report(app: Path | str = DEFAULT_APP_DIR, probe: bool = True) -> dict[str, Any]:
    app = Path(app)
    global_options, commands = describe_parser(build_parser())
    views = parse_views(app)
    text_routes, text_warnings = parse_text_routes(app)
    image_routes, image_warnings = parse_image_routes(app)
    warnings = [*text_warnings, *image_warnings]
    if not views['source_ok']:
        warnings.append('could not read TOP_VIEWS / PROJECT_VIEWS from app/js/ui/router.js')
    if views['missing_files']:
        warnings.append('routed views without a module: ' + ', '.join(views['missing_files']))
    return {
        'app': 'storyforge',
        'version': server_version(),
        'app_version': app_version_strict(app),
        'generated_from': ['server/storyforge.py (argparse)', 'app/js/ui/router.js', 'app/js/ui/views/',
                           'app/js/core/llm-providers.js', 'app/js/core/settings.js',
                           'app/js/core/images-providers.js', *sorted({f'app/{row[4]}' for row in FORMATS})],
        'global_options': global_options,
        'commands': commands,
        'exit_codes': EXIT_CODES,
        'views': {key: views[key] for key in ('top', 'project', 'all', 'helpers', 'hashes')},
        'text_routes': text_routes,
        'image_routes': image_routes,
        'formats': parse_formats(app),
        'local_servers': probe_local_servers() if probe else [
            {'name': name, 'kind': LOCAL_SERVER_KINDS.get(name, 'other'), 'url': f'http://{BIND_HOST}:{port}{path}',
             'identify': identify[0] if identify else None, 'up': None, **_server_facts(name)}
            for name, port, path, identify in (local_target(t) for t in LOCAL_SERVERS)],
        'endpoints': [dict(e) for e in API_ENDPOINTS],
        # Generated sound and animated scenes (docs/AUDIO.md); AssetForge and ComfyUI are probed
        # unless --no-probe. Every route is optional.
        'sound': sound_report(probe),
        # SillyTavern folders in the usual places (not looked for with --no-probe).
        'sillytavern': {'found': st_suggest() if probe else None},
        'url': f'http://localhost:{DEFAULT_PORT}/',
        'warnings': warnings,
    }


LISTING_CEILING = 8192  # bytes; a default listing stays under it (tests/server/test_cli.py holds it)


def capabilities_summary(report: dict[str, Any]) -> dict[str, Any]:
    """The default `capabilities --json`: every command, view, route, format, server and endpoint
    by name, without the per-field detail (`--full` gives that). Stays under LISTING_CEILING."""
    def option(arg: dict[str, Any]) -> str:
        if arg['positional']:
            return f"<{arg['dest']}>"
        return arg['flags'][0] + (f" <{arg['dest']}>" if arg['takes_value'] else '')

    sound = report.get('sound') or {}
    af = sound.get('assetforge')
    found = (report.get('sillytavern') or {}).get('found')
    return {
        'app': report['app'],
        'version': report['version'],
        'app_version': report['app_version'],
        'full': False,
        'more': 'python server/storyforge.py capabilities --full --json',
        'global_options': [option(a) for a in report['global_options'] if not a['hidden']],
        'commands': [{'name': c['name'], 'help': c['help'], 'example': c['example'],
                      'options': [option(a) for a in c['arguments'] if not a['hidden']]} for c in report['commands']],
        'exit_codes': report['exit_codes'],
        'views': {key: report['views'][key] for key in ('top', 'project', 'helpers')},
        'text_routes': [{'id': r['id'], 'kind': r.get('kind'), 'local': r.get('local'), 'needs_key': r.get('needs_key')}
                        for r in report['text_routes']],
        'image_routes': [{'id': r['id'], 'local': r.get('local'), 'needs_key': r.get('needs_key')}
                         for r in report['image_routes']],
        'formats': {kind: [f['id'] for f in rows] for kind, rows in report['formats'].items()},
        'local_servers': [{'id': s.get('id'), 'name': s['name'], 'kind': s['kind'], 'url': s['url'], 'up': s['up']}
                          for s in report['local_servers']],
        'endpoints': [{'path': e['path'], 'methods': e['methods']} for e in report['endpoints']],
        'sound': {'probed': sound.get('probed'), 'routes': sorted(sound.get('routes') or {}),
                  'assetforge': {'found': af.get('found'), 'ready': af.get('ready')} if isinstance(af, dict) else None,
                  'comfyui': [item.get('url') for item in sound['comfyui']] if sound.get('comfyui') else sound.get('comfyui')},
        'sillytavern': {'found': None if found is None else [item.get('path') for item in found[:5]],
                        'more': max(0, len(found) - 5) if found else 0},
        'url': report['url'],
        'warnings': report['warnings'][:10],
    }


def format_capabilities(report: dict[str, Any]) -> str:
    lines = [f"Story Forge {report['version']} capabilities"]
    lines.append('Commands:')
    for cmd in report['commands']:
        flags = ' '.join(a['flags'][0] for a in cmd['arguments'] if not a['hidden'])
        lines.append(f"  {cmd['name']:<13} {flags}")
    lines.append('Views:     ' + ', '.join(report['views']['top']) + ' | project: ' + ', '.join(report['views']['project']))
    lines.append('Text:      ' + ', '.join(r['id'] for r in report['text_routes']))
    lines.append('Images:    ' + ', '.join(r['id'] for r in report['image_routes']))
    lines.append('Import:    ' + ', '.join(f['id'] for f in report['formats']['import']))
    lines.append('Export:    ' + ', '.join(f['id'] for f in report['formats']['export']))
    for item in report['local_servers']:
        state = 'not probed' if item['up'] is None else ('up' if item['up'] else 'down')
        note = ' (port from documentation, unverified)' if item.get('source') == 'docs' else ''
        lines.append(f"  local {item['kind']:<5} {item['name']:<26} {item['url']:<28} {state}{note}")
    lines.append('Endpoints: ' + ', '.join(e['path'].split('?')[0] for e in report.get('endpoints', [])))
    sound = report.get('sound') or {}
    for name, text in (sound.get('routes') or {}).items():
        lines.append(f"  sound {name:<5} {text}")
    af = sound.get('assetforge')
    if isinstance(af, dict):
        lines.append('  sound AssetForge ' + ('ready' if af.get('ready') else ('found, not ready' if af.get('found') else 'not found (optional)')))
    for item in sound.get('comfyui') or []:
        lines.append(f"  sound ComfyUI {item['url']} {item.get('version') or ''}".rstrip())
    for item in (report.get('sillytavern') or {}).get('found') or []:
        lines.append(f"  SillyTavern found: {item['path']} ({item['characters']} characters)")
    for warning in report['warnings']:
        lines.append(f'warning: {warning}')
    return '\n'.join(lines)


# --------------------------------------------------------------------------- route
# A plain request -> the view, the doc and the first step. Keywords are matched as whole words
# (a trailing s/es is allowed); a phrase of n words scores n + 1, so the most specific route wins
# and the first row breaks ties. `view` must be a route name from router.js (a test checks it).

ROUTES: tuple[dict[str, Any], ...] = (
    {'id': 'new-story', 'summary': 'start a story from one line or one picture', 'view': 'forge',
     'keywords': ('new story', 'start a story', 'make a story', 'create a story', 'write a story', 'story from',
                  'from a picture', 'from an image', 'from a photo', 'idea', 'forge', 'surprise me', 'new world'),
     'doc': 'README.md', 'first_step': 'Open the Forge view, type one line or drop a picture, then press Forge.'},
    {'id': 'write', 'summary': 'write, continue, outline or rewrite chapters', 'view': 'write',
     'keywords': ('chapter', 'continue', 'rewrite', 'prose', 'novel', 'outline', 'beat', 'expand', 'shorten',
                  'brainstorm', 'twist', 'manuscript', 'write'),
     'doc': 'README.md', 'first_step': 'Open the story from Home; Write shows the chapter. Press Continue, '
                                      'or select text for the rewrite tools.'},
    {'id': 'reader', 'summary': 'read a story in the immersive reader with narration', 'view': 'write',
     'keywords': ('read aloud', 'reader', 'immersive', 'narrate', 'narration', 'listen'),
     'doc': 'README.md', 'first_step': 'Open the story in Write and switch to the immersive reader.'},
    {'id': 'bible', 'summary': 'edit the story bible (premise, tone, rules)', 'view': 'bible',
     'keywords': ('story bible', 'bible', 'premise', 'tone', 'synopsis'),
     'doc': 'README.md', 'first_step': 'Open the story, then Bible from the Write view.'},
    {'id': 'play', 'summary': 'roleplay: adventure or chat with the cast', 'view': 'play',
     'keywords': ('roleplay', 'role play', 'rp', 'adventure', 'chat with', 'play', 'interactive'),
     'doc': 'README.md', 'first_step': 'Open the story, then Play; pick adventure or chat and act, speak or steer.'},
    {'id': 'rpg', 'summary': 'RPG mode: a game master with sheets, dice, a party and co-op, or free-form story play',
     'view': 'play', 'query': 'new=rpg',
     'keywords': ('rpg', 'dice', 'd20', 'game master', 'gm', 'character sheet', 'co-op', 'coop', 'hot seat',
                  'party', 'dungeon', 'ai dungeon', 'fables', 'tabletop', 'campaign'),
     'doc': 'docs/RPG.md', 'first_step': 'Open the story, then Play; New RPG adventure picks a scenario, the rules, '
                                         'the players and co-op.'},
    {'id': 'vn', 'summary': 'build or play a visual novel', 'view': 'vn',
     'keywords': ('visual novel', 'vn', 'sprite', 'branching', 'choices'),
     'doc': 'README.md', 'first_step': 'Open the story, then Visual novel; build scenes from a chapter or a play session.'},
    {'id': 'manga', 'summary': 'make manga or comic pages', 'view': 'manga',
     'keywords': ('manga', 'comic', 'panel', 'balloon', 'speech bubble', 'manga page', 'comic page'),
     'doc': 'README.md', 'first_step': 'Open the story, then Manga; add a page, pick a panel layout and generate panel art.'},
    {'id': 'world', 'summary': 'run the living-world simulation of the cast', 'view': 'world',
     'keywords': ('simulation', 'simulate', 'living world', 'sim', 'schedule', 'god mode', 'possess'),
     'doc': 'docs/API-WORLD.md', 'first_step': 'Open the story, then World; press play to start the simulation.'},
    {'id': 'codex', 'summary': 'characters, places, factions, items and lore', 'view': 'codex',
     'keywords': ('codex', 'character', 'place', 'faction', 'item', 'lore', 'portrait', 'expression sheet'),
     'doc': 'README.md', 'first_step': 'Open the story, then Codex; create an entry by hand, from one line or from a picture.'},
    {'id': 'chats', 'summary': 'every chat and character in one place: recent chats, favourites, tags, one tap to chat',
     'view': 'chats',
     'keywords': ('my chats', 'recent chats', 'chat history', 'all chats', 'chats', 'favourite', 'favorite',
                  'character list', 'my characters', 'resume chat', 'continue chat', 'last chat'),
     'doc': 'docs/CHAT.md', 'first_step': 'Open Chats from the rail: tap a character to pick up the last chat with them, '
                                         'or a recent chat to go straight back in.'},
    {'id': 'group-chat', 'summary': 'chat with several characters at once; notes, personas, quick replies, slash commands',
     'view': 'play',
     'keywords': ('group chat', 'group', 'several characters', 'author note', "author's note", 'persona', 'quick reply',
                  'slash command', 'swipe', 'impersonate', 'chat file', 'jsonl'),
     'doc': 'docs/CHAT.md', 'first_step': 'Open the story, then Play; start a chat and add members in the bar above it.'},
    {'id': 'world-scale', 'summary': 'simulate a house, town, company, city, country or world; watch, live in it, play god or lead it',
     'view': 'world',
     'keywords': ('house', 'town', 'city', 'country', 'play god', 'god', 'live in it', 'faction', 'war', 'rewind',
                  'checkpoint', 'time skip', 'company', 'startup', 'ceo', 'mayor', 'ruler', 'leader', 'directive',
                  'approval', 'layoffs'),
     'doc': 'docs/API-WORLD.md', 'first_step': 'Open the story, then World; pick a scale and Watch, Live in it, Play god or lead it (CEO, Mayor, Ruler).'},
    {'id': 'living', 'summary': 'make a picture blink, breathe, talk or move', 'view': 'gallery',
     'keywords': ('bring to life', 'to life', 'come alive', 'alive', 'blink', 'talking portrait', 'lip sync', 'animate',
                  'living image', 'living picture', 'video', 'mark the face'),
     'doc': 'docs/LIVING.md', 'first_step': 'Open the story, then Gallery; open a picture and press "Bring this picture to life".'},
    {'id': 'look', 'summary': 'keep a character looking the same in every picture (identity, outfits, reference sheet, look check)',
     'view': 'codex',
     'keywords': ('consistent', 'consistency', 'same character', 'same face', 'look lock', 'outfit', 'reference sheet',
                  'look check', 'lora', 'identity'),
     'doc': 'docs/IMAGES.md', 'first_step': 'Open the story, then Codex; open a character and press Look.'},
    {'id': 'voice', 'summary': 'give characters voices, read replies aloud, talk with the microphone', 'view': 'settings',
     'keywords': ('voice', 'tts', 'text to speech', 'speech', 'microphone', 'kokoro', 'alltalk', 'xtts'),
     'doc': 'docs/VOICE.md', 'first_step': 'Open Settings > Models > Voice; a character gets its own voice in the Codex.'},
    {'id': 'sound', 'summary': 'scene music, sound effects from replies and animated scene pictures (local GPU)',
     'view': 'settings', 'query': 'tab=interface',
     'keywords': ('music', 'scene music', 'soundtrack', 'sound effect', 'sfx', 'audio', 'ace-step', 'ace step',
                  'assetforge', 'animate scene', 'animated scene', 'stable audio', 'background music'),
     'doc': 'docs/AUDIO.md', 'first_step': 'Open Settings > Interface > Sound: turn on Scene music, Sound effects or '
                                          'Animate scenes; "Check" says which routes this computer has.'},
    {'id': 'lore-rules', 'summary': 'lore that wakes on keywords, macros, recall of old messages and documents', 'view': 'codex',
     'keywords': ('lore rule', 'keyword', 'trigger', 'macro', 'recall', 'data bank', 'memory', 'vector', 'embedding'),
     'doc': 'docs/MACROS.md', 'first_step': 'Open the story, then Codex; open a lore entry and its rules, or the lore inspector in Play.'},
    {'id': 'setup', 'summary': 'set everything up in one minute and see what works (words, pictures, voice)',
     'view': 'settings', 'query': 'tab=models',
     'keywords': ('set up', 'setup', 'first run', 'get started', 'getting started', 'set up pictures',
                  'set up images', 'set up voice', 'set up a model', 'is it working', 'what is working',
                  'what works', 'check everything', 'detect', 'find my servers', 'beginner', 'noob', 'onboarding',
                  'quick start', 'quickstart'),
     'doc': 'docs/SETUP.md', 'first_step': 'Open Settings > Models: the Setup box at the top checks words, pictures '
                                          'and voice and gives one fix per problem. "Check everything again" '
                                          're-runs it (it finds local servers when the launcher runs).'},
    {'id': 'import-sillytavern', 'summary': 'bring a whole SillyTavern library over: characters, lorebooks, '
                                            'personas, groups, presets and chats', 'view': 'home',
     'query': 'import=sillytavern',
     'keywords': ('import my sillytavern', 'bring my sillytavern', 'my sillytavern', 'sillytavern folder',
                  'sillytavern library', 'from sillytavern', 'move from sillytavern', 'migrate', 'sillytavern chat',
                  'sillytavern persona', 'sillytavern', 'tavern'),
     'doc': 'docs/SETUP.md', 'first_step': 'On Home press "Bring my SillyTavern" (also in Settings > Models > Setup): pick the '
                                          'found folder or paste its path, tick what to bring, press Import. '
                                          'Without the launcher, drop the files instead.'},
    {'id': 'import-card', 'summary': 'import a SillyTavern character card (JSON or PNG)', 'view': 'codex',
     'keywords': ('sillytavern card', 'character card', 'tavern card', 'import card', 'card png', 'chara card',
                  'import a card', 'v2 card', 'v3 card'),
     'doc': 'README.md', 'first_step': 'Open the story, then Codex > Import card, and pick the .json or .png card.'},
    {'id': 'world-info', 'summary': 'import or export SillyTavern world info (lorebook)', 'view': 'codex',
     'keywords': ('world info', 'lorebook', 'lore book'),
     'doc': 'README.md', 'first_step': 'Open the story, then Codex > Import world info (or Export world info).'},
    {'id': 'presets', 'summary': 'ratings, styles, prompt stacks, samplers, task prompts', 'view': 'presets',
     'keywords': ('preset', 'prompt stack', 'system prompt', 'rating', 'style', 'sampler', 'temperature',
                  'task prompt', 'sillytavern preset', 'jailbreak', 'prompt'),
     'doc': 'README.md', 'first_step': 'Open Presets from the rail; pick a kind, then edit, duplicate or import.'},
    {'id': 'gallery', 'summary': 'see every picture of a story', 'view': 'gallery',
     'keywords': ('gallery', 'pictures', 'images of', 'artwork'),
     'doc': 'README.md', 'first_step': 'Open the story, then Gallery.'},
    {'id': 'text-model', 'summary': 'choose where the words come from (AI Horde, OpenRouter, a local server)',
     'view': 'settings', 'query': 'tab=models',
     'keywords': ('lm studio', 'lmstudio', 'ollama', 'koboldcpp', 'kobold', 'llama.cpp', 'text-generation-webui',
                  'tabby', 'openrouter', 'ai horde', 'horde', 'local model', 'api key', 'model', 'provider',
                  'llm', 'key'),
     'doc': 'docs/SERVER.md', 'first_step': 'Start the launcher (StoryForge.cmd), open Settings > Models and pick the '
                                           'provider; local servers go through the launcher proxy.'},
    {'id': 'image-backend', 'summary': 'use a local image backend (ComfyUI, SwarmUI, AUTOMATIC1111 / Forge)',
     'view': 'settings', 'query': 'tab=models',
     'keywords': ('comfyui', 'comfy', 'swarmui', 'swarm', 'automatic1111', 'a1111', 'stable diffusion', 'sd webui',
                  'image backend', 'local image', 'image model', 'image provider'),
     'doc': 'docs/IMAGES.md', 'first_step': 'Start the backend, run `python server/storyforge.py doctor` to see it '
                                           'listed as up, then pick it in Settings > Models > Pictures.'},
    {'id': 'export-story', 'summary': 'export a story as EPUB, Markdown, text or HTML', 'view': 'write',
     'keywords': ('epub', 'markdown', 'ebook', 'e-book', 'export story', 'export html', 'export text', 'html export',
                  'export'),
     'doc': 'README.md', 'first_step': 'Open the story in Write and use Export; pick EPUB, Markdown, text or HTML.'},
    {'id': 'export-manga', 'summary': 'export manga pages as PNG or CBZ', 'view': 'manga',
     'keywords': ('cbz', 'export manga', 'export comic', 'page png', 'export', 'manga', 'comic'),
     'doc': 'README.md', 'first_step': 'Open the story in Manga and export the page as PNG or the book as CBZ.'},
    {'id': 'export-vn', 'summary': 'export a visual novel as one HTML player file', 'view': 'vn',
     'keywords': ('export vn', 'export visual novel', 'vn player', 'html player', 'export', 'visual novel', 'vn'),
     'doc': 'README.md', 'first_step': 'Open the story in Visual novel and export the standalone player.'},
    {'id': 'backup', 'summary': 'back up, import or export whole stories (project JSON)', 'view': 'home',
     'keywords': ('backup', 'back up', 'project json', 'import story', 'import project', 'export project', 'library'),
     'doc': 'docs/UPDATING.md', 'first_step': 'On Home, export a story or the whole library; import a project JSON there too.'},
    {'id': 'start', 'summary': 'start Story Forge', 'view': 'home', 'command': 'python server/storyforge.py serve',
     'keywords': ('start', 'launch', 'run', 'open the app', 'serve', 'server', 'launcher'),
     'doc': 'docs/SERVER.md', 'first_step': 'Double-click StoryForge.cmd, or run `python server/storyforge.py serve`; '
                                           'the browser opens at http://localhost:7707/.'},
    {'id': 'doctor', 'summary': 'check why Story Forge does not start or work', 'view': None,
     'command': 'python server/storyforge.py doctor --json',
     'keywords': ('doctor', 'health', 'broken', 'not working', 'does not start', 'won\'t start', 'error', 'port',
                  'fix', 'diagnose'),
     'doc': 'docs/SERVER.md', 'first_step': 'Run `python server/storyforge.py doctor`; each problem names its fix.'},
    {'id': 'verify', 'summary': 'run the test gates or the in-app self-test', 'view': None,
     'command': 'python server/storyforge.py verify --quick --json',
     'keywords': ('run the test', 'run test', 'test', 'verify', 'self-test', 'selftest', 'gate', 'ci', 'smoke'),
     'doc': 'docs/TESTING.md', 'first_step': 'Run `python server/storyforge.py verify` (add --quick to skip the browser).'},
    {'id': 'update', 'summary': 'update Story Forge or roll back', 'view': None,
     'keywords': ('update', 'upgrade', 'new version', 'rollback', 'roll back', 'downgrade', 'restore'),
     'doc': 'docs/UPDATING.md', 'first_step': 'In a Git checkout run `git pull`; otherwise unpack the new '
                                             'StoryForge-<version>.zip over the folder. library/ is kept.'},
    {'id': 'privacy', 'summary': 'where keys and stories are kept, and what leaves the machine', 'view': None,
     'keywords': ('security', 'privacy', 'where are my keys', 'keys stored', 'telemetry', 'leave the machine', 'data'),
     'doc': 'SECURITY.md', 'first_step': 'Read SECURITY.md; keys live only in the browser\'s local storage.'},
)


def _route_score(text: str, keywords: Iterable[str]) -> int:
    score = 0
    for keyword in keywords:
        if re.search(r'(?<![a-z0-9])' + re.escape(keyword) + r'(?:e?s)?(?![a-z0-9])', text):
            score += keyword.count(' ') + 2
    return score


def route_request(request: str, app: Path | str = DEFAULT_APP_DIR, port: int = DEFAULT_PORT) -> dict[str, Any]:
    text = ' '.join(request.lower().split())
    scored = sorted(((_route_score(text, row['keywords']), index) for index, row in enumerate(ROUTES)),
                    key=lambda pair: (-pair[0], pair[1]))
    if not scored or scored[0][0] == 0:
        return {'ok': True, 'matched': False, 'request': request,
                'message': 'No route matches that request. These are the things Story Forge knows:',
                'known': [{'id': row['id'], 'summary': row['summary'], 'example': row['keywords'][0]} for row in ROUTES]}
    row = ROUTES[scored[0][1]]
    views = parse_views(app)
    view = row.get('view')
    route: dict[str, Any] = {'id': row['id'], 'summary': row['summary'], 'view': view}
    if view:
        hash_ = views['hashes'].get(view) or (f'#/{view}' if view in ('home', 'chats', 'forge', 'settings', 'presets')
                                              else f'#/p/<project-id>/{view}')
        if row.get('query'):
            hash_ += '?' + row['query']
        route['hash'] = hash_
        route['url'] = f'http://localhost:{port}/{hash_}'
        route['needs_project'] = '<project-id>' in hash_
    if row.get('command'):
        route['command'] = row['command']
    route['doc'] = row['doc']
    route['doc_present'] = (REPO_ROOT / row['doc']).is_file()
    route['first_step'] = row['first_step']
    notes = []
    if route.get('needs_project'):
        notes.append('Open or forge a story first; Home lists them. <project-id> is the id in the address bar.')
    if not route['doc_present']:
        notes.append(f"{row['doc']} is not in this copy (release archives ship without docs/); read it on "
                     'https://github.com/SenjuWoo/Story-Forge')
    if row['id'] == 'image-backend':
        image_ids = [r['id'] for r in parse_image_routes(app)[0]]
        if 'comfy' in text and 'comfyui' not in image_ids:
            notes.append('This version has no ComfyUI image provider. SwarmUI (which runs ComfyUI underneath) '
                         'and AUTOMATIC1111 / Forge are supported: ' + ', '.join(i for i in image_ids if i != 'none'))
        route['image_routes'] = image_ids
    if notes:
        route['notes'] = notes
    others = [ROUTES[i]['id'] for score, i in scored[1:4] if score > 0]
    return {'ok': True, 'matched': True, 'request': request, 'route': route, 'also': others}


def format_route(report: dict[str, Any]) -> str:
    if not report['matched']:
        lines = [report['message']]
        lines.extend(f"  {row['id']:<14} {row['summary']}  (e.g. \"{row['example']}\")" for row in report['known'])
        return '\n'.join(lines)
    route = report['route']
    lines = [f"{route['id']}: {route['summary']}"]
    for key in ('url', 'command', 'doc', 'first_step'):
        if route.get(key):
            lines.append(f'  {key:<10} {route[key]}')
    lines.extend(f'  note       {note}' for note in route.get('notes', []))
    if report['also']:
        lines.append('  also       ' + ', '.join(report['also']))
    return '\n'.join(lines)


# --------------------------------------------------------------------------- verify
# The three gates as one table. A check that cannot run (no Node, no browser, no tests/ in a
# release archive) is SKIP with the reason and makes the verdict `incomplete` (exit 3), never a
# pass; --quick skips the browser smoke by request and says so.

VERIFY_TIMEOUTS = {'engine': 900, 'server': 900, 'smoke': 600}
VERIFY_ALONE = frozenset({'smoke'})  # checks that time real steps run after the others, on their own


def verify_plan(root: Path, quick: bool, which: Callable[[str], str | None],
                browser_finder: Callable[[], str | None]) -> list[dict[str, Any]]:
    """[{check, command, skip: None | {'reason', 'requested'}}] in gate order."""
    tests = root / 'tests'
    no_tests = 'tests/ is not in this copy (release archives ship without it); run verify in a Git checkout'
    node = which('node')
    plan = []
    engine_skip = None
    if not tests.is_dir():
        engine_skip = {'reason': no_tests, 'requested': False}
    elif not node:
        engine_skip = {'reason': 'Node.js not found: install Node.js 20 or newer (https://nodejs.org/) '
                                 'to run node --test tests/', 'requested': False}
    plan.append({'check': 'engine', 'command': [node or 'node', '--test', 'tests/'], 'skip': engine_skip})
    server_skip = None if (tests / 'server').is_dir() else {'reason': no_tests, 'requested': False}
    discover = [sys.executable, '-I', '-m', 'unittest', 'discover', '-s', 'tests/server']
    # One process per test file: the files isolate their ports (0) and temp folders, so the suite
    # costs its slowest file instead of the sum. CI keeps the single discover run as the parity check.
    files = sorted(p.name for p in (tests / 'server').glob('test_*.py')) if not server_skip else []
    plan.append({'check': 'server', 'command': [*discover, '-p', 'test_*.py'], 'skip': server_skip,
                 'shards': [[*discover, '-p', name] for name in files] if len(files) > 1 else None})
    smoke_skip = None
    if quick:
        smoke_skip = {'reason': '--quick skips the headless browser self-test', 'requested': True}
    elif not (tests / 'e2e' / 'smoke.py').is_file():
        smoke_skip = {'reason': no_tests, 'requested': False}
    elif not browser_finder():
        smoke_skip = {'reason': 'no Microsoft Edge or Chrome found: install one, or run '
                                'python tests/e2e/smoke.py --browser <path>', 'requested': False}
    plan.append({'check': 'smoke', 'command': [sys.executable, 'tests/e2e/smoke.py'], 'skip': smoke_skip})
    return plan


def run_subprocess(argv: list[str], cwd: Path, timeout: float) -> tuple[int, str]:
    """Run one gate; (exit code, stdout+stderr). 124 on timeout, 127 when it cannot start."""
    import subprocess
    env = dict(os.environ)
    env['PYTHONIOENCODING'] = 'utf-8'
    try:
        proc = subprocess.run(argv, cwd=str(cwd), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, timeout=timeout, env=env)
    except subprocess.TimeoutExpired as exc:
        partial = exc.output.decode('utf-8', 'replace') if isinstance(exc.output, bytes) else ''
        return 124, f'{partial}\ntimed out after {timeout:g} s'
    except OSError as exc:
        return 127, f'could not start {argv[0]}: {exc}'
    return proc.returncode, proc.stdout.decode('utf-8', 'replace')


def summarize_check(check: str, code: int, output: str) -> tuple[str, str]:
    """(one-line summary, one-line cause when it failed) from a gate's output."""
    lines = [line.strip() for line in output.splitlines() if line.strip()]
    summary = ''
    cause = ''
    if check == 'engine':
        counts = dict(re.findall(r'^\s*(?:#|\u2139)\s*(tests|pass|fail|cancelled|skipped|todo)\s+(\d+)\s*$',
                                 output, re.M))
        summary = ', '.join(f'{key} {counts[key]}' for key in ('tests', 'pass', 'fail', 'cancelled')
                            if key in counts)
        cause = next((line for line in lines if re.match(r'^(not ok\b|\u2716 (?!failing tests))', line)), '')
    elif check == 'server':
        ran = next((line for line in lines if line.startswith('Ran ')), '')
        final = next((line for line in reversed(lines) if re.match(r'^(OK|FAILED)\b', line)), '')
        summary = ', '.join(part for part in (ran, final) if part)
        first = next((line for line in lines if re.match(r'^(FAIL|ERROR): ', line)), '')
        cause = ' - '.join(part for part in (first, final if final.startswith('FAILED') else '') if part)
    elif check == 'smoke':
        summary = next((line for line in lines if line.startswith('self-test')), '')
        cause = next((line for line in lines if line.startswith('FAIL ')), '')
    if code == 124:
        cause = lines[-1] if lines else 'timed out'
    elif code != 0 and not cause:
        cause = lines[-1] if lines else f'exit {code} with no output'
    return summary[:300], cause[:300]


def summarize_shards(check: str, results: list[tuple[str, int, str]]) -> tuple[int, str, str]:
    """(exit code, summary, cause) of one check run as several processes [(file, code, output)].
    The counts are summed; the first failing shard (in file order) gives the cause."""
    if len(results) == 1:
        _, code, output = results[0]
        return (code, *summarize_check(check, code, output))
    total = 0
    skipped = 0
    for _, _, output in results:
        ran = re.search(r'^Ran (\d+) tests? in ', output, re.M)
        total += int(ran.group(1)) if ran else 0
        skips = re.search(r'^(?:OK|FAILED)\b.*?skipped=(\d+)', output, re.M)
        skipped += int(skips.group(1)) if skips else 0
    failing = [(name, code, output) for name, code, output in results if code != 0]
    code = failing[0][1] if failing else 0
    state = f"FAILED ({', '.join(name for name, _, _ in failing)})" if failing else 'OK'
    summary = f'Ran {total} tests in {len(results)} files, {state}' + (f' (skipped={skipped})' if skipped else '')
    cause = ''
    if failing:
        name, first_code, output = failing[0]
        cause = f'{name}: ' + (summarize_check(check, first_code, output)[1] or f'exit {first_code}')
    return code, summary[:300], cause[:300]


def run_verify(root: Path | str = REPO_ROOT, quick: bool = False,
               runner: Callable[[list[str], Path, float], tuple[int, str]] | None = None,
               which: Callable[[str], str | None] | None = None,
               browser_finder: Callable[[], str | None] | None = None,
               jobs: int | None = None) -> dict[str, Any]:
    """Run the gates (in parallel; each suite isolates its temp folders and ports) and give one verdict.
    A check with shards (the server suite, one process per file) runs them in the same pool and
    reports one row."""
    import concurrent.futures
    import shutil
    root = Path(root)
    runner = runner or run_subprocess
    plan = verify_plan(root, quick, which or shutil.which, browser_finder or find_browser)
    tasks = [(item['check'], command) for item in plan if not item['skip']
             for command in (item.get('shards') or [item['command']])]

    def run_task(task: tuple[str, list[str]]) -> tuple[str, int, str, float]:
        check, command = task
        started = time.perf_counter()
        code, output = runner(command, root, VERIFY_TIMEOUTS.get(check, 900))
        return command[-1], code, output, time.perf_counter() - started

    # The engine and server processes run side by side; the browser smoke times real interface
    # steps, so it runs after them on its own instead of competing with nine processes for the CPU.
    together = [i for i, task in enumerate(tasks) if task[0] not in VERIFY_ALONE]
    alone = [i for i, task in enumerate(tasks) if task[0] in VERIFY_ALONE]
    workers = jobs if jobs else min(len(together), max(3, os.cpu_count() or 3))
    results: list[Any] = [None] * len(tasks)
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        for i, result in zip(together, pool.map(run_task, [tasks[i] for i in together])):
            results[i] = result
    for i in alone:
        results[i] = run_task(tasks[i])

    checks = []
    for item in plan:
        row = {'check': item['check'], 'command': ' '.join(Path(item['command'][0]).name if i == 0 else part
                                                            for i, part in enumerate(item['command']))}
        if item.get('shards'):
            row['command'] += f" (one process per file, {len(item['shards'])} files)"
        if item['skip']:
            row.update(status='skip', exit=None, seconds=0.0, summary='', reason=item['skip']['reason'],
                       requested=item['skip']['requested'])
            checks.append(row)
            continue
        mine = [result for task, result in zip(tasks, results) if task[0] == item['check']]
        code, summary, cause = summarize_shards(item['check'], [(name, c, out) for name, c, out, _ in mine])
        row.update(status='pass' if code == 0 else 'fail', exit=code,
                   seconds=round(max(seconds for *_, seconds in mine), 1), summary=summary, reason=cause)
        checks.append(row)
    failures = [{'check': c['check'], 'cause': c['reason'] or f"exit {c['exit']}"} for c in checks if c['status'] == 'fail']
    unavailable = [c for c in checks if c['status'] == 'skip' and not c.get('requested')]
    verdict = 'fail' if failures else ('incomplete' if unavailable else 'pass')
    return {
        'ok': verdict == 'pass',
        'verdict': verdict,
        'quick': quick,
        'release_ready': verdict == 'pass' and not any(c['status'] == 'skip' for c in checks),
        'version': server_version(),
        'checks': checks,
        'skipped': [{'check': c['check'], 'reason': c['reason'], 'requested': c.get('requested', False)}
                    for c in checks if c['status'] == 'skip'],
        'failures': failures,
    }


def format_verify(report: dict[str, Any]) -> str:
    lines = [f"Story Forge verify {report['version']}{' (quick)' if report['quick'] else ''}",
             f"  {'check':<8}{'result':<8}{'time':>8}  detail"]
    for c in report['checks']:
        seconds = '-' if c['status'] == 'skip' else f"{c['seconds']:.1f}s"
        detail = c['reason'] if c['status'] != 'pass' else c['summary']
        if c['status'] == 'fail' and c['summary']:
            detail = f"{c['summary']} | {c['reason']}"
        lines.append(f"  {c['check']:<8}{c['status'].upper():<8}{seconds:>8}  {detail}")
    tail = {'pass': 'PASS', 'fail': 'FAIL', 'incomplete': 'INCOMPLETE (a check could not run; not a pass)'}[report['verdict']]
    if report['verdict'] == 'pass' and not report['release_ready']:
        tail += ' (quick run: not a release verdict)'
    lines.append(f'Verdict: {tail}')
    for failure in report['failures']:
        lines.append(f"  failed {failure['check']}: {failure['cause']}")
    return '\n'.join(lines)


# --------------------------------------------------------------------------- commands

# Documented in docs/SERVER.md; capabilities prints this table.
EXIT_CODES = {
    'serve': {'0': 'stopped cleanly, or Story Forge already runs on the port (browser opened)',
              '1': 'the library folder cannot be created', '2': 'the port is used by another program'},
    'doctor': {'0': 'healthy (warnings allowed)', '1': 'at least one problem; health.groups names each fix'},
    'capabilities': {'0': 'always (unreadable app sources are listed under warnings)'},
    'route': {'0': 'matched, or unknown request (the reply lists what is known)'},
    'verify': {'0': 'every check that ran passed (with --quick the smoke is skipped by request)',
               '1': 'a check failed; see failures', '3': 'incomplete: a check could not run (no Node, browser or tests/)'},
    'version': {'0': 'always'},
    '*': {'2': 'usage error: the message names what was wrong and shows a working example', '130': 'Ctrl+C'},
}

EXAMPLES = {
    'storyforge': 'python server/storyforge.py doctor --json',
    'serve': 'python server/storyforge.py serve --port 7710 --no-browser',
    'doctor': 'python server/storyforge.py doctor --json',
    'capabilities': 'python server/storyforge.py capabilities --json',
    'route': 'python server/storyforge.py route "make a manga page" --json',
    'verify': 'python server/storyforge.py verify --quick --json',
    'version': 'python server/storyforge.py version --json',
}


class UsageError(Exception):
    def __init__(self, message: str, example: str) -> None:
        super().__init__(message)
        self.example = example


def emit(obj: Any, as_json: bool, human: Callable[[Any], str], out: Any = None) -> None:
    # ASCII-escaped JSON survives any console or pipe code page.
    print(json.dumps(obj) if as_json else human(obj), file=out or sys.stdout, flush=True)


def cmd_serve(args: Any, opener: Callable[[str], Any] | None = None,
              out: Any = None, err: Any = None) -> int:
    if opener is None:
        import webbrowser
        opener = webbrowser.open
    out = out or sys.stdout
    err = err or sys.stderr
    port = args.port
    library = library_from_env(args.library)
    app_dir = Path(args.app) if args.app else DEFAULT_APP_DIR

    def already_running_or_busy() -> int:
        state = probe_port(port)
        if state == 'storyforge':
            url = f'http://localhost:{port}/'
            print(f'Story Forge is already running at {url}', file=out, flush=True)
            if not args.no_browser:
                opener(url)
            return 0
        print(f'Port {port} is in use by another program. Start with --port <number> to pick another one.',
              file=err, flush=True)
        return 2

    if port != 0 and probe_port(port) != 'free':
        return already_running_or_busy()
    try:
        library.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        print(f'Cannot create the library folder {library}: {exc}', file=err, flush=True)
        return 1
    try:
        server = StoryForgeServer(port=port, app_dir=app_dir, library_dir=library,
                                  log_dir=Path(args.log_dir) if args.log_dir else DEFAULT_LOG_DIR,
                                  allow_hosts=args.allow_host or (), console=err)
    except OSError:
        return already_running_or_busy()
    print(f'Story Forge {server.version} running at {server.url}', file=out)
    print(f'Library: {library.resolve()}', file=out)
    if not (app_dir / 'index.html').is_file():
        print(f'error: app/index.html is missing in {app_dir}', file=err)
    print('Press Ctrl+C to stop.', file=out, flush=True)
    if not args.no_browser:
        threading.Thread(target=opener, args=(server.url,), daemon=True).start()
    try:
        server.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        print('Story Forge stopped.', file=out, flush=True)
    return 0


def cmd_doctor(args: Any, out: Any = None) -> int:
    report = doctor_report(app_dir=args.app or DEFAULT_APP_DIR, library_dir=library_from_env(args.library),
                           port=args.port, online=args.online)
    emit(report, args.json, format_doctor, out)
    return 0 if report['ok'] else 1


def cmd_capabilities(args: Any, out: Any = None) -> int:
    report = capabilities_report(args.app or DEFAULT_APP_DIR, probe=not args.no_probe)
    if args.json and not args.full:
        report = capabilities_summary(report)
    emit(report, args.json, format_capabilities, out)
    return 0


def cmd_route(args: Any, out: Any = None) -> int:
    request = ' '.join(args.request).strip()
    if not request:
        raise UsageError('route needs the request in plain words', EXAMPLES['route'])
    emit(route_request(request, args.app or DEFAULT_APP_DIR), args.json, format_route, out)
    return 0


def cmd_verify(args: Any, out: Any = None) -> int:
    report = run_verify(quick=args.quick)
    emit(report, args.json, format_verify, out)
    return {'pass': 0, 'fail': 1}.get(report['verdict'], 3)


def cmd_version(as_json: bool, out: Any = None) -> int:
    version = server_version()
    emit({'app': 'storyforge', 'version': version}, as_json, lambda obj: obj['version'], out)
    return 0


def build_parser() -> Any:
    import argparse

    class CliParser(argparse.ArgumentParser):
        """Usage errors raise UsageError (message + a working example) instead of printing usage."""
        example = EXAMPLES['storyforge']

        def error(self, message: str) -> Any:  # type: ignore[override]
            raise UsageError(message, getattr(self, 'example', EXAMPLES['storyforge']))

    def port(text: str) -> int:
        try:
            value = int(text)
        except ValueError:
            value = -1
        if not 0 <= value <= 65535:
            raise argparse.ArgumentTypeError(f'{text!r} is not a port: use a whole number from 0 to 65535 '
                                             '(0 picks any free port)')
        return value

    parser = CliParser(prog='storyforge', description='Story Forge local server and tools')
    parser.add_argument('--version', action='store_true', help='print the version and exit (also with --json)')
    sub = parser.add_subparsers(dest='command', required=True, metavar='command')

    def add(name: str, help_text: str) -> Any:
        sub_parser = sub.add_parser(name, help=help_text, description=help_text)
        sub_parser.example = EXAMPLES[name]
        return sub_parser

    serve = add('serve', 'serve the app on 127.0.0.1 and open the browser')
    serve.add_argument('--port', type=port, default=DEFAULT_PORT, help='port on 127.0.0.1 (0 picks any free port)')
    serve.add_argument('--library', help='library folder (default: <repo>/library or STORYFORGE_LIBRARY)')
    serve.add_argument('--no-browser', action='store_true', help='do not open the browser')
    serve.add_argument('--allow-host', action='append', metavar='HOST', help='extra proxy target host (repeatable)')
    serve.add_argument('--app', help=argparse.SUPPRESS)
    serve.add_argument('--log-dir', help=argparse.SUPPRESS)
    doctor = add('doctor', 'check that the app can run; problems grouped by cause, each with its fix')
    doctor.add_argument('--online', action='store_true', help='also check openrouter.ai and aihorde.net')
    doctor.add_argument('--json', action='store_true', help='print one JSON object')
    doctor.add_argument('--port', type=port, default=DEFAULT_PORT, help='port to check')
    doctor.add_argument('--library', help='library folder to check')
    doctor.add_argument('--app', help=argparse.SUPPRESS)
    caps = add('capabilities', 'what this version can do, read from the code')
    caps.add_argument('--json', action='store_true', help='print one JSON object (the summary, under 8 KB)')
    caps.add_argument('--full', action='store_true', help='with --json: every field of every row')
    caps.add_argument('--no-probe', action='store_true', help='do not probe the local model and image servers')
    caps.add_argument('--app', help=argparse.SUPPRESS)
    route = add('route', 'map a plain request to the view, the doc and the first step')
    route.add_argument('request', nargs='*', help='the request in plain words, for example "export EPUB"')
    route.add_argument('--json', action='store_true', help='print one JSON object')
    route.add_argument('--app', help=argparse.SUPPRESS)
    verify = add('verify', 'run the three test gates as one table with one verdict')
    verify.add_argument('--quick', action='store_true', help='skip the headless browser self-test')
    verify.add_argument('--json', action='store_true', help='print one JSON object ending in a failures list')
    version = add('version', 'print the version')
    version.add_argument('--json', action='store_true', help='print one JSON object')
    return parser


def usage_envelope(exc: UsageError, command: str | None = None) -> dict[str, Any]:
    """The --json usage error: what was wrong, how to fix it, and the exact command to run next."""
    if command:
        fix = f'see the options of {command}: python server/storyforge.py {command} --help'
    else:
        fix = 'name a command (serve, doctor, capabilities, route, verify, version): python server/storyforge.py --help'
    return {'ok': False, 'error': {'code': 'usage', 'message': str(exc), 'example': exc.example},
            'fix': fix, 'next': exc.example}


def report_usage_error(exc: UsageError, as_json: bool, command: str | None = None) -> int:
    if as_json:
        print(json.dumps(usage_envelope(exc, command)), flush=True)
    else:
        print(f'error: {exc}\nexample: {exc.example}\nhelp: python server/storyforge.py <command> --help',
              file=sys.stderr, flush=True)
    return 2


def main(argv: list[str] | None = None, opener: Callable[[str], Any] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        try:  # a path with characters outside the pipe's code page must not crash output
            stream.reconfigure(errors='backslashreplace')  # type: ignore[union-attr]
        except (AttributeError, ValueError):
            pass
    argv = list(sys.argv[1:] if argv is None else argv)
    as_json = '--json' in argv
    if '--version' in argv:  # anywhere: `StoryForge.cmd --version` arrives here as `serve --version`
        return cmd_version(as_json)
    try:
        args = build_parser().parse_args(argv)
        if args.command == 'version':
            return cmd_version(args.json)
        if args.command == 'doctor':
            return cmd_doctor(args)
        if args.command == 'capabilities':
            return cmd_capabilities(args)
        if args.command == 'route':
            return cmd_route(args)
        if args.command == 'verify':
            return cmd_verify(args)
        return cmd_serve(args, opener=opener)
    except UsageError as exc:
        # An unknown option is reported by the top-level parser; show the example of the command used.
        command = next((arg for arg in argv if arg in EXAMPLES and arg != 'storyforge'), None)
        if command and exc.example == EXAMPLES['storyforge']:
            exc.example = EXAMPLES[command]
        return report_usage_error(exc, as_json, command)


if __name__ == '__main__':
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(130)
