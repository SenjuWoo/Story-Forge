"""Story Forge end-to-end smoke test (Python standard library only).

Starts the launcher server on a free port with a temporary library, opens
http://localhost:<port>/?selftest=1 in headless Microsoft Edge or Chrome, reads the JSON the in-app
self-test writes to <pre id="selftest-result">, prints a short summary and exits 0 only when
`ok` is true.

Two drivers:
  dump  --headless=new --virtual-time-budget --dump-dom (fast, no sockets)
  cdp   Chrome DevTools Protocol over a tiny stdlib WebSocket client, real time, polls the page
The default `auto` runs `dump` and falls back to `cdp` when the dump has no final verdict.

Usage:
  python tests/e2e/smoke.py [--browser PATH] [--timeout 180] [--mode auto|dump|cdp]
                            [--keep] [--url-extra "debug=1"]
"""

from __future__ import annotations

import argparse
import base64
import html
import json
import os
import re
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SERVER = ROOT / 'server' / 'storyforge.py'
RESULT_RE = re.compile(r'<pre[^>]*id="selftest-result"[^>]*>(.*?)</pre>', re.S)


# --------------------------------------------------------------------------------------------
# Helpers
# --------------------------------------------------------------------------------------------

def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]


def find_browser(explicit: str | None) -> str | None:
    if explicit:
        return explicit if Path(explicit).exists() else shutil.which(explicit)
    candidates = []
    for env in ('PROGRAMFILES(X86)', 'PROGRAMFILES', 'LOCALAPPDATA'):
        base = os.environ.get(env)
        if base:
            candidates.append(Path(base) / 'Microsoft' / 'Edge' / 'Application' / 'msedge.exe')
    for env in ('PROGRAMFILES', 'PROGRAMFILES(X86)', 'LOCALAPPDATA'):
        base = os.environ.get(env)
        if base:
            candidates.append(Path(base) / 'Google' / 'Chrome' / 'Application' / 'chrome.exe')
    for c in candidates:
        if c.exists():
            return str(c)
    for name in ('msedge', 'microsoft-edge', 'google-chrome', 'chrome', 'chromium', 'chromium-browser'):
        found = shutil.which(name)
        if found:
            return found
    return None


def wait_for_ping(port: int, timeout: float, proc: subprocess.Popen) -> bool:
    end = time.time() + timeout
    url = f'http://localhost:{port}/api/ping'
    while time.time() < end:
        if proc.poll() is not None:
            return False
        try:
            with urllib.request.urlopen(url, timeout=2) as r:
                if json.loads(r.read().decode('utf-8')).get('app') == 'storyforge':
                    return True
        except Exception:
            time.sleep(0.2)
    return False


def kill_tree(proc: subprocess.Popen | None) -> None:
    if not proc or proc.poll() is not None:
        return
    if os.name == 'nt':
        subprocess.run(['taskkill', '/PID', str(proc.pid), '/T', '/F'], capture_output=True)
    else:
        proc.terminate()
    try:
        proc.wait(timeout=10)
    except Exception:
        proc.kill()


def rmtree_retry(path: str) -> None:
    for _ in range(10):
        try:
            shutil.rmtree(path)
            return
        except FileNotFoundError:
            return
        except OSError:
            time.sleep(0.5)
    shutil.rmtree(path, ignore_errors=True)


def browser_flags(profile: str) -> list[str]:
    return ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
            '--disable-extensions', '--disable-background-networking', '--disable-sync',
            '--mute-audio', f'--user-data-dir={profile}']


# --------------------------------------------------------------------------------------------
# Driver 1: --dump-dom with a virtual time budget
# --------------------------------------------------------------------------------------------

def run_dump(browser: str, url: str, timeout: float, budget_ms: int) -> dict | None:
    profile = tempfile.mkdtemp(prefix='sf-edge-')
    proc = None
    try:
        args = [browser, *browser_flags(profile), f'--virtual-time-budget={budget_ms}', '--dump-dom', url]
        proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        try:
            out, _ = proc.communicate(timeout=timeout)
        except subprocess.TimeoutExpired:
            kill_tree(proc)
            return None
        m = RESULT_RE.search(out.decode('utf-8', 'replace'))
        if not m:
            return None
        try:
            return json.loads(html.unescape(m.group(1)))
        except json.JSONDecodeError:
            return None
    finally:
        kill_tree(proc)
        rmtree_retry(profile)


# --------------------------------------------------------------------------------------------
# Driver 2: Chrome DevTools Protocol (real time)
# --------------------------------------------------------------------------------------------

class WebSocket:
    """Minimal RFC 6455 client: text frames out (masked), text/continuation/ping/close in."""

    def __init__(self, url: str, timeout: float = 30):
        m = re.match(r'ws://([^/:]+):(\d+)(/.*)', url)
        if not m:
            raise ValueError(f'bad websocket url {url}')
        host, port, path = m.group(1), int(m.group(2)), m.group(3)
        self.sock = socket.create_connection((host, port), timeout=timeout)
        key = base64.b64encode(os.urandom(16)).decode()
        req = (f'GET {path} HTTP/1.1\r\nHost: {host}:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
               f'Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n')
        self.sock.sendall(req.encode())
        buf = b''
        while b'\r\n\r\n' not in buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise ConnectionError('websocket handshake failed')
            buf += chunk
        head, self.pending = buf.split(b'\r\n\r\n', 1)
        if b' 101 ' not in head.split(b'\r\n', 1)[0]:
            raise ConnectionError(f'websocket handshake refused: {head[:120]!r}')

    def _recv_exact(self, n: int) -> bytes:
        while len(self.pending) < n:
            chunk = self.sock.recv(max(4096, n - len(self.pending)))
            if not chunk:
                raise ConnectionError('websocket closed')
            self.pending += chunk
        out, self.pending = self.pending[:n], self.pending[n:]
        return out

    def send(self, text: str) -> None:
        data = text.encode('utf-8')
        header = bytearray([0x81])
        n = len(data)
        if n < 126:
            header.append(0x80 | n)
        elif n < 65536:
            header.append(0x80 | 126)
            header += struct.pack('>H', n)
        else:
            header.append(0x80 | 127)
            header += struct.pack('>Q', n)
        mask = os.urandom(4)
        header += mask
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(data))
        self.sock.sendall(bytes(header) + masked)

    def recv(self) -> str:
        parts = []
        while True:
            b1, b2 = self._recv_exact(2)
            fin, opcode = b1 & 0x80, b1 & 0x0F
            n = b2 & 0x7F
            if n == 126:
                n = struct.unpack('>H', self._recv_exact(2))[0]
            elif n == 127:
                n = struct.unpack('>Q', self._recv_exact(8))[0]
            mask = self._recv_exact(4) if b2 & 0x80 else None
            payload = self._recv_exact(n)
            if mask:
                payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
            if opcode == 0x9:  # ping -> pong
                self.sock.sendall(bytes([0x8A, 0x80]) + os.urandom(4))
                continue
            if opcode == 0x8:
                raise ConnectionError('websocket closed by peer')
            if opcode in (0x1, 0x2, 0x0):
                parts.append(payload)
                if fin:
                    return b''.join(parts).decode('utf-8', 'replace')

    def close(self) -> None:
        try:
            self.sock.close()
        except OSError:
            pass


class CDP:
    """A page session over the DevTools protocol."""

    def __init__(self, browser: str, extra_flags: list[str] | None = None, start_timeout: float = 30):
        self.profile = tempfile.mkdtemp(prefix='sf-edge-')
        args = [browser, *browser_flags(self.profile), '--remote-debugging-port=0', *(extra_flags or []), 'about:blank']
        self.proc = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        port_file = Path(self.profile) / 'DevToolsActivePort'
        end = time.time() + start_timeout
        while not port_file.exists() or not port_file.read_text().strip():
            if time.time() > end or self.proc.poll() is not None:
                self.close()
                raise RuntimeError('the browser did not open a DevTools port')
            time.sleep(0.1)
        self.port = int(port_file.read_text().splitlines()[0])
        target = None
        while target is None and time.time() < end:
            try:
                with urllib.request.urlopen(f'http://127.0.0.1:{self.port}/json/list', timeout=3) as r:
                    pages = [t for t in json.loads(r.read()) if t.get('type') == 'page']
                target = pages[0] if pages else None
            except Exception:
                time.sleep(0.2)
        if not target:
            self.close()
            raise RuntimeError('no page target in the browser')
        self.ws = WebSocket(target['webSocketDebuggerUrl'])
        self.seq = 0

    def call(self, method: str, params: dict | None = None, timeout: float = 30) -> dict:
        self.seq += 1
        my = self.seq
        self.ws.send(json.dumps({'id': my, 'method': method, 'params': params or {}}))
        self.ws.sock.settimeout(timeout)
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get('id') == my:
                if 'error' in msg:
                    raise RuntimeError(f'{method}: {msg["error"]}')
                return msg.get('result', {})

    def evaluate(self, expression: str):
        r = self.call('Runtime.evaluate', {'expression': expression, 'returnByValue': True, 'awaitPromise': True})
        return (r.get('result') or {}).get('value')

    def navigate(self, url: str) -> None:
        self.call('Page.enable')
        self.call('Page.navigate', {'url': url})

    def viewport(self, width: int, height: int, mobile: bool = False, scale: float = 1) -> None:
        self.call('Emulation.setDeviceMetricsOverride', {'width': width, 'height': height, 'deviceScaleFactor': scale, 'mobile': mobile})

    def screenshot(self, path: str) -> None:
        data = self.call('Page.captureScreenshot', {'format': 'png'})['data']
        Path(path).write_bytes(base64.b64decode(data))

    def close(self) -> None:
        try:
            self.ws.close()
        except Exception:
            pass
        kill_tree(getattr(self, 'proc', None))
        rmtree_retry(self.profile)


def run_cdp(browser: str, url: str, timeout: float) -> dict | None:
    cdp = CDP(browser)
    try:
        cdp.navigate(url)
        end = time.time() + timeout
        expr = "(() => { const e = document.getElementById('selftest-result'); return e ? e.textContent : null; })()"
        while time.time() < end:
            try:
                txt = cdp.evaluate(expr)
            except Exception:
                txt = None
            if txt:
                try:
                    data = json.loads(txt)
                except json.JSONDecodeError:
                    data = None
                if data and not data.get('running'):
                    return data
            time.sleep(0.5)
        return None
    finally:
        cdp.close()


# --------------------------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------------------------

def summarize(result: dict, driver: str) -> None:
    print(f"self-test ({driver}): {'OK' if result.get('ok') else 'FAILED'} - {result.get('passed', 0)} passed, "
          f"{len(result.get('failed', []))} failed, {result.get('ms', 0)} ms")
    for f in result.get('failed', []):
        print(f"  FAIL {f.get('step')}: {f.get('error')}")
    if result.get('skipped'):
        print(f"  skipped (no step file yet): {', '.join(result['skipped'])}")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description='Story Forge headless smoke test')
    ap.add_argument('--browser', help='path to msedge.exe / chrome.exe')
    ap.add_argument('--timeout', type=float, default=180, help='seconds for the whole browser run')
    ap.add_argument('--mode', choices=['auto', 'dump', 'cdp'], default='auto')
    ap.add_argument('--budget', type=int, default=120000, help='virtual time budget for dump mode (ms)')
    ap.add_argument('--keep', action='store_true', help='leave the server running and print the URL')
    ap.add_argument('--url-extra', default='', help='extra query string, e.g. "debug=1"')
    args = ap.parse_args(argv)

    browser = find_browser(args.browser)
    if not browser:
        print('No Microsoft Edge or Chrome found. Pass --browser PATH.', file=sys.stderr)
        return 2

    library = tempfile.mkdtemp(prefix='sf-lib-')
    logs = tempfile.mkdtemp(prefix='sf-log-')
    port = free_port()
    server = None
    try:
        server = subprocess.Popen(
            [sys.executable, '-I', str(SERVER), 'serve', '--no-browser', '--port', str(port), '--library', library, '--log-dir', logs],
            stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        if not wait_for_ping(port, 20, server):
            err = server.stderr.read().decode('utf-8', 'replace') if server.poll() is not None and server.stderr else ''
            print(f'The server did not answer /api/ping on port {port}. {err.strip()}', file=sys.stderr)
            return 2
        url = f'http://localhost:{port}/?selftest=1' + (f'&{args.url_extra.lstrip("&?")}' if args.url_extra else '')
        if args.keep:
            print(f'Server running: {url}  (library {library}); press Ctrl+C to stop.')

        result, driver = None, args.mode
        if args.mode in ('auto', 'dump'):
            result, driver = run_dump(browser, url, args.timeout, args.budget), 'dump'
            if result is None or result.get('running'):
                if args.mode == 'dump':
                    print('dump: no final verdict in the DOM (the self-test did not finish under virtual time).', file=sys.stderr)
                result = None if args.mode == 'auto' else result
        if result is None and args.mode in ('auto', 'cdp'):
            if args.mode == 'auto':
                print('dump driver gave no verdict; retrying in real time over DevTools.')
            result, driver = run_cdp(browser, url, args.timeout), 'cdp'
        if not result:
            print('No self-test verdict found (timeout or the app did not boot).', file=sys.stderr)
            return 1
        summarize(result, driver)
        if args.keep:
            try:
                while True:
                    time.sleep(1)
            except KeyboardInterrupt:
                pass
        return 0 if result.get('ok') else 1
    finally:
        kill_tree(server)
        rmtree_retry(library)
        rmtree_retry(logs)


if __name__ == '__main__':
    sys.exit(main())
