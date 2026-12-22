"""Tests for server/storyforge.py (stdlib unittest, loopback only, temp dirs, ephemeral ports).

Run from the project root:
    python -I -m unittest discover -s tests/server -p "test_*.py"
"""

from __future__ import annotations

import contextlib
import http.client
import io
import json
import os
import re
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
SCRIPT = REPO / 'server' / 'storyforge.py'
sys.path.insert(0, str(SCRIPT.parent))
sys.dont_write_bytecode = True  # keep server/ free of __pycache__

import storyforge as sf  # noqa: E402

EXPECTED_VERSION = re.search(r"VERSION\s*=\s*'([^']+)'",
                             (REPO / 'app' / 'js' / 'version.js').read_text(encoding='utf-8')).group(1)
LOG_LINE_RE = r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}[:][0-9]{2}[:][0-9]{2} GET /api/ping 200 [0-9]+ms'


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


# --------------------------------------------------------------------------- dummy upstream

class Upstream:
    """A loopback HTTP server the proxy forwards to. release/finished make streaming deterministic."""

    def __init__(self) -> None:
        self.release = threading.Event()
        self.finished = threading.Event()
        owner = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = 'HTTP/1.1'

            def log_message(self, *args):  # keep test output clean
                pass

            def _echo(self):
                length = int(self.headers.get('Content-Length') or 0)
                body = self.rfile.read(length).decode('utf-8') if length else ''
                data = json.dumps({
                    'method': self.command, 'path': self.path, 'body': body,
                    'headers': {k.lower(): v for k, v in self.headers.items()},
                }).encode('utf-8')
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            do_POST = do_PUT = do_PATCH = do_DELETE = _echo

            def do_GET(self):
                route = self.path.split('?', 1)[0]
                if route == '/plain':
                    return self._echo()
                if route == '/chunked':
                    self.send_response(200)
                    self.send_header('Content-Type', 'text/event-stream')
                    self.send_header('Transfer-Encoding', 'chunked')
                    self.end_headers()
                    self._chunk(b'data: first\n\n')
                    owner.release.wait(5)
                    owner.finished.set()
                    self._chunk(b'data: second\n\n')
                    self.wfile.write(b'0\r\n\r\n')
                    self.wfile.flush()
                    return None
                if route == '/close':  # HTTP/1.0 style: no length, body ends at close
                    self.close_connection = True
                    self.send_response(200)
                    self.send_header('Content-Type', 'text/event-stream')
                    self.send_header('Connection', 'close')
                    self.end_headers()
                    self.wfile.write(b'data: a\n\n')
                    self.wfile.flush()
                    owner.release.wait(5)
                    owner.finished.set()
                    self.wfile.write(b'data: b\n\n')
                    self.wfile.flush()
                    return None
                if route == '/teapot':
                    data = b'short and stout'
                    self.send_response(418)
                    self.send_header('Content-Type', 'text/plain')
                    self.send_header('Set-Cookie', 'session=leak')
                    self.send_header('Access-Control-Allow-Origin', '*')
                    self.send_header('X-RateLimit-Remaining', '7')
                    self.send_header('Content-Length', str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                    return None
                if route in ('/redir-out', '/redir-in'):
                    target = 'http://evil.example/x' if route == '/redir-out' else '/plain?x=1'
                    self.send_response(302)
                    self.send_header('Location', target)
                    self.send_header('Content-Length', '0')
                    self.end_headers()
                    return None
                self.send_response(404)
                self.send_header('Content-Length', '0')
                self.end_headers()
                return None

            def _chunk(self, data: bytes) -> None:
                self.wfile.write(f'{len(data):x}\r\n'.encode() + data + b'\r\n')
                self.wfile.flush()

        self.httpd = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.httpd.daemon_threads = True
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, kwargs={'poll_interval': 0.05}, daemon=True)
        self.thread.start()

    def close(self) -> None:
        self.release.set()
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(5)


# --------------------------------------------------------------------------- base

class ServerCase(unittest.TestCase):
    max_body = 1024

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix='storyforge-test-')
        root = Path(self.tmp.name)
        self.root = root
        self.app = root / 'app'
        (self.app / 'js').mkdir(parents=True)
        (self.app / 'css').mkdir()
        (self.app / 'index.html').write_text('<!doctype html><title>Story Forge test</title>', encoding='utf-8')
        (self.app / 'js' / 'main.js').write_text("export const x = 1;\n", encoding='utf-8')
        (self.app / 'css' / 'site.css').write_text('body { background: #000; }\n', encoding='utf-8')
        # doctor's payload group needs the app's version to match the server's
        (self.app / 'js' / 'version.js').write_text(f"export const VERSION = '{EXPECTED_VERSION}';\n",
                                                    encoding='utf-8')
        (root / 'secret.txt').write_text('TOP-SECRET-OUTSIDE-APP', encoding='utf-8')
        self.library = root / 'library'
        self.logs = root / 'logs'
        self.upstream = Upstream()
        self.server = sf.StoryForgeServer(port=0, app_dir=self.app, library_dir=self.library, log_dir=self.logs,
                                          allow_hosts=['example.test'], max_body=self.max_body)
        self.port = self.server.port
        self.thread = threading.Thread(target=self.server.serve_forever, kwargs={'poll_interval': 0.05}, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(5)
        self.upstream.close()
        self.tmp.cleanup()

    def request(self, method: str, path: str, body: bytes | str | None = None,
                headers: dict[str, str] | None = None, host: str | None = None):
        """Send one raw request (no path normalisation) and return (status, headers, body bytes)."""
        if isinstance(body, str):
            body = body.encode('utf-8')
        conn = http.client.HTTPConnection('127.0.0.1', self.port, timeout=15)
        try:
            conn.putrequest(method, path, skip_host=True, skip_accept_encoding=True)
            conn.putheader('Host', host or f'127.0.0.1:{self.port}')
            for key, value in (headers or {}).items():
                conn.putheader(key, value)
            if body is not None:
                conn.putheader('Content-Length', str(len(body)))
            conn.endheaders(body)
            resp = conn.getresponse()
            return resp.status, {k.lower(): v for k, v in resp.getheaders()}, resp.read()
        finally:
            conn.close()

    def json_request(self, method: str, path: str, doc=None, **kw):
        body = json.dumps(doc) if doc is not None else kw.pop('body', None)
        status, headers, data = self.request(method, path, body, **kw)
        return status, (json.loads(data) if data else None)

    def proxy_path(self, route: str) -> str:
        return f'/api/proxy/http/127.0.0.1:{self.upstream.port}{route}'


# --------------------------------------------------------------------------- static

class StaticTests(ServerCase):
    def test_index_and_mime_types(self):
        status, headers, body = self.request('GET', '/')
        self.assertEqual(status, 200)
        self.assertTrue(headers['content-type'].startswith('text/html'))
        self.assertEqual(headers['cache-control'], 'no-cache')
        self.assertIn(b'Story Forge test', body)
        status, headers, _ = self.request('GET', '/js/main.js')
        self.assertEqual(status, 200)
        self.assertTrue(headers['content-type'].startswith('text/javascript'))
        status, headers, _ = self.request('GET', '/css/site.css?v=1')
        self.assertEqual(status, 200)
        self.assertTrue(headers['content-type'].startswith('text/css'))

    def test_head_and_missing(self):
        status, headers, body = self.request('HEAD', '/js/main.js')
        self.assertEqual(status, 200)
        self.assertEqual(body, b'')
        status, headers, body = self.request('GET', '/nope.js')
        self.assertEqual(status, 404)
        self.assertEqual(json.loads(body)['error']['code'], 'not_found')
        status, _, body = self.request('POST', '/index.html', body=b'x')
        self.assertEqual(status, 405)

    def test_traversal_blocked(self):
        for path in ('/../secret.txt', '/%2e%2e/secret.txt', '/js/..%2f..%2fsecret.txt',
                     '/..%5csecret.txt', '/js/%2e%2e/%2e%2e/secret.txt', '/C%3a/Windows/win.ini',
                     '/index.html::$DATA', '/.hidden'):
            with self.subTest(path=path):
                status, headers, body = self.request('GET', path)
                self.assertNotEqual(status, 200)
                self.assertNotIn(b'TOP-SECRET', body)
                self.assertIn('error', json.loads(body))


# --------------------------------------------------------------------------- api + store

class ApiTests(ServerCase):
    def test_ping(self):
        status, data = self.json_request('GET', '/api/ping')
        self.assertEqual(status, 200)
        library = data.pop('library')
        self.assertEqual(data, {'app': 'storyforge', 'version': EXPECTED_VERSION, 'store': True, 'proxy': True})
        self.assertTrue(os.path.isabs(library) and os.path.basename(library) == 'library', library)

    def test_store_crud_with_bak_and_trash(self):
        doc = {'title': 'One', 'updatedAt': '2026-01-01T00:00:00Z', 'kind': 'project', 'index': {'words': 3},
               'text': 'Grüße'}
        status, data = self.json_request('PUT', '/api/store/projects/p1', doc)
        self.assertEqual((status, data), (200, {'ok': True, 'id': 'p1'}))
        status, data = self.json_request('GET', '/api/store/projects/p1')
        self.assertEqual((status, data), (200, doc))
        stored = self.library / 'projects' / 'p1.json'
        self.assertEqual(json.loads(stored.read_text(encoding='utf-8')), doc)

        status, data = self.json_request('GET', '/api/store/projects')
        self.assertEqual(status, 200)
        self.assertEqual(data, [{'id': 'p1', 'title': 'One', 'updatedAt': '2026-01-01T00:00:00Z',
                                 'kind': 'project', 'index': {'words': 3}}])

        doc2 = dict(doc, title='Two')
        self.assertEqual(self.json_request('PUT', '/api/store/projects/p1', doc2)[0], 200)
        bak = self.library / 'projects' / 'p1.json.bak'
        self.assertEqual(json.loads(bak.read_text(encoding='utf-8'))['title'], 'One')
        self.assertEqual(self.json_request('GET', '/api/store/projects/p1')[1]['title'], 'Two')
        self.assertEqual([p.name for p in (self.library / 'projects').iterdir()
                          if p.name.endswith('.tmp')], [])

        status, data = self.json_request('DELETE', '/api/store/projects/p1')
        self.assertEqual((status, data), (200, {'ok': True, 'id': 'p1'}))
        self.assertFalse(stored.exists())
        self.assertFalse(bak.exists())
        trash = sorted(p.name for p in (self.library / '.trash').iterdir())
        self.assertEqual(len(trash), 2)
        self.assertRegex(trash[0], r'^projects-p1-[0-9]{8}T[0-9]{12}Z\.json$')
        self.assertEqual(trash[1], trash[0] + '.bak')
        self.assertEqual(self.json_request('GET', '/api/store/projects/p1')[0], 404)
        self.assertEqual(self.json_request('DELETE', '/api/store/projects/p1')[0], 404)
        self.assertEqual(self.json_request('GET', '/api/store/projects')[1], [])

    def test_list_titles_and_corrupt_file(self):
        self.json_request('PUT', '/api/store/presets/named', {'name': 'By name'})
        self.json_request('PUT', '/api/store/presets/bare', {'other': 1})
        self.json_request('PUT', '/api/store/presets/arr', [1, 2])
        (self.library / 'presets' / 'broken.json').write_text('{not json', encoding='utf-8')
        status, data = self.json_request('GET', '/api/store/presets')
        self.assertEqual(status, 200)
        self.assertEqual({e['id']: e['title'] for e in data}, {'named': 'By name', 'bare': 'bare', 'arr': 'arr'})
        self.assertNotIn('updatedAt', data[0])
        self.assertEqual(self.json_request('GET', '/api/store/presets/broken')[0], 500)
        self.assertEqual(self.json_request('GET', '/api/store/settings')[1], [])

    def test_bad_id_collection_and_body(self):
        for path in ('/api/store/projects/bad.id', '/api/store/projects/' + 'a' * 65, '/api/store/projects/a%20b'):
            with self.subTest(path=path):
                status, data = self.json_request('PUT', path, {'x': 1})
                self.assertEqual(status, 400)
                self.assertEqual(data['error']['code'], 'bad_id')
        status, data = self.json_request('GET', '/api/store/secrets')
        self.assertEqual((status, data['error']['code']), (400, 'bad_collection'))
        status, data = self.json_request('PUT', '/api/store/secrets/x', {'x': 1})
        self.assertEqual((status, data['error']['code']), (400, 'bad_collection'))
        status, data = self.json_request('PUT', '/api/store/projects/p2', body='{nope')
        self.assertEqual((status, data['error']['code']), (400, 'bad_json'))
        status, data = self.json_request('PUT', '/api/store/projects/p2', body='x' * (self.max_body + 1))
        self.assertEqual((status, data['error']['code']), (413, 'too_large'))
        status, data = self.json_request('PUT', '/api/store/projects/p2', body='x' * (4 * 1024 * 1024))
        self.assertEqual((status, data['error']['code']), (413, 'too_large'))  # drained, not reset
        self.assertFalse((self.library / 'projects' / 'p2.json').exists())
        status, data = self.json_request('POST', '/api/store/projects', {'x': 1})
        self.assertEqual(status, 405)
        status, data = self.json_request('GET', '/api/unknown')
        self.assertEqual((status, data['error']['code']), (404, 'not_found'))

    def test_host_and_origin_checks(self):
        for host in ('evil.example', f'evil.example:{self.port}', f'localhost:{self.port + 1}', ''):
            with self.subTest(host=host):
                status, data = self.json_request('GET', '/api/ping', host=host or ' ')
                self.assertEqual((status, data['error']['code']), (403, 'bad_host'))
        self.assertEqual(self.json_request('GET', '/api/ping', host=f'localhost:{self.port}')[0], 200)
        self.assertEqual(self.json_request('GET', '/api/ping', host=f'LOCALHOST:{self.port}')[0], 200)

        bad = {'Origin': 'http://evil.example'}
        status, data = self.json_request('PUT', '/api/store/projects/o1', {'x': 1}, headers=bad)
        self.assertEqual((status, data['error']['code']), (403, 'bad_origin'))
        self.assertFalse((self.library / 'projects' / 'o1.json').exists())
        status, data = self.json_request('GET', self.proxy_path('/plain'), headers=bad)
        self.assertEqual((status, data['error']['code']), (403, 'bad_origin'))
        status, data = self.json_request('GET', self.proxy_path('/plain'), headers={'Origin': 'null'})
        self.assertEqual(status, 403)
        self.assertEqual(self.request('GET', '/', headers=bad)[0], 200)  # plain GET of static files is fine
        good = {'Origin': f'http://localhost:{self.port}'}
        self.assertEqual(self.json_request('PUT', '/api/store/projects/o1', {'x': 1}, headers=good)[0], 200)
        good = {'Origin': f'http://127.0.0.1:{self.port}'}
        self.assertEqual(self.json_request('DELETE', '/api/store/projects/o1', headers=good)[0], 200)

    def test_log_lines_have_no_query_or_bodies(self):
        self.request('GET', '/api/ping?token=SECRETQUERY')
        self.json_request('PUT', '/api/store/projects/logme', {'title': 'SECRETBODY'},
                          headers={'Authorization': 'Bearer SECRETHEADER'})
        (self.library / 'projects' / 'junk.json').write_text('nope', encoding='utf-8')
        self.request('GET', '/api/store/projects')
        self.server.shutdown()
        self.server.server_close()  # flushes and closes the log file
        text = (self.logs / 'storyforge.log').read_text(encoding='utf-8')
        self.assertRegex(text, LOG_LINE_RE)
        self.assertIn('PUT /api/store/projects/logme 200', text)
        self.assertIn('corrupt document skipped: projects/junk.json', text)
        for secret in ('SECRETQUERY', 'SECRETBODY', 'SECRETHEADER', 'token='):
            self.assertNotIn(secret, text)

    def test_proxied_paths_are_logged_only_to_the_host(self):
        # Pollinations carries the prompt in the URL path; the log must not keep it.
        self.request('GET', self.proxy_path('/prompt/SECRETPROMPT%20text?seed=1'))
        self.server.shutdown()
        self.server.server_close()
        text = (self.logs / 'storyforge.log').read_text(encoding='utf-8')
        self.assertRegex(text, rf'GET /api/proxy/http/127\.0\.0\.1:{self.upstream.port}/\.\.\. \d{{3}} ')
        self.assertNotIn('SECRETPROMPT', text)

    def test_a_burst_of_connections_is_never_refused(self):
        # A page load asks for every module at once; a full accept queue answers with a reset, and
        # one missing module stops the whole app from starting.
        failed, gate = [], threading.Barrier(120)

        def one():
            gate.wait()
            try:
                if self.request('GET', '/index.html')[0] != 200:
                    failed.append('status')
            except OSError as err:
                failed.append(type(err).__name__)

        for _ in range(4):
            threads = [threading.Thread(target=one) for _ in range(120)]
            for t in threads:
                t.start()
            for t in threads:
                t.join(30)
        self.assertEqual(failed, [])

    def test_second_server_cannot_take_the_port(self):
        with self.assertRaises(OSError):
            sf.StoryForgeServer(port=self.port, app_dir=self.app, library_dir=self.library)


# --------------------------------------------------------------------------- proxy

class ProxyTests(ServerCase):
    def test_plain_post_forwards_body_query_and_allowed_headers(self):
        status, headers, body = self.request(
            'POST', self.proxy_path('/plain') + '?q=1&b=%20x', body='{"hello":"world"}',
            headers={'Content-Type': 'application/json', 'Authorization': 'Bearer k', 'X-Title': 'SF',
                     'Cookie': 'no=1', 'Origin': f'http://localhost:{self.port}'})
        self.assertEqual(status, 200)
        self.assertTrue(headers['content-type'].startswith('application/json'))
        echo = json.loads(body)
        self.assertEqual(echo['method'], 'POST')
        self.assertEqual(echo['path'], '/plain?q=1&b=%20x')
        self.assertEqual(echo['body'], '{"hello":"world"}')
        self.assertEqual(echo['headers']['authorization'], 'Bearer k')
        self.assertEqual(echo['headers']['x-title'], 'SF')
        self.assertEqual(echo['headers']['host'], f'127.0.0.1:{self.upstream.port}')
        self.assertNotIn('cookie', echo['headers'])
        self.assertNotIn('origin', echo['headers'])

    def test_status_and_header_filtering(self):
        status, headers, body = self.request('GET', self.proxy_path('/teapot'))
        self.assertEqual(status, 418)
        self.assertEqual(headers['content-type'], 'text/plain')
        self.assertEqual(body, b'short and stout')
        self.assertEqual(headers['x-ratelimit-remaining'], '7')
        self.assertNotIn('set-cookie', headers)
        self.assertNotIn('access-control-allow-origin', headers)

    def _assert_streams(self, route: str, first: bytes, second: bytes) -> None:
        conn = http.client.HTTPConnection('127.0.0.1', self.port, timeout=15)
        try:
            conn.request('GET', self.proxy_path(route))
            resp = conn.getresponse()
            self.assertEqual(resp.status, 200)
            self.assertEqual(resp.getheader('Content-Type'), 'text/event-stream')
            got = b''
            deadline = time.monotonic() + 4
            while first not in got and time.monotonic() < deadline:
                got += resp.read1(1024)
            self.assertIn(first, got)
            # The upstream is still blocked: the proxy relayed chunk 1 before the upstream finished.
            self.assertFalse(self.upstream.finished.is_set())
            self.upstream.release.set()
            rest = resp.read()
            self.assertIn(second, got + rest)
            self.assertTrue(self.upstream.finished.is_set())
        finally:
            conn.close()

    def test_chunked_upstream_streams(self):
        self._assert_streams('/chunked', b'data: first\n\n', b'data: second\n\n')

    def test_close_delimited_upstream_streams(self):
        self._assert_streams('/close', b'data: a\n\n', b'data: b\n\n')

    def test_redirects(self):
        status, data = self.json_request('GET', self.proxy_path('/redir-out'))
        self.assertEqual((status, data['error']['code']), (403, 'redirect_blocked'))
        status, headers, _ = self.request('GET', self.proxy_path('/redir-in'))
        self.assertEqual(status, 302)
        self.assertEqual(headers['location'], self.proxy_path('/plain?x=1'))

    def test_refuses_hosts_outside_allow_list(self):
        for path in ('/api/proxy/https/evil.example.com/v1/models', '/api/proxy/http/openrouter.ai.evil.com/x',
                     '/api/proxy/http/10.0.0.1:80/x'):
            with self.subTest(path=path):
                status, data = self.json_request('GET', path)
                self.assertEqual((status, data['error']['code']), (403, 'host_not_allowed'))
        for path in (f'/api/proxy/http/user@127.0.0.1:{self.upstream.port}/plain',
                     f'/api/proxy/ftp/127.0.0.1:{self.upstream.port}/plain',
                     '/api/proxy/http//plain', '/api/proxy/http/127.0.0.1:99999/x', '/api/proxy'):
            with self.subTest(path=path):
                status, data = self.json_request('GET', path)
                self.assertEqual((status, data['error']['code']), (400, 'bad_target'))
        self.assertTrue(self.server.host_allowed('Example.TEST'))
        self.assertTrue(self.server.host_allowed('OpenRouter.ai'))
        self.assertTrue(self.server.host_allowed('::1'))
        self.assertFalse(self.server.host_allowed('sub.openrouter.ai'))

    def test_unreachable_upstream_is_502(self):
        port = free_port()
        status, data = self.json_request('GET', f'/api/proxy/http/127.0.0.1:{port}/v1/models')
        self.assertEqual(status, 502)
        self.assertEqual(data['error']['code'], 'upstream_unreachable')

    def test_target_parsing(self):
        self.assertEqual(sf.parse_proxy_target('https/OpenRouter.ai/api/v1/chat'),
                         ('https', 'openrouter.ai', 443, '/api/v1/chat'))
        self.assertEqual(sf.parse_proxy_target('http/[::1]:1234/v1'), ('http', '::1', 1234, '/v1'))
        self.assertEqual(sf.parse_proxy_target('http/localhost:11434'), ('http', 'localhost', 11434, '/'))
        self.assertIsInstance(sf.parse_proxy_target('http/a%40b/x'), str)


# --------------------------------------------------------------------------- CLI

class CliTests(unittest.TestCase):
    def run_cli(self, *args: str, timeout: float = 30) -> subprocess.CompletedProcess:
        return subprocess.run([sys.executable, '-I', str(SCRIPT), *args], capture_output=True, text=True,
                              timeout=timeout, cwd=str(REPO),
                              env={**os.environ, 'ASSETFORGE': 'storyforge-test-no-assetforge'})

    def test_version(self):
        result = self.run_cli('version')
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stdout.strip(), EXPECTED_VERSION)

    def test_doctor_json_shape(self):
        with tempfile.TemporaryDirectory() as tmp:
            app = Path(tmp) / 'app'
            app.mkdir()
            result = self.run_cli('doctor', '--json', '--app', str(app), '--library', str(Path(tmp) / 'lib'),
                                  '--port', str(free_port()))
            report = json.loads(result.stdout)
            self.assertEqual(set(report), {'ok', 'health', 'version', 'python', 'app', 'library', 'port', 'local',
                                           'online', 'toolchain', 'payload', 'sound', 'problems', 'warnings'})
            self.assertFalse(report['ok'])  # temp app has no index.html
            self.assertEqual(result.returncode, 1)
            self.assertEqual(report['app'], {'path': str(app), 'present': False})
            self.assertTrue(report['library']['writable'])
            self.assertFalse((Path(tmp) / 'lib').exists())  # doctor never creates the library
            self.assertEqual(report['port']['state'], 'free')
            self.assertEqual(len(report['local']), len(sf.LOCAL_SERVERS))
            for item in report['local']:
                self.assertEqual(set(item), {'name', 'url', 'up'})
            self.assertIsNone(report['online'])
            self.assertTrue(any('index.html' in p for p in report['problems']))
            human = self.run_cli('doctor', '--app', str(app), '--port', str(free_port()))
            self.assertIn('Story Forge doctor', human.stdout)

    def test_serve_banner_and_ping(self):
        with tempfile.TemporaryDirectory() as tmp:
            app = Path(tmp) / 'app'
            app.mkdir()
            (app / 'index.html').write_text('<!doctype html>', encoding='utf-8')
            proc = subprocess.Popen([sys.executable, '-I', str(SCRIPT), 'serve', '--port', '0', '--no-browser',
                                     '--app', str(app), '--library', str(Path(tmp) / 'lib'),
                                     '--log-dir', str(Path(tmp) / 'logs')],
                                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, cwd=str(REPO))
            try:
                banner = proc.stdout.readline()
                match = re.search(r'http://localhost:(\d+)/', banner)
                self.assertIsNotNone(match, banner)
                self.assertIn('Library:', proc.stdout.readline())
                port = int(match.group(1))
                self.assertEqual(sf.probe_port(port), 'storyforge')
                self.assertTrue((Path(tmp) / 'lib').is_dir())
            finally:
                proc.terminate()
                proc.communicate(timeout=10)


class CtrlCTests(unittest.TestCase):
    def test_serve_stops_cleanly_on_ctrl_c(self):
        import _thread

        class Banner(io.StringIO):
            def __init__(self):
                super().__init__()
                self.ready = threading.Event()

            def write(self, text):
                if 'Ctrl+C' in text:
                    self.ready.set()
                return super().write(text)

        out = Banner()

        def interrupt():
            if out.ready.wait(10):
                time.sleep(0.3)
                _thread.interrupt_main()  # what Ctrl+C does to the serving main thread

        with tempfile.TemporaryDirectory() as tmp:
            app = Path(tmp) / 'app'
            app.mkdir()
            (app / 'index.html').write_text('<!doctype html>', encoding='utf-8')
            threading.Thread(target=interrupt, daemon=True).start()
            with contextlib.redirect_stdout(out):
                code = sf.main(['serve', '--port', '0', '--no-browser', '--app', str(app),
                                '--library', str(Path(tmp) / 'lib'), '--log-dir', str(Path(tmp) / 'logs')])
            self.assertEqual(code, 0)
            self.assertIn('Story Forge stopped.', out.getvalue())


class ServeAndDoctorInProcessTests(ServerCase):
    def test_serve_when_already_running_or_port_taken(self):
        opened = []
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = sf.main(['serve', '--port', str(self.port), '--library', str(self.library)], opener=opened.append)
        self.assertEqual(code, 0)
        self.assertEqual(opened, [f'http://localhost:{self.port}/'])
        self.assertIn('already running', out.getvalue())
        opened.clear()
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            code = sf.main(['serve', '--port', str(self.upstream.port), '--no-browser'], opener=opened.append)
        self.assertEqual(code, 2)
        self.assertEqual(opened, [])
        self.assertIn(f'Port {self.upstream.port}', err.getvalue())
        self.assertIn('--port', err.getvalue())

    def test_doctor_report(self):
        closed = free_port()
        report = sf.doctor_report(app_dir=self.app, library_dir=self.library, port=self.port,
                                  local_targets=[('dummy', self.upstream.port, '/v1'), ('closed', closed, '/v1')])
        self.assertTrue(report['ok'], report['problems'])
        self.assertEqual(report['version'], EXPECTED_VERSION)
        self.assertEqual(report['port'], {'number': self.port, 'state': 'storyforge'})
        self.assertEqual(report['local'], [
            {'name': 'dummy', 'url': f'http://127.0.0.1:{self.upstream.port}/v1', 'up': True},
            {'name': 'closed', 'url': f'http://127.0.0.1:{closed}/v1', 'up': False}])
        report = sf.doctor_report(app_dir=self.app, library_dir=self.library, port=self.upstream.port,
                                  local_targets=[])
        self.assertEqual(report['port']['state'], 'other')
        self.assertFalse(report['ok'])


if __name__ == '__main__':
    unittest.main()
