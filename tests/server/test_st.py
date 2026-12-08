"""Read-only access to a SillyTavern folder: GET /api/st/find, /api/st/scan and /api/st/file.

The folder is tests/fixtures/st-folder copied to a temp dir with generated PNGs (st_fixture.py).
Run from the project root:
    python -I -m unittest discover -s tests/server -p "test_*.py"
"""

from __future__ import annotations

import http.client
import json
import os
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.parse import quote

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / 'server'))
sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True

import storyforge as sf  # noqa: E402
from st_fixture import JUNIPER_CARD, make_st_folder  # noqa: E402


def snapshot(root: Path) -> list[tuple[str, int, int]]:
    return sorted((str(p.relative_to(root)), p.stat().st_size, p.stat().st_mtime_ns) for p in root.rglob('*') if p.is_file())


class StFolderTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix='storyforge-st-')
        self.base = Path(self.tmp.name)
        self.root = make_st_folder(self.base)
        self.user = self.root / 'data' / 'default-user'
        (self.base / 'outside.json').write_text('{"secret": "outside the folder"}', encoding='utf-8')

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def error(self, fn, *args):
        with self.assertRaises(sf.StError) as caught:
            fn(*args)
        return caught.exception.status, caught.exception.code

    def test_the_folder_is_found_from_any_level(self):
        real = Path(os.path.realpath(self.root))
        for given in (self.root, self.root / 'data', self.user, str(self.root) + os.sep, f'"{self.root}"'):
            self.assertEqual(sf.st_root(str(given)), real, given)
        # One level down too: a launcher folder wrapping the install.
        self.assertEqual(sf.st_root(str(self.base)), real)
        empty = self.base / 'empty'
        empty.mkdir()
        self.assertEqual(self.error(sf.st_root, str(empty)), (404, 'not_sillytavern'))
        self.assertEqual(self.error(sf.st_root, str(self.base / 'nope')), (404, 'not_found'))
        self.assertEqual(self.error(sf.st_root, 'relative/folder'), (400, 'bad_path'))
        self.assertEqual(self.error(sf.st_root, ''), (400, 'bad_path'))
        self.assertEqual(self.error(sf.st_root, '\\\\server\\share\\SillyTavern'), (400, 'bad_path'))
        self.assertEqual(self.error(sf.st_root, '//server/share'), (400, 'bad_path'))
        self.assertEqual(self.error(sf.st_root, '/srv/x\x00y'), (400, 'bad_path'))

    def test_older_layout_with_public_characters(self):
        old = self.base / 'OldTavern'
        (old / 'public' / 'characters').mkdir(parents=True)
        (old / 'public' / 'characters' / 'A.json').write_text('{"name": "A"}', encoding='utf-8')
        root = sf.st_root(str(old))
        self.assertEqual([u for u, _ in sf.st_users(root)], ['public'])
        self.assertEqual(sf.st_scan(root)['users'][0]['kinds']['characters']['count'], 1)

    def test_scan_counts_every_kind(self):
        before = snapshot(self.root)
        scan = sf.st_scan(sf.st_root(str(self.root)))
        self.assertEqual([u['name'] for u in scan['users']], ['default-user'])  # _cache is not a user
        kinds = scan['users'][0]['kinds']
        counts = {k: v['count'] for k, v in kinds.items()}
        self.assertEqual(counts['characters'], 3)
        self.assertEqual(counts['worlds'], 2)
        self.assertEqual(counts['chats'], 1)
        self.assertEqual(kinds['chats']['folders'][0]['name'], 'Mira Vale')
        self.assertEqual((counts['group chats'], counts['groups'], counts['OpenAI Settings'], counts['TextGen Settings']), (1, 1, 1, 1))
        self.assertEqual((counts['User Avatars'], counts['backgrounds']), (1, 1))
        self.assertTrue(scan['users'][0]['settings'])
        card = next(f for f in kinds['characters']['files'] if f['name'] == 'Juniper.png')
        self.assertGreater(card['size'], 0)
        self.assertRegex(card['modified'], r'^\d{4}-\d\d-\d\dT')
        self.assertEqual(snapshot(self.root), before)  # nothing written

    def test_reads_are_confined(self):
        root = sf.st_root(str(self.root))
        data, ctype = sf.st_read(root, 'default-user/characters/Mira Vale.json')
        self.assertEqual(json.loads(data)['data']['name'], 'Mira Vale')
        self.assertTrue(ctype.startswith('application/json'))
        png, ctype = sf.st_read(root, 'default-user/characters/Juniper.png')
        self.assertEqual((png[:8], ctype), (b'\x89PNG\r\n\x1a\n', 'image/png'))
        chat, ctype = sf.st_read(root, 'default-user/chats/Mira Vale/Mira Vale - 2025-01-01@12h00m00s.jsonl')
        self.assertIn(b'tide table', chat)
        self.assertTrue(ctype.startswith('application/x-ndjson'))
        for rel, expected in {
            'default-user/secrets.json': (403, 'bad_path'),
            'default-user/characters/../secrets.json': (400, 'bad_path'),
            'default-user/characters/./Mira Vale.json': (400, 'bad_path'),
            '../outside.json': (400, 'bad_path'),
            '/etc/passwd': (400, 'bad_path'),
            'default-user\\characters\\Old Tom.json': (400, 'bad_path'),
            'default-user/characters/C:x.json': (400, 'bad_path'),
            'default-user/characters/.hidden.json': (400, 'bad_path'),
            'default-user/extensions/x.json': (403, 'bad_path'),
            'default-user/characters/deep/Old Tom.json': (403, 'bad_path'),
            'default-user/characters': (403, 'bad_path'),
            'nobody/characters/Old Tom.json': (404, 'not_found'),
            '_cache/characters/x.json': (404, 'not_found'),
            'default-user/characters/Missing.json': (404, 'not_found'),
            'default-user/characters/run.exe': (415, 'bad_type'),
            '': (400, 'bad_path'),
        }.items():
            with self.subTest(rel=rel):
                self.assertEqual(self.error(sf.st_read, root, rel), expected)

    def test_settings_json_is_only_the_persona_projection(self):
        root = sf.st_root(str(self.root))
        data, _ctype = sf.st_read(root, 'default-user/settings.json')
        doc = json.loads(data)
        self.assertEqual(set(doc), {'personas', 'persona_descriptions', 'default_persona', 'world_info', 'regex'})
        # 0.5.0: global regex scripts come along, known fields only.
        self.assertEqual([r['scriptName'] for r in doc['regex']], ['Curly quotes to straight', 'Hide OOC from the model'])
        self.assertEqual(doc['regex'][1]['placement'], [1, 2])
        self.assertIs(doc['regex'][1]['promptOnly'], True)
        self.assertNotIn(b'fixture-regex-extra-must-not-leave', data)
        self.assertNotIn(b'custom_css_extension_note', data)
        self.assertEqual(doc['personas']['user-default.png'], 'Wren')
        self.assertEqual(doc['default_persona'], 'user-default.png')
        self.assertEqual(doc['world_info']['globalSelect'], ['Global Lore'])
        self.assertNotIn(b'fixture-value-that-must-not-leave-the-file', data)
        self.assertNotIn(b'custom_css', data)

    def test_size_cap(self):
        root = sf.st_root(str(self.root))
        self.assertEqual(self.error(sf.st_read, root, 'default-user/characters/Mira Vale.json', 64), (413, 'too_large'))

    def test_symlinks_out_of_the_folder_are_refused(self):
        link = self.user / 'characters' / 'escape.json'
        dir_link = self.user / 'chats' / 'Escape'
        try:
            os.symlink(self.base / 'outside.json', link)
            os.symlink(self.base, dir_link, target_is_directory=True)
        except (OSError, NotImplementedError) as exc:
            self.skipTest(f'symlinks cannot be made here: {exc}')
        root = sf.st_root(str(self.root))
        self.assertEqual(self.error(sf.st_read, root, 'default-user/characters/escape.json'), (404, 'not_found'))
        self.assertEqual(self.error(sf.st_read, root, 'default-user/chats/Escape/outside.json'), (404, 'not_found'))
        names = [f['name'] for f in sf.st_scan(root)['users'][0]['kinds']['characters']['files']]
        self.assertNotIn('escape.json', names)  # the scan skips symlinks

    @unittest.skipUnless(os.name == 'nt', 'junctions are a Windows thing')
    def test_a_junction_out_of_the_folder_is_refused(self):
        import subprocess
        (self.base / 'elsewhere').mkdir()
        (self.base / 'elsewhere' / 'stolen.jsonl').write_text('{"mes": "outside"}\n', encoding='utf-8')
        junction = self.user / 'chats' / 'Junction'
        made = subprocess.run(['cmd', '/c', 'mklink', '/J', str(junction), str(self.base / 'elsewhere')],
                              capture_output=True, text=True)
        if made.returncode != 0:
            self.skipTest(f'mklink /J failed: {made.stderr.strip()}')
        root = sf.st_root(str(self.root))
        self.assertEqual(self.error(sf.st_read, root, 'default-user/chats/Junction/stolen.jsonl'), (404, 'not_found'))
        folders = [g['name'] for g in sf.st_scan(root)['users'][0]['kinds']['chats']['folders']]
        self.assertEqual(folders, ['Mira Vale'])

    @unittest.skipUnless(os.name == 'nt', 'junctions are a Windows thing')
    def test_a_kind_folder_that_is_a_junction_is_not_followed(self):
        import shutil
        import subprocess
        (self.base / 'outside').mkdir()
        (self.base / 'outside' / 'leak.json').write_text('{"entries": {}}', encoding='utf-8')
        worlds = self.user / 'worlds'
        if worlds.exists():
            shutil.rmtree(worlds)
        made = subprocess.run(['cmd', '/c', 'mklink', '/J', str(worlds), str(self.base / 'outside')],
                              capture_output=True, text=True)
        if made.returncode != 0:
            self.skipTest(f'mklink /J failed: {made.stderr.strip()}')
        root = sf.st_root(str(self.root))
        self.assertEqual(self.error(sf.st_read, root, 'default-user/worlds/leak.json'), (404, 'not_found'))
        self.assertEqual(sf.st_scan(root)['users'][0]['kinds']['worlds'], {'count': 0, 'files': []})

    def test_suggestions_in_the_usual_places(self):
        home = self.base / 'home'
        (home / 'Documents').mkdir(parents=True)
        make_st_folder(home / 'Documents')
        found = sf.st_suggest(home=home, beside=self.base)
        paths = sorted(os.path.normcase(f['path']) for f in found)
        self.assertEqual(paths, sorted({os.path.normcase(os.path.realpath(home / 'Documents' / 'SillyTavern')),
                                        os.path.normcase(os.path.realpath(self.root))}))
        self.assertTrue(all(f['users'] == ['default-user'] and f['characters'] == 3 for f in found))
        self.assertEqual(sf.st_suggest(home=self.base / 'empty', beside=self.base / 'empty'), [])


class StEndpointTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix='storyforge-st-http-')
        base = Path(self.tmp.name)
        self.root = make_st_folder(base)
        (base / 'app').mkdir()
        (base / 'app' / 'index.html').write_text('<!doctype html>', encoding='utf-8')
        self.logs = base / 'logs'
        self.server = sf.StoryForgeServer(port=0, app_dir=base / 'app', library_dir=base / 'lib', log_dir=self.logs)
        self.server.st_home = base
        self.server.st_beside = base / 'nothing-here'
        self.thread = threading.Thread(target=self.server.serve_forever, kwargs={'poll_interval': 0.05}, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(5)
        self.tmp.cleanup()

    def get(self, path: str, headers: dict | None = None):
        conn = http.client.HTTPConnection('127.0.0.1', self.server.port, timeout=15)
        try:
            conn.request('GET', path, headers={'Host': f'localhost:{self.server.port}', **(headers or {})})
            resp = conn.getresponse()
            return resp.status, resp.getheader('Content-Type') or '', resp.read()
        finally:
            conn.close()

    def url(self, route: str, rel: str | None = None) -> str:
        out = f'/api/st/{route}?path={quote(str(self.root))}'
        return out + (f'&rel={quote(rel)}' if rel is not None else '')

    def test_find_scan_and_file(self):
        status, _ctype, body = self.get('/api/st/find')
        self.assertEqual(status, 200)
        self.assertEqual(len(json.loads(body)['found']), 1)
        status, _ctype, body = self.get(self.url('scan'), {'Sec-Fetch-Site': 'same-origin'})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)['users'][0]['kinds']['characters']['count'], 3)
        status, ctype, body = self.get(self.url('file', 'default-user/characters/Juniper.png'))
        self.assertEqual((status, ctype), (200, 'image/png'))
        self.assertIn(b'chara', body)
        status, _ctype, body = self.get(self.url('file', 'default-user/settings.json'))
        self.assertEqual(status, 200)
        self.assertNotIn(b'api_key', body)

    def test_errors_are_json_and_never_carry_the_folder_path(self):
        empty = self.root.parent / 'empty-folder'
        empty.mkdir(exist_ok=True)
        cases = [(self.url('file', 'default-user/secrets.json'), 403), (self.url('file', '../../outside.json'), 400),
                 ('/api/st/scan?path=' + quote(str(empty)), 404), ('/api/st/scan?path=relative', 400),
                 (self.url('file', 'default-user/characters/run.exe'), 415)]
        for path, expected in cases:
            with self.subTest(path=path):
                status, ctype, body = self.get(path)
                self.assertEqual(status, expected)
                self.assertTrue(ctype.startswith('application/json'))
                self.assertIn('code', json.loads(body)['error'])
                self.assertNotIn(str(self.root.parent).encode('utf-8'), body)
        self.assertNotIn(b'fixture-secret', b''.join(self.get(self.url('file', 'default-user/secrets.json'))[2:]))

    def test_cross_site_is_refused_and_the_query_is_never_logged(self):
        for headers in ({'Sec-Fetch-Site': 'cross-site'}, {'Sec-Fetch-Site': 'same-site'}, {'Origin': 'http://evil.example'}):
            with self.subTest(headers=headers):
                self.assertEqual(self.get(self.url('scan'), headers)[0], 403)
        self.get(self.url('file', 'default-user/characters/Old Tom.json'))
        log = ''
        for _ in range(40):  # the request line is written just after the answer went out
            log = (self.logs / 'storyforge.log').read_text(encoding='utf-8')
            if 'GET /api/st/file 200' in log:
                break
            threading.Event().wait(0.05)
        self.assertIn('GET /api/st/file 200', log)
        self.assertNotIn('Old Tom', log)
        self.assertNotIn(str(self.root.name), log)


if __name__ == '__main__':
    unittest.main()
