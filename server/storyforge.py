#!/usr/bin/env python3
"""Story Forge local launcher and server (Python 3.10+, standard library only).

Commands:
  serve   [--port 7707] [--library PATH] [--no-browser] [--allow-host HOST]... [--app PATH]
  doctor  [--online] [--json] [--port N] [--library PATH] [--app PATH]
  version

The server binds 127.0.0.1 only. It serves the static app from app/, stores the
library as one JSON file per document under library/<collection>/<id>.json and
proxies model requests to loopback or allow-listed hosts (streamed, SSE-safe).
See docs/SERVER.md for the operator notes and docs/SPEC.md section 4 for the contract.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import http.client
import json
import logging
import logging.handlers
import os
import platform
import re
import shutil
import socket
import socketserver
import ssl
import sys
import tempfile
import threading
import time
import webbrowser
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable, Iterable
from urllib.parse import unquote, urljoin, urlsplit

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

LOCAL_SERVERS = (
    ('LM Studio', 1234, '/v1'),
    ('Ollama', 11434, '/v1'),
    ('KoboldCpp', 5001, '/v1'),
    ('text-generation-webui', 5000, '/v1'),
    ('SwarmUI', 7801, '/'),
    ('Stable Diffusion WebUI', 7860, '/'),
)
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
                path = (getattr(self, 'path', '') or '').split('?', 1)[0]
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
            self.server.report_error(f'{self.command} {self.path.split("?", 1)[0]}: '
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
    try:
        fd, name = tempfile.mkstemp(prefix='.storyforge-probe-', dir=probe)
        os.close(fd)
        os.unlink(name)
        return True
    except OSError:
        return False


def doctor_report(app_dir: Path | str | None = None, library_dir: Path | str | None = None,
                  port: int = DEFAULT_PORT, online: bool = False,
                  local_targets: Iterable[tuple[str, int, str]] | None = None) -> dict[str, Any]:
    app = Path(app_dir or DEFAULT_APP_DIR)
    library = Path(library_dir or DEFAULT_LIBRARY_DIR)
    targets = list(LOCAL_SERVERS if local_targets is None else local_targets)
    problems: list[str] = []
    version = read_version(app)
    present = (app / 'index.html').is_file()
    writable = library_writable(library)
    py_ok = sys.version_info >= (3, 10)

    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, len(targets) + 3)) as pool:
        port_future = pool.submit(probe_port, port)
        local_futures = [(name, p, path, pool.submit(probe_http, BIND_HOST, p, '/', 2.0)) for name, p, path in targets]
        online_futures = []
        if online:
            for name, url in ONLINE_TARGETS:
                parts = urlsplit(url)
                online_futures.append((name, url, pool.submit(
                    probe_http, parts.hostname or '', parts.port or 443, parts.path or '/', 5.0, True)))
        port_state = port_future.result()
        local = [{'name': name, 'url': f'http://{BIND_HOST}:{p}{path}', 'up': fut.result()[0]}
                 for name, p, path, fut in local_futures]
        online_result = None
        if online:
            online_result = {}
            for name, url, fut in online_futures:
                up, detail = fut.result()
                online_result[name] = {'url': url, 'up': up, 'detail': detail}

    if not py_ok:
        problems.append(f'Python {platform.python_version()} is too old; 3.10 or newer is required')
    if not present:
        problems.append(f'app/index.html is missing in {app}')
    if version == 'unknown':
        problems.append(f'app/js/version.js is missing or has no VERSION in {app}')
    if not writable:
        problems.append(f'library folder is not writable: {library}')
    if port_state == 'other':
        problems.append(f'port {port} is used by another program; start with --port <number>')
    return {
        'ok': not problems,
        'version': version,
        'python': platform.python_version(),
        'app': {'path': str(app), 'present': present},
        'library': {'path': str(library), 'writable': writable},
        'port': {'number': port, 'state': port_state},
        'local': local,
        'online': online_result,
        'problems': problems,
    }


def format_doctor(report: dict[str, Any]) -> str:
    lines = ['Story Forge doctor',
             f"  version  {report['version']}",
             f"  python   {report['python']}",
             f"  app      {report['app']['path']} ({'ok' if report['app']['present'] else 'index.html missing'})",
             f"  library  {report['library']['path']} ({'writable' if report['library']['writable'] else 'NOT writable'})",
             f"  port     {report['port']['number']} {report['port']['state']}"]
    for item in report['local']:
        lines.append(f"  local    {item['name']:<24} {item['url']:<28} {'up' if item['up'] else 'down'}")
    if report['online'] is None:
        lines.append('  online   not checked (use --online)')
    else:
        for name, item in report['online'].items():
            lines.append(f"  online   {name:<24} {'up' if item['up'] else 'down'} ({item['detail']})")
    if report['problems']:
        lines.append('Problems:')
        lines.extend(f'  - {p}' for p in report['problems'])
    lines.append('Result: ready' if report['ok'] else 'Result: NOT ready')
    return '\n'.join(lines)


# --------------------------------------------------------------------------- commands

def cmd_serve(args: argparse.Namespace, opener: Callable[[str], Any] = webbrowser.open,
              out: Any = None, err: Any = None) -> int:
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


def cmd_doctor(args: argparse.Namespace, out: Any = None) -> int:
    out = out or sys.stdout
    report = doctor_report(app_dir=args.app or DEFAULT_APP_DIR, library_dir=library_from_env(args.library),
                           port=args.port, online=args.online)
    # ASCII-escaped JSON survives any console or pipe code page.
    print(json.dumps(report) if args.json else format_doctor(report), file=out, flush=True)
    return 0 if report['ok'] else 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog='storyforge', description='Story Forge local server')
    sub = parser.add_subparsers(dest='command', required=True)
    serve = sub.add_parser('serve', help='serve the app on 127.0.0.1 and open the browser')
    serve.add_argument('--port', type=int, default=DEFAULT_PORT)
    serve.add_argument('--library', help='library folder (default: <repo>/library or STORYFORGE_LIBRARY)')
    serve.add_argument('--no-browser', action='store_true', help='do not open the browser')
    serve.add_argument('--allow-host', action='append', metavar='HOST', help='extra proxy target host (repeatable)')
    serve.add_argument('--app', help=argparse.SUPPRESS)
    serve.add_argument('--log-dir', help=argparse.SUPPRESS)
    doctor = sub.add_parser('doctor', help='check that the app can run')
    doctor.add_argument('--online', action='store_true', help='also check openrouter.ai and aihorde.net')
    doctor.add_argument('--json', action='store_true', help='print one JSON object')
    doctor.add_argument('--port', type=int, default=DEFAULT_PORT)
    doctor.add_argument('--library')
    doctor.add_argument('--app', help=argparse.SUPPRESS)
    sub.add_parser('version', help='print the version')
    return parser


def main(argv: list[str] | None = None, opener: Callable[[str], Any] = webbrowser.open) -> int:
    for stream in (sys.stdout, sys.stderr):
        try:  # a path with characters outside the pipe's code page must not crash output
            stream.reconfigure(errors='backslashreplace')  # type: ignore[union-attr]
        except (AttributeError, ValueError):
            pass
    args = build_parser().parse_args(argv)
    if args.command == 'version':
        print(read_version())
        return 0
    if args.command == 'doctor':
        return cmd_doctor(args)
    return cmd_serve(args, opener=opener)


if __name__ == '__main__':
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(130)
