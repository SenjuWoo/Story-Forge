#!/usr/bin/env python3
"""Story Forge local launcher and server (Python 3.10+, standard library only).

Commands (every one but serve takes --json: one JSON object on stdout):
  serve        [--port 7707] [--library PATH] [--no-browser] [--allow-host HOST]... [--app PATH]
  doctor       [--online] [--json] [--port N] [--library PATH] [--app PATH]
  capabilities [--json] [--no-probe]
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

# (name, port, path[, (identify path, required JSON key)]). Without an identify step any HTTP
# answer counts as up; with one, the identify path must answer 200 with a JSON object holding
# the key (ComfyUI is told apart from other servers by GET /system_stats -> {"system": ...}).
LOCAL_SERVERS = (
    ('LM Studio', 1234, '/v1'),
    ('Ollama', 11434, '/v1'),
    ('KoboldCpp', 5001, '/v1'),
    ('text-generation-webui', 5000, '/v1'),
    ('SwarmUI', 7801, '/'),
    ('Stable Diffusion WebUI', 7860, '/'),
    ('ComfyUI', 8188, '/', ('/system_stats', 'system')),
    ('ComfyUI (SwarmUI backend)', 7821, '/', ('/system_stats', 'system')),
)
LOCAL_SERVER_KINDS = {'LM Studio': 'text', 'Ollama': 'text', 'KoboldCpp': 'text', 'text-generation-webui': 'text',
                      'SwarmUI': 'image', 'Stable Diffusion WebUI': 'image', 'ComfyUI': 'image',
                      'ComfyUI (SwarmUI backend)': 'image'}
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

    def server_close(self) -> None:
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
                return self._api(path)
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
    def _api(self, path: str) -> None:
        method = self.command
        if path == '/api/ping':
            if method not in ('GET', 'HEAD'):
                return self._error(405, 'method_not_allowed', 'use GET', {'Allow': 'GET, HEAD'})
            return self._send_json(200, {'app': 'storyforge', 'version': self.server.version,
                                         'store': True, 'proxy': True,
                                         'library': str(self.server.library.root)})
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
    """True when GET <path> on 127.0.0.1:<port> answers 200 with a JSON object holding <key>."""
    conn = http.client.HTTPConnection(BIND_HOST, port, timeout=timeout)
    try:
        conn.request('GET', path, headers={'User-Agent': 'StoryForge-doctor', 'Accept': 'application/json'})
        resp = conn.getresponse()
        if resp.status != 200:
            return False
        data = json.loads(resp.read(1024 * 1024).decode('utf-8'))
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


def doctor_report(app_dir: Path | str | None = None, library_dir: Path | str | None = None,
                  port: int = DEFAULT_PORT, online: bool = False,
                  local_targets: Iterable[Iterable[Any]] | None = None,
                  tools: dict[str, str | None] | None = None) -> dict[str, Any]:
    """Health split by cause. `tools` ({'node': path|None, 'browser': path|None}) is injectable for tests."""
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
        lines.append(f"  local    {item['name']:<26} {item['url']:<28} {'up' if item['up'] else 'down'}")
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


def probe_local_servers(targets: Iterable[Iterable[Any]] | None = None) -> list[dict[str, Any]]:
    import concurrent.futures
    rows = [local_target(t) for t in (LOCAL_SERVERS if targets is None else targets)]
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, len(rows))) as pool:
        futures = [pool.submit(probe_local, row, 2.0) for row in rows]
        return [{'name': name, 'kind': LOCAL_SERVER_KINDS.get(name, 'other'), 'url': f'http://{BIND_HOST}:{port}{path}',
                 'identify': identify[0] if identify else None, 'up': fut.result()}
                for (name, port, path, identify), fut in zip(rows, futures)]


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
             'identify': identify[0] if identify else None, 'up': None}
            for name, port, path, identify in (local_target(t) for t in LOCAL_SERVERS)],
        'url': f'http://localhost:{DEFAULT_PORT}/',
        'warnings': warnings,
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
        lines.append(f"  local {item['kind']:<5} {item['name']:<26} {item['url']:<28} {state}")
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
        hash_ = views['hashes'].get(view) or (f'#/{view}' if view in ('home', 'forge', 'settings', 'presets')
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
    plan.append({'check': 'server', 'command': [sys.executable, '-I', '-m', 'unittest', 'discover', '-s', 'tests/server',
                                                '-p', 'test_*.py'], 'skip': server_skip})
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


def run_verify(root: Path | str = REPO_ROOT, quick: bool = False,
               runner: Callable[[list[str], Path, float], tuple[int, str]] | None = None,
               which: Callable[[str], str | None] | None = None,
               browser_finder: Callable[[], str | None] | None = None,
               jobs: int = 3) -> dict[str, Any]:
    """Run the gates (in parallel; each suite isolates its temp folders and ports) and give one verdict."""
    import concurrent.futures
    import shutil
    root = Path(root)
    runner = runner or run_subprocess
    plan = verify_plan(root, quick, which or shutil.which, browser_finder or find_browser)

    def run(item: dict[str, Any]) -> dict[str, Any]:
        row = {'check': item['check'], 'command': ' '.join(Path(item['command'][0]).name if i == 0 else part
                                                            for i, part in enumerate(item['command']))}
        if item['skip']:
            row.update(status='skip', exit=None, seconds=0.0, summary='', reason=item['skip']['reason'],
                       requested=item['skip']['requested'])
            return row
        started = time.perf_counter()
        code, output = runner(item['command'], root, VERIFY_TIMEOUTS.get(item['check'], 900))
        summary, cause = summarize_check(item['check'], code, output)
        row.update(status='pass' if code == 0 else 'fail', exit=code,
                   seconds=round(time.perf_counter() - started, 1), summary=summary, reason=cause)
        return row

    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, jobs)) as pool:
        checks = list(pool.map(run, plan))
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
    emit(capabilities_report(args.app or DEFAULT_APP_DIR, probe=not args.no_probe), args.json, format_capabilities, out)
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
    caps.add_argument('--json', action='store_true', help='print one JSON object')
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


def report_usage_error(exc: UsageError, as_json: bool) -> int:
    if as_json:
        print(json.dumps({'ok': False, 'error': {'code': 'usage', 'message': str(exc), 'example': exc.example}}),
              flush=True)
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
        return report_usage_error(exc, as_json)


if __name__ == '__main__':
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(130)
