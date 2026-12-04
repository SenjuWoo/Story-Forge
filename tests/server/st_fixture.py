"""Test helpers: a SillyTavern folder in a temp dir (from tests/fixtures/st-folder plus generated PNGs),
and small loopback servers that answer fixed routes like the real local servers do."""

from __future__ import annotations

import base64
import json
import shutil
import struct
import threading
import time
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

FIXTURE = Path(__file__).resolve().parents[1] / 'fixtures' / 'st-folder'

JUNIPER_CARD = {
    'spec': 'chara_card_v3', 'spec_version': '3.0',
    'data': {'name': 'Juniper', 'description': 'A 28-year-old lamplighter who talks to moths.',
             'personality': 'Bright, restless.', 'scenario': 'The lighthouse stair.',
             'first_mes': 'Juniper holds up the lantern. "Mind the ninth step."', 'mes_example': '',
             'tags': ['fixture'], 'extensions': {}},
}


def _chunk(kind: bytes, data: bytes) -> bytes:
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xFFFFFFFF)


def png_bytes(text: dict[str, str] | None = None) -> bytes:
    """A 1x1 PNG with optional tEXt chunks (keyword -> latin-1 text)."""
    ihdr = struct.pack('>IIBBBBB', 1, 1, 8, 6, 0, 0, 0)
    raw = zlib.compress(b'\x00\xff\xff\xff\xff')
    chunks = [_chunk(b'IHDR', ihdr)]
    for key, value in (text or {}).items():
        chunks.append(_chunk(b'tEXt', key.encode('latin-1') + b'\x00' + value.encode('latin-1')))
    chunks += [_chunk(b'IDAT', raw), _chunk(b'IEND', b'')]
    return b'\x89PNG\r\n\x1a\n' + b''.join(chunks)


def card_png(card: dict) -> bytes:
    return png_bytes({'chara': base64.b64encode(json.dumps(card).encode('utf-8')).decode('ascii')})


def make_st_folder(dest: Path) -> Path:
    """Copy the fixture to dest/SillyTavern and add the binary files: a PNG card, a persona avatar and
    a background. Returns the SillyTavern folder."""
    root = dest / 'SillyTavern'
    shutil.copytree(FIXTURE, root)
    user = root / 'data' / 'default-user'
    for sub in ('User Avatars', 'backgrounds', 'group chats', 'TextGen Settings'):
        (user / sub).mkdir(parents=True, exist_ok=True)
    (root / 'data' / '_cache').mkdir(exist_ok=True)  # an internal folder, never a user
    (user / 'characters' / 'Juniper.png').write_bytes(card_png(JUNIPER_CARD))
    (user / 'User Avatars' / 'user-default.png').write_bytes(png_bytes())
    (user / 'backgrounds' / 'harbour at night.png').write_bytes(png_bytes())
    (root / 'Start.bat').write_text('@echo off\r\n', encoding='utf-8')
    return root


class FakeServer:
    """Answers (method, path) routes with (status, JSON value or text); anything else 404 JSON.
    `delay` seconds are waited before every answer."""

    def __init__(self, routes: dict[tuple[str, str], tuple[int, object]] | None = None, delay: float = 0.0,
                 fallback: tuple[int, object] | None = None) -> None:
        self.routes = routes or {}
        self.calls: list[tuple[str, str]] = []
        owner = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def _answer(self):
                length = int(self.headers.get('Content-Length') or 0)
                if length:
                    self.rfile.read(length)
                path = self.path.split('?', 1)[0]
                owner.calls.append((self.command, path))
                if delay:
                    time.sleep(delay)
                status, value = owner.routes.get((self.command, path), fallback or (404, {'detail': 'Not Found'}))
                body = value.encode('utf-8') if isinstance(value, str) else json.dumps(value).encode('utf-8')
                try:
                    self.send_response(status)
                    self.send_header('Content-Type', 'text/plain' if isinstance(value, str) else 'application/json')
                    self.send_header('Content-Length', str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                except OSError:
                    pass

            do_GET = do_POST = _answer

        self.httpd = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.httpd.daemon_threads = True
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, kwargs={'poll_interval': 0.05}, daemon=True)
        self.thread.start()

    def close(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(5)
