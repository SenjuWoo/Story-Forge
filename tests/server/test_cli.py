"""Tests for the agent-facing CLI: doctor groups, capabilities, route, verify, --version, usage errors.

Run from the project root:
    python -I -m unittest discover -s tests/server -p "test_*.py"

verify is tested with an injected runner, so the suite never runs itself.
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

REPO = Path(__file__).resolve().parents[2]
SCRIPT = REPO / 'server' / 'storyforge.py'
sys.path.insert(0, str(SCRIPT.parent))
sys.dont_write_bytecode = True  # keep server/ free of __pycache__

import storyforge as sf  # noqa: E402

NODE = shutil.which('node')
TOOLS = {'node': 'node', 'browser': 'browser'}


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


# The CLI tests check the report's shape, not this PC's AssetForge: an installed one costs its full
# provider sweep (up to SOUND_REPORT_TIMEOUT) per doctor run. Sound reporting has its own tests.
NO_ASSETFORGE = {**os.environ, 'ASSETFORGE': 'storyforge-test-no-assetforge'}


def run_cli(*args: str, timeout: float = 60) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, '-I', str(SCRIPT), *args], capture_output=True, text=True,
                          timeout=timeout, cwd=str(REPO), env=NO_ASSETFORGE)


def node_json(module: str, expr: str) -> object:
    """Import an app module with Node from the repo root and return the JSON of `expr` (module as m)."""
    script = f"const m = await import('./{module}'); console.log(JSON.stringify({expr}));"
    run = subprocess.run([NODE, '--input-type=module', '-e', script], capture_output=True, text=True,
                         cwd=str(REPO), timeout=60)
    if run.returncode != 0:
        raise AssertionError(run.stderr)
    return json.loads(run.stdout)


def make_app(root: Path, version: str | None = None, top=('home',), project=('write',),
             view_files=('home', 'write', 'onboarding'), refs=('css/a.css', 'js/ui/main.js')) -> Path:
    """A small app folder shaped like the real one."""
    app = root / 'app'
    (app / 'js' / 'ui' / 'views').mkdir(parents=True)
    (app / 'css').mkdir()
    tags = ''.join(f'<link rel="stylesheet" href="{r}">' if r.endswith('.css') else f'<script type="module" src="{r}"></script>'
                   for r in refs)
    (app / 'index.html').write_text(f'<!doctype html><link rel="icon" href="data:image/svg+xml,x">{tags}', encoding='utf-8')
    for ref in refs:
        (app / ref).parent.mkdir(parents=True, exist_ok=True)
        (app / ref).write_text('/* x */\n', encoding='utf-8')
    (app / 'js' / 'version.js').write_text(f"export const VERSION = '{version or sf.server_version()}';\n", encoding='utf-8')
    quote = lambda names: ', '.join(f"'{n}'" for n in names)  # noqa: E731
    (app / 'js' / 'ui' / 'router.js').write_text(
        f'export const TOP_VIEWS = Object.freeze([{quote(top)}]);\n'
        f'export const PROJECT_VIEWS = Object.freeze([{quote(project)}]);\n'
        'export const VIEW_NAMES = Object.freeze([...TOP_VIEWS, ...PROJECT_VIEWS]);\n', encoding='utf-8')
    for name in view_files:
        (app / 'js' / 'ui' / 'views' / f'{name}.js').write_text('export default {};\n', encoding='utf-8')
    return app


class FakeHttp:
    """A loopback server answering every GET with a fixed status and body."""

    def __init__(self, status: int = 200, body: object = None) -> None:
        payload = json.dumps(body).encode('utf-8') if body is not None else b'not json'

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                self.send_response(status)
                self.send_header('Content-Length', str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, kwargs={'poll_interval': 0.05}, daemon=True)
        self.thread.start()

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(5)


# --------------------------------------------------------------------------- doctor

class DoctorGroupTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix='storyforge-doctor-')
        self.root = Path(self.tmp.name)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def report(self, app: Path, **kw):
        kw.setdefault('library_dir', self.root / 'lib')
        kw.setdefault('port', free_port())
        kw.setdefault('local_targets', [])
        kw.setdefault('tools', TOOLS)
        kw.setdefault('sound', sf.sound_report(False))  # no AssetForge or ComfyUI probe in unit tests
        kw.setdefault('environ', {})  # this PC's STORYFORGE_LIBRARY / ASSETFORGE / BACKROOM_FORGE stay out
        return sf.doctor_report(app_dir=app, **kw)

    def assert_well_formed(self, report) -> None:
        self.assertEqual(list(report['health']['groups']), list(sf.DOCTOR_GROUPS))
        self.assertEqual(report['health']['ok'], report['ok'])
        for name, group in report['health']['groups'].items():
            self.assertEqual(group['ok'], not group['problems'], name)
            for item in group['problems'] + group['warnings']:
                self.assertEqual(set(item), {'check', 'message', 'fix'})
                self.assertTrue(item['message'] and item['fix'] and item['check'], item)
        json.dumps(report)

    def failing(self, report) -> list[str]:
        return [g for g, group in report['health']['groups'].items() if not group['ok']]

    def test_healthy(self):
        report = self.report(make_app(self.root))
        self.assert_well_formed(report)
        self.assertTrue(report['ok'], report['problems'])
        self.assertEqual(report['warnings'], [])
        self.assertEqual(report['payload']['app_version'], sf.server_version())
        self.assertEqual(report['payload']['missing'], [])

    def test_payload_version_mismatch(self):
        report = self.report(make_app(self.root, version='9.9.9'))
        self.assert_well_formed(report)
        self.assertEqual(self.failing(report), ['payload'])
        checks = [p['check'] for p in report['health']['groups']['payload']['problems']]
        self.assertEqual(checks, ['version_match'])

    def test_payload_missing_files(self):
        app = make_app(self.root, project=('write', 'manga'))
        (app / 'js' / 'ui' / 'main.js').unlink()
        report = self.report(app)
        self.assert_well_formed(report)
        self.assertEqual(self.failing(report), ['payload'])
        self.assertIn('js/ui/main.js', report['payload']['missing'])
        self.assertIn('js/ui/views/manga.js', report['payload']['missing'])

    def test_payload_follows_the_module_graph(self):
        app = make_app(self.root)
        ui = app / 'js' / 'ui'
        (ui / 'main.js').write_text("import { a } from './lib.js';\nconst lazy = () => import('./lazy.js');\n",
                                    encoding='utf-8')
        (ui / 'lib.js').write_text("export { b } from '../core/gone.js';\nimport '../../css/a.css';\n"
                                   "import { c } from './main.js';\n", encoding='utf-8')
        report = self.report(app)
        self.assertEqual(self.failing(report), ['payload'])
        self.assertEqual(sorted(report['payload']['missing']), ['js/core/gone.js', 'js/ui/lazy.js'])
        (ui / 'lazy.js').write_text('export default 1;\n', encoding='utf-8')
        (app / 'js' / 'core').mkdir()
        (app / 'js' / 'core' / 'gone.js').write_text('export const b = 1;\n', encoding='utf-8')
        self.assertTrue(self.report(app)['ok'])

    def test_payload_without_index_or_version(self):
        app = make_app(self.root)
        (app / 'index.html').unlink()
        (app / 'js' / 'version.js').unlink()
        report = self.report(app)
        checks = {p['check'] for p in report['health']['groups']['payload']['problems']}
        self.assertEqual(checks, {'index_html', 'version_js'})
        self.assertTrue(any('index.html' in p for p in report['problems']))

    def test_toolchain_warnings_do_not_fail(self):
        report = self.report(make_app(self.root), tools={'node': None, 'browser': None})
        self.assert_well_formed(report)
        self.assertTrue(report['ok'])
        warnings = report['health']['groups']['toolchain']['warnings']
        self.assertEqual([w['check'] for w in warnings], ['node', 'browser'])
        self.assertEqual(len(report['warnings']), 2)

    def test_configured_paths_that_are_gone_are_warnings(self):
        gone = self.root / 'gone'
        tool = self.root / 'tool.py'
        tool.write_text('print(1)\n', encoding='utf-8')
        environ = {'STORYFORGE_LIBRARY': str(gone / 'library'), 'ASSETFORGE': str(gone / 'assetforge.exe'),
                   'BACKROOM_FORGE': str(gone / 'Backroom-Forge')}
        report = self.report(make_app(self.root), environ=environ)
        self.assert_well_formed(report)
        self.assertTrue(report['ok'], report['problems'])  # optional paths: warnings, never a red forge
        groups = report['health']['groups']
        self.assertEqual([w['check'] for w in groups['library']['warnings']], ['configured'])
        self.assertIn('STORYFORGE_LIBRARY', groups['library']['warnings'][0]['message'])
        named = ' '.join(w['message'] for w in groups['toolchain']['warnings'])
        self.assertIn('ASSETFORGE', named)
        self.assertIn('BACKROOM_FORGE', named)
        # Paths that exist say nothing.
        live = self.report(make_app(self.root / 'b'), environ={'STORYFORGE_LIBRARY': str(self.root),
                                                                'ASSETFORGE': str(tool), 'BACKROOM_FORGE': str(tool)})
        self.assertEqual(live['warnings'], [])

    def test_library_not_writable(self):
        blocker = self.root / 'file'
        blocker.write_text('x', encoding='utf-8')
        report = self.report(make_app(self.root), library_dir=blocker / 'lib')
        self.assert_well_formed(report)
        self.assertEqual(self.failing(report), ['library'])

    def test_port_taken_by_another_program(self):
        other = FakeHttp(404)
        try:
            report = self.report(make_app(self.root), port=other.port)
        finally:
            other.close()
        self.assert_well_formed(report)
        self.assertEqual(self.failing(report), ['port'])
        self.assertIn('--port', report['health']['groups']['port']['problems'][0]['fix'])

    def test_cli_exit_codes_and_clean_stderr(self):
        app = make_app(self.root)
        good = run_cli('doctor', '--json', '--app', str(app), '--library', str(self.root / 'lib'),
                       '--port', str(free_port()))
        self.assertEqual(good.returncode, 0, good.stdout)
        self.assertEqual(good.stderr, '')
        self.assertTrue(json.loads(good.stdout)['health']['ok'])
        (app / 'js' / 'version.js').write_text("export const VERSION = '0.0.0-other';\n", encoding='utf-8')
        bad = run_cli('doctor', '--json', '--app', str(app), '--library', str(self.root / 'lib'),
                      '--port', str(free_port()))
        self.assertEqual(bad.returncode, 1)
        self.assertFalse(json.loads(bad.stdout)['health']['groups']['payload']['ok'])
        human = run_cli('doctor', '--app', str(app), '--port', str(free_port()))
        self.assertIn('fix:', human.stdout)

    def test_comfyui_probes_identify_the_program(self):
        rows = {row[0]: sf.local_target(row) for row in sf.LOCAL_SERVERS}
        self.assertEqual(rows['ComfyUI'][1], 8188)
        self.assertEqual(rows['ComfyUI (SwarmUI backend)'][1], 7821)
        self.assertEqual(rows['ComfyUI'][3], ('/api/system_stats', 'system'))
        comfy = FakeHttp(200, {'system': {'os': 'nt'}, 'devices': []})
        impostor = FakeHttp(200, {'status': 'ok'})
        try:
            self.assertTrue(sf.probe_local(('ComfyUI', comfy.port, '/', ('/api/system_stats', 'system'))))
            self.assertFalse(sf.probe_local(('ComfyUI', impostor.port, '/', ('/api/system_stats', 'system'))))
            self.assertTrue(sf.probe_local(('Any', impostor.port, '/')))  # no identify step: any answer is up
            self.assertFalse(sf.probe_local(('ComfyUI', free_port(), '/', ('/api/system_stats', 'system'))))
        finally:
            comfy.close()
            impostor.close()


# --------------------------------------------------------------------------- capabilities

class CapabilitiesTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.report = sf.capabilities_report(probe=False)

    def test_commands_come_from_the_parser(self):
        parser = sf.build_parser()
        choices = next(a for a in parser._actions if a.__class__.__name__ == '_SubParsersAction').choices
        self.assertEqual([c['name'] for c in self.report['commands']], list(choices))
        self.assertTrue({'serve', 'doctor', 'capabilities', 'route', 'verify', 'version'} <= set(choices))
        for cmd in self.report['commands']:
            self.assertTrue(cmd['example'].startswith('python server/storyforge.py ' + cmd['name']), cmd)
            flags = {f for arg in cmd['arguments'] for f in arg['flags']}
            if cmd['name'] != 'serve':
                self.assertIn('--json', flags, cmd['name'])
        self.assertIn('--version', [f for opt in self.report['global_options'] for f in opt['flags']])
        self.assertEqual(self.report['version'], sf.server_version())

    def test_views_follow_router_and_view_files(self):
        views = self.report['views']
        files = {p.stem for p in (REPO / 'app' / 'js' / 'ui' / 'views').glob('*.js')}
        self.assertEqual(views['all'], views['top'] + views['project'])
        self.assertTrue(set(views['all']) <= files, set(views['all']) - files)
        self.assertEqual(set(views['all']) | set(views['helpers']), files)
        self.assertFalse(set(views['all']) & set(views['helpers']))
        for name in views['top']:
            self.assertEqual(views['hashes'][name], f'#/{name}')
        for name in views['project']:
            self.assertEqual(views['hashes'][name], f'#/p/<project-id>/{name}')

    @unittest.skipUnless(NODE, 'Node.js not found: the cross-check imports the real modules')
    def test_parsed_lists_equal_the_modules(self):
        router = node_json('app/js/ui/router.js', '{top: m.TOP_VIEWS, project: m.PROJECT_VIEWS}')
        self.assertEqual(router, {'top': self.report['views']['top'], 'project': self.report['views']['project']})
        text = node_json('app/js/core/llm-providers.js', 'm.PROVIDER_TEMPLATES.map((p) => [p.id, p.kind, p.baseUrl])')
        self.assertEqual(text, [[r['id'], r['kind'], r['base_url']] for r in self.report['text_routes']])
        images = node_json('app/js/core/images-providers.js', 'm.IMAGE_PROVIDERS.map((p) => '
                           "[p.id, p.needsKey, p.local, (m.IMAGE_PROVIDER_DEFAULTS[p.id] || {}).baseUrl || ''])")
        self.assertEqual(images, [[r['id'], r['needs_key'], r['local'], r['base_url']]
                                  for r in self.report['image_routes']])
        first = node_json('app/js/core/settings.js', 'm.FIRST_RUN_PROVIDERS')
        self.assertEqual(first, [r['id'] for r in self.report['text_routes'] if r['first_run']])

    def test_formats_are_backed_by_code(self):
        formats = self.report['formats']
        self.assertIn('epub', [f['id'] for f in formats['export']])
        self.assertIn('card-png', [f['id'] for f in formats['import']])
        for item in formats['import'] + formats['export']:
            rel, func = item['source'].split('#')
            self.assertRegex((REPO / rel).read_text(encoding='utf-8'), rf'export (async )?function {func}\b')

    def test_new_and_broken_provider_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            core = Path(tmp) / 'app' / 'js' / 'core'
            core.mkdir(parents=True)
            (core / 'images-local.js').write_text("export const SWARM_URL = 'http://127.0.0.1:7801';\n",
                                                  encoding='utf-8')
            source = (
                "import { x } from './util.js';\n"
                "import { swarm, SWARM_URL } from './images-local.js';\n"
                "const COMFY = 'http://127.0.0.1:8188';\n"
                "// a comment with { braces } and [brackets]\n"
                "export const IMAGE_PROVIDERS = Object.freeze([\n"
                "  { id: 'pollinations', name: 'Pollinations', free: true, needsKey: false, local: false, caps: caps(true, false) },\n"
                "  { id: 'swarmui', name: 'SwarmUI', free: true, needsKey: false, local: true, note: 'Your \\'own\\' server.' },\n"
                "  /* { id: 'commented-out' } */\n"
                "  { id: 'comfyui', name: \"ComfyUI\", free: true, needsKey: false, local: true, note: 'a } in a string' },\n"
                "  { id: 'none', name: 'No images', free: true, needsKey: false, local: false }\n"
                "]);\n"
                "export const IMAGE_PROVIDER_DEFAULTS = Object.freeze({\n"
                "  swarmui: { baseUrl: SWARM_URL, useProxy: true },\n"
                "  comfyui: { baseUrl: COMFY, workflow: '' },\n"
                "  openrouter: { providerId: 'openrouter' }\n"
                "});\n")
            (core / 'images-providers.js').write_text(source, encoding='utf-8')
            routes, warnings = sf.parse_image_routes(Path(tmp) / 'app')
            self.assertEqual(warnings, [])
            self.assertEqual([r['id'] for r in routes], ['pollinations', 'swarmui', 'comfyui', 'none'])
            by_id = {r['id']: r for r in routes}
            self.assertEqual((by_id['comfyui']['base_url'], by_id['comfyui']['local'], by_id['comfyui']['name']),
                             ('http://127.0.0.1:8188', True, 'ComfyUI'))
            self.assertEqual(by_id['swarmui']['base_url'], 'http://127.0.0.1:7801')
            routed = sf.route_request('use my local ComfyUI', app=Path(tmp) / 'app')
            self.assertFalse(any('no ComfyUI' in n for n in routed['route'].get('notes', [])))
            self.assertIn('comfyui', routed['route']['image_routes'])
            without = source.replace("  { id: 'comfyui',", "  // { id: 'comfyui',")
            (core / 'images-providers.js').write_text(without, encoding='utf-8')
            routed = sf.route_request('use my local ComfyUI', app=Path(tmp) / 'app')
            self.assertTrue(any('no ComfyUI image provider' in n for n in routed['route']['notes']))
            (core / 'images-providers.js').write_text(source[:source.index("{ id: 'swarmui'")], encoding='utf-8')
            routes, warnings = sf.parse_image_routes(Path(tmp) / 'app')
            self.assertEqual(routes, [])
            self.assertTrue(warnings)
            report = sf.capabilities_report(Path(tmp) / 'app', probe=False)  # nothing else is there either
            self.assertEqual(report['views']['all'], [])
            self.assertGreaterEqual(len(report['warnings']), 3)

    def test_cli_json(self):
        result = run_cli('capabilities', '--json', '--no-probe')
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stderr, '')
        data = json.loads(result.stdout)
        self.assertFalse(data['full'])
        self.assertEqual(data['more'], 'python server/storyforge.py capabilities --full --json')
        self.assertEqual({s['up'] for s in data['local_servers']}, {None})
        self.assertIn('ComfyUI', [s['name'] for s in data['local_servers']])
        self.assertEqual({s['kind'] for s in data['local_servers']}, {'text', 'image', 'voice'})
        paths = [e['path'] for e in data['endpoints']]
        for route in ('/api/detect', '/api/st/find', '/api/st/scan', '/api/st/file'):
            self.assertTrue(any(p.startswith(route) for p in paths), route)
        self.assertIn('st-folder', data['formats']['import'])
        # The summary names everything the full report has, by id.
        full = json.loads(run_cli('capabilities', '--json', '--full', '--no-probe').stdout)
        self.assertNotIn('full', full)
        self.assertEqual([c['name'] for c in data['commands']], [c['name'] for c in full['commands']])
        self.assertIn('--full', next(c for c in data['commands'] if c['name'] == 'capabilities')['options'])
        self.assertIn('<request>', next(c for c in data['commands'] if c['name'] == 'route')['options'])
        self.assertEqual([r['id'] for r in data['text_routes']], [r['id'] for r in full['text_routes']])
        self.assertEqual([r['id'] for r in data['image_routes']], [r['id'] for r in full['image_routes']])
        self.assertEqual(data['formats'], {k: [f['id'] for f in v] for k, v in full['formats'].items()})
        self.assertEqual([s['name'] for s in data['local_servers']], [s['name'] for s in full['local_servers']])
        self.assertIn('source_note', full['local_servers'][0])
        human = run_cli('capabilities', '--no-probe')
        self.assertIn('/api/detect', human.stdout)
        self.assertIn('Kokoro-FastAPI', human.stdout)
        self.assertIn('unverified', human.stdout)


# --------------------------------------------------------------------------- route

class RouteTests(unittest.TestCase):
    def test_table_is_consistent(self):
        views = sf.parse_views(REPO / 'app')
        ids = [row['id'] for row in sf.ROUTES]
        self.assertEqual(len(ids), len(set(ids)))
        for row in sf.ROUTES:
            self.assertTrue(row['keywords'] and row['summary'] and row['first_step'], row['id'])
            self.assertTrue(row['view'] is None or row['view'] in views['all'], row['id'])
            self.assertTrue((REPO / row['doc']).is_file(), f"{row['id']}: {row['doc']}")

    def test_requests(self):
        cases = {
            'make a manga page': 'manga',
            'import a SillyTavern card': 'import-card',
            'use my local ComfyUI': 'image-backend',
            'export EPUB': 'export-story',
            'start a new story from a picture': 'new-story',
            'connect LM Studio': 'text-model',
            'roleplay with the cast': 'play',
            'run the tests': 'verify',
            'update to the new version': 'update',
            'import a lorebook': 'world-info',
            'export the manga as CBZ': 'export-manga',
            'where are my keys stored': 'privacy',
            'import my sillytavern': 'import-sillytavern',
            'bring my SillyTavern characters and chats over': 'import-sillytavern',
            'import a sillytavern preset': 'presets',
            'set up pictures': 'setup',
            'is it working': 'setup',
            'first run setup': 'setup',
            'play an rpg with dice and a party': 'rpg',
            'co-op dungeon crawl with a game master': 'rpg',
        }
        for request, expected in cases.items():
            with self.subTest(request=request):
                report = sf.route_request(request)
                self.assertTrue(report['matched'])
                self.assertEqual(report['route']['id'], expected)

    def test_project_view_hash(self):
        route = sf.route_request('make a manga page')['route']
        self.assertEqual(route['hash'], '#/p/<project-id>/manga')
        self.assertEqual(route['url'], 'http://localhost:7707/#/p/<project-id>/manga')
        self.assertTrue(route['needs_project'])
        self.assertTrue(route['doc_present'])
        top = sf.route_request('connect LM Studio')['route']
        self.assertEqual(top['hash'], '#/settings?tab=models')
        self.assertFalse(top['needs_project'])

    def test_unknown_request_lists_what_is_known(self):
        result = run_cli('route', 'bake a sourdough loaf', '--json')
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stderr, '')
        data = json.loads(result.stdout)
        self.assertFalse(data['matched'])
        self.assertEqual([k['id'] for k in data['known']], [row['id'] for row in sf.ROUTES])

    def test_empty_request_is_a_usage_error(self):
        result = run_cli('route', '--json')
        self.assertEqual(result.returncode, 2)
        error = json.loads(result.stdout)['error']
        self.assertIn('request', error['message'])
        self.assertIn('route "', error['example'])


# --------------------------------------------------------------------------- verify

class FakeRunner:
    def __init__(self, results: dict[str, tuple[int, str]]) -> None:
        self.results = results
        self.calls: list[list[str]] = []

    def __call__(self, argv, cwd, timeout):
        self.calls.append(argv)
        joined = ' '.join(argv)
        key = 'smoke' if 'smoke.py' in joined else ('server' if 'unittest' in joined else 'engine')
        return self.results[key]


PASSING = {
    'engine': (0, 'ℹ tests 427\nℹ pass 427\nℹ fail 0\n'),
    'server': (0, '....\n----\nRan 61 tests in 9.1s\n\nOK\n'),
    'smoke': (0, 'self-test (dump): OK - 76 passed, 0 failed\n'),
}
SERVER_FILES = sorted(p.name for p in (REPO / 'tests' / 'server').glob('test_*.py'))


class VerifyTests(unittest.TestCase):
    def verify(self, results=PASSING, quick=False, node='node', browser='edge', root=REPO):
        runner = FakeRunner(dict(results))
        report = sf.run_verify(root=root, quick=quick, runner=runner, which=lambda name: node,
                               browser_finder=lambda: browser)
        json.dumps(report)
        return report, runner

    def test_all_pass(self):
        report, runner = self.verify()
        self.assertEqual(report['verdict'], 'pass')
        self.assertTrue(report['ok'] and report['release_ready'])
        self.assertEqual([c['check'] for c in report['checks']], ['engine', 'server', 'smoke'])
        self.assertEqual(report['checks'][0]['summary'], 'tests 427, pass 427, fail 0')
        n = len(SERVER_FILES)
        self.assertEqual(report['checks'][1]['summary'], f'Ran {61 * n} tests in {n} files, OK')
        self.assertEqual(len(runner.calls), 2 + n)
        self.assertEqual(list(report)[-1], 'failures')
        self.assertEqual(report['failures'], [])

    def test_server_suite_runs_one_process_per_file(self):
        self.assertGreater(len(SERVER_FILES), 1)
        _, runner = self.verify()
        server_calls = [argv for argv in runner.calls if 'unittest' in argv]
        self.assertEqual(sorted(argv[-1] for argv in server_calls), SERVER_FILES)
        for argv in server_calls:
            self.assertEqual(argv[1:-1], ['-I', '-m', 'unittest', 'discover', '-s', 'tests/server', '-p'])

    def test_smoke_runs_alone_after_the_parallel_suites(self):
        events = []
        lock = threading.Lock()

        class Runner(FakeRunner):
            def __call__(self, argv, cwd, timeout):
                key = 'smoke' if 'smoke.py' in ' '.join(argv) else 'other'
                with lock:
                    events.append(('start', key))
                result = super().__call__(argv, cwd, timeout)
                with lock:
                    events.append(('end', key))
                return result

        report = sf.run_verify(root=REPO, runner=Runner(dict(PASSING)), which=lambda name: 'node',
                               browser_finder=lambda: 'edge')
        self.assertEqual(report['verdict'], 'pass')
        smoke_start = events.index(('start', 'smoke'))
        last_other_end = max(i for i, event in enumerate(events) if event == ('end', 'other'))
        self.assertGreater(smoke_start, last_other_end)
        self.assertEqual([c['check'] for c in report['checks']], ['engine', 'server', 'smoke'])

    def test_shards_sum_their_counts_and_the_first_failing_file_is_the_cause(self):
        results = [('test_a.py', 0, 'Ran 10 tests in 1.0s\n\nOK (skipped=1)\n'),
                   ('test_b.py', 1, 'FAIL: test_x (test_b.T.test_x)\n----\nRan 5 tests in 0.5s\n\nFAILED (failures=1)\n'),
                   ('test_c.py', 0, 'Ran 7 tests in 2.0s\n\nOK\n'),
                   ('test_d.py', 1, 'ERROR: test_y (test_d.T.test_y)\nRan 2 tests in 0.1s\n\nFAILED (errors=1)\n')]
        code, summary, cause = sf.summarize_shards('server', results)
        self.assertEqual(code, 1)
        self.assertEqual(summary, 'Ran 24 tests in 4 files, FAILED (test_b.py, test_d.py) (skipped=1)')
        self.assertTrue(cause.startswith('test_b.py: FAIL: test_x'), cause)
        self.assertIn('FAILED (failures=1)', cause)
        code, summary, cause = sf.summarize_shards('server', [r for r in results if r[1] == 0])
        self.assertEqual((code, summary, cause), (0, 'Ran 17 tests in 2 files, OK (skipped=1)', ''))
        timeout = sf.summarize_shards('server', [results[0], ('test_e.py', 124, 'partial\ntimed out after 900 s')])
        self.assertEqual(timeout[0], 124)
        self.assertEqual(timeout[2], 'test_e.py: timed out after 900 s')
        # One shard: the plain single-run summary.
        self.assertEqual(sf.summarize_shards('server', [results[2]]), (0, 'Ran 7 tests in 2.0s, OK', ''))

    def test_one_failing_shard_fails_the_server_row(self):
        failing = SERVER_FILES[-1]

        class Runner(FakeRunner):
            def __call__(self, argv, cwd, timeout):
                if 'unittest' in argv and argv[-1] == failing:
                    self.calls.append(argv)
                    return 1, 'FAIL: test_z (x.T.test_z)\nRan 3 tests in 0.1s\n\nFAILED (failures=1)\n'
                return super().__call__(argv, cwd, timeout)

        runner = Runner(dict(PASSING))
        report = sf.run_verify(root=REPO, runner=runner, which=lambda name: 'node', browser_finder=lambda: 'edge')
        self.assertEqual(report['verdict'], 'fail')
        self.assertEqual([c['check'] for c in report['checks']], ['engine', 'server', 'smoke'])
        self.assertEqual(report['failures'], [{'check': 'server',
                                               'cause': f'{failing}: FAIL: test_z (x.T.test_z) - FAILED (failures=1)'}])

    def test_quick_skips_smoke_and_says_so(self):
        report, runner = self.verify(quick=True)
        self.assertEqual(report['verdict'], 'pass')
        self.assertTrue(report['ok'])
        self.assertFalse(report['release_ready'])
        smoke = report['checks'][2]
        self.assertEqual((smoke['status'], smoke['requested']), ('skip', True))
        self.assertIn('--quick', smoke['reason'])
        self.assertEqual(len(runner.calls), 1 + len(SERVER_FILES))

    def test_missing_node_and_browser_are_skips_not_passes(self):
        report, runner = self.verify(node=None, browser=None)
        self.assertEqual(report['verdict'], 'incomplete')
        self.assertFalse(report['ok'])
        statuses = {c['check']: c['status'] for c in report['checks']}
        self.assertEqual(statuses, {'engine': 'skip', 'server': 'pass', 'smoke': 'skip'})
        self.assertIn('Node.js', report['checks'][0]['reason'])
        self.assertIn('Edge or Chrome', report['checks'][2]['reason'])
        self.assertEqual(len(runner.calls), len(SERVER_FILES))

    def test_no_tests_folder(self):
        with tempfile.TemporaryDirectory() as tmp:
            report, runner = self.verify(root=Path(tmp))
        self.assertEqual(report['verdict'], 'incomplete')
        self.assertEqual({c['status'] for c in report['checks']}, {'skip'})
        self.assertTrue(all('Git checkout' in c['reason'] for c in report['checks']))
        self.assertEqual(runner.calls, [])

    def test_failures_name_the_cause(self):
        results = dict(PASSING)
        results['server'] = (1, 'F..\n=====\nFAIL: test_ping (test_server.ApiTests.test_ping)\n----\n'
                                'Traceback...\nRan 3 tests in 0.1s\n\nFAILED (failures=1)\n')
        results['engine'] = (1, 'TAP version 13\nok 1 - a\nnot ok 2 - exporters keep keys out\n'
                                '# tests 2\n# pass 1\n# fail 1\n')
        report, _ = self.verify(results)
        self.assertEqual(report['verdict'], 'fail')
        causes = {f['check']: f['cause'] for f in report['failures']}
        self.assertEqual(causes['engine'], 'not ok 2 - exporters keep keys out')
        self.assertIn('FAIL: test_ping', causes['server'])
        self.assertIn('FAILED (failures=1)', causes['server'])
        self.assertNotIn('smoke', causes)

    def test_timeout_is_a_failure(self):
        results = dict(PASSING)
        results['smoke'] = (124, 'partial\ntimed out after 600 s')
        report, _ = self.verify(results)
        self.assertEqual(report['failures'], [{'check': 'smoke', 'cause': 'timed out after 600 s'}])

    def test_cli_json_shape_and_exit_codes(self):
        fake = FakeRunner(dict(PASSING))
        for verdict_results, expected in ((PASSING, 0), ({**PASSING, 'server': (1, 'FAILED (errors=1)')}, 1)):
            fake.results = dict(verdict_results)
            out = io.StringIO()
            with mock.patch.object(sf, 'run_subprocess', fake), mock.patch('shutil.which', lambda name: 'node'), \
                    contextlib.redirect_stdout(out):
                code = sf.main(['verify', '--quick', '--json'])
            data = json.loads(out.getvalue())
            self.assertEqual(code, expected)
            self.assertEqual(list(data)[0], 'ok')
            self.assertEqual(list(data)[-1], 'failures')
            self.assertTrue(data['quick'])
        out = io.StringIO()
        fake.results = dict(PASSING)
        with mock.patch.object(sf, 'run_subprocess', fake), mock.patch('shutil.which', lambda name: None), \
                contextlib.redirect_stdout(out):
            self.assertEqual(sf.main(['verify', '--quick', '--json']), 3)  # Node missing: incomplete
        out = io.StringIO()
        fake.results = dict(PASSING)
        with mock.patch.object(sf, 'run_subprocess', fake), mock.patch('shutil.which', lambda name: 'node'), \
                contextlib.redirect_stdout(out):
            self.assertEqual(sf.main(['verify', '--quick']), 0)
        self.assertIn('Verdict: PASS (quick run: not a release verdict)', out.getvalue())


# --------------------------------------------------------------------------- version, usage, cold start, companion

class CliContractTests(unittest.TestCase):
    def test_version_anywhere(self):
        self.assertEqual(run_cli('--version').stdout.strip(), sf.server_version())
        data = json.loads(run_cli('serve', '--version', '--json').stdout)  # StoryForge.cmd --version
        self.assertEqual(data, {'app': 'storyforge', 'version': sf.server_version()})
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(sf.main(['doctor', '--version']), 0)
        self.assertEqual(out.getvalue().strip(), sf.server_version())

    def test_usage_errors_show_an_example(self):
        human = run_cli('bogus')
        self.assertEqual(human.returncode, 2)
        self.assertIn('invalid choice', human.stderr)
        self.assertIn('example: python server/storyforge.py', human.stderr)
        machine = run_cli('verify', '--bogus', '--json')
        self.assertEqual(machine.returncode, 2)
        self.assertEqual(machine.stderr, '')
        error = json.loads(machine.stdout)['error']
        self.assertEqual(error['example'], sf.EXAMPLES['verify'])
        self.assertIn('--bogus', error['message'])
        # serve used to end in an OverflowError traceback here, and doctor called the port free
        port = run_cli('doctor', '--port', '99999', '--json')
        self.assertEqual(port.returncode, 2)
        self.assertIn('0 to 65535', json.loads(port.stdout)['error']['message'])
        missing = run_cli('--json')  # no command at all
        self.assertEqual(missing.returncode, 2)
        self.assertEqual(missing.stderr, '')
        self.assertIn('command', json.loads(missing.stdout)['error']['message'])

    def test_usage_error_envelope_names_the_fix_and_the_next_command(self):
        for argv, command in ((('verify', '--bogus', '--json'), 'verify'), (('route', '--json'), 'route'),
                              (('bogus', '--json'), None), (('--json',), None)):
            with self.subTest(argv=argv):
                result = run_cli(*argv)
                self.assertEqual((result.returncode, result.stderr), (2, ''))
                data = json.loads(result.stdout)
                self.assertEqual(list(data), ['ok', 'error', 'fix', 'next'])
                self.assertFalse(data['ok'])
                self.assertTrue(data['error']['message'] and data['fix'])
                self.assertTrue(data['next'].startswith('python server/storyforge.py '), data['next'])
                self.assertNotIn('--help', data['next'])  # a command to run, not the whole listing
                sub = data['next'].split()[2]
                self.assertIn(sub, sf.EXAMPLES)
                if command:
                    self.assertEqual(sub, command)
                    self.assertIn(f'{command} --help', data['fix'])

    def test_listings_stay_under_the_byte_ceiling(self):
        listings = {
            'capabilities --json': run_cli('capabilities', '--json', '--no-probe'),
            'capabilities': run_cli('capabilities', '--no-probe'),
            'doctor --json': run_cli('doctor', '--json', '--port', str(free_port())),
            'doctor': run_cli('doctor', '--port', str(free_port())),
            'route (unknown) --json': run_cli('route', 'bake a sourdough loaf', '--json'),
            '--help': run_cli('--help'),
        }
        for name, result in listings.items():
            with self.subTest(listing=name):
                self.assertIn(result.returncode, (0, 1), result.stderr)
                self.assertLess(len(result.stdout.encode('utf-8')), sf.LISTING_CEILING, name)
        full = run_cli('capabilities', '--json', '--full', '--no-probe')
        self.assertGreater(len(full.stdout.encode('utf-8')), len(listings['capabilities --json'].stdout.encode('utf-8')))

    @unittest.skipUnless(os.name == 'nt', 'StoryForge.cmd is the Windows launcher')
    def test_launcher_answers_help_version_and_json_without_serving(self):
        launcher = str(REPO / 'StoryForge.cmd')

        def run(*args: str) -> subprocess.CompletedProcess:
            # stdin from nothing: a `pause` would return at once, so its prompt in the output proves one ran
            return subprocess.run([launcher, *args], capture_output=True, text=True, timeout=60, cwd=str(REPO),
                                  env=NO_ASSETFORGE, stdin=subprocess.DEVNULL)

        for flag in ('--help', '-h', '/?'):
            with self.subTest(flag=flag):
                result = run(flag)
                self.assertEqual(result.returncode, 0, result.stderr)
                for command in ('serve', 'doctor', 'capabilities', 'route', 'verify', 'version'):
                    self.assertIn(command, result.stdout)
                self.assertNotIn('Press any key', result.stdout)
                self.assertNotIn('running at', result.stdout)
        version = run('--version')
        self.assertEqual((version.returncode, version.stdout.strip()), (0, sf.server_version()))
        bare = run('--json')
        self.assertEqual((bare.returncode, bare.stderr), (2, ''))
        self.assertNotIn('Press any key', bare.stdout)
        self.assertEqual(json.loads(bare.stdout)['next'], sf.EXAMPLES['storyforge'])
        doctor = run('version', '--json')
        self.assertEqual(json.loads(doctor.stdout)['version'], sf.server_version())

    def test_import_stays_light(self):
        probe = ('import sys; sys.path.insert(0, sys.argv[1]); import storyforge; '
                 "print(sorted(m for m in ('argparse', 'webbrowser', 'concurrent.futures', 'subprocess', "
                 "'logging', 'tempfile', 'zipfile') if m in sys.modules))")
        result = subprocess.run([sys.executable, '-I', '-B', '-c', probe, str(SCRIPT.parent)], capture_output=True,
                                text=True, timeout=60)
        self.assertEqual(result.stdout.strip(), '[]', result.stderr)

    def test_agent_contract_has_one_home_and_holds(self):
        """AGENTS.md is the contract; CLAUDE.md only points at it; every command, flag and file it
        names exists, and the records follow the fleet rules (STATE current, PLAN live rows only)."""
        self.assertEqual((REPO / 'CLAUDE.md').read_text(encoding='utf-8'), '@AGENTS.md\n')
        agents = (REPO / 'AGENTS.md').read_text(encoding='utf-8')
        self.assertLess(len(agents.encode('utf-8')), 6144)
        commands = {c['name']: c for c in sf.describe_parser(sf.build_parser())[1]}
        table = [m for m in re.findall(r'^\| `([a-z]+)', agents, re.M)]
        self.assertEqual(sorted(set(table) - {'version'}), sorted(set(commands) - {'version'}))
        self.assertIn('version', commands)
        flags = {f for c in commands.values() for a in c['arguments'] for f in a['flags']}
        # Flags in the spans that are Story Forge commands (not node, unittest, smoke or the tools).
        spans = [s for s in re.findall(r'`([^`\n]+)`', agents)
                 if not re.match(r'(node|python -I|python tests/|python tools/)', s)]
        for flag in {f for s in spans for f in re.findall(r'(?<![\w-])(--[a-z][a-z-]+)', s)} - {'--version', '--help'}:
            self.assertIn(flag, flags, f'AGENTS.md names {flag}, which no command takes')
        for rel in set(re.findall(r'`((?:[A-Za-z_.-]+/)*[A-Za-z_.-]+\.(?:md|py|js|cmd|yml))`', agents)):
            if '<' not in rel and '*' not in rel:
                self.assertTrue(any((REPO / base / rel).exists() for base in ('.', 'tools', '.github/workflows')),
                                f'AGENTS.md names {rel}, which does not exist')
        for tool in ('tools/bump.py', 'tools/build_release.py'):
            self.assertIn(tool, agents)
        self.assertIn('storyforge doctor', agents)  # the release ends with the on-PC check
        plan = (REPO / 'PLAN.md').read_text(encoding='utf-8')
        rows = re.findall(r'^\| (T\d+) \|.*?\| (\w+) \|', plan, re.M)
        self.assertTrue(rows)
        self.assertEqual([r for r in rows if r[1] in ('complete', 'done')], [], 'finished rows leave PLAN.md')
        state = (REPO / 'STATE.md').read_text(encoding='utf-8')
        self.assertIn(sf.server_version(), state.split('\n', 3)[2])

    def test_companion_manifest(self):
        data = json.loads((REPO / 'uabs-companion.json').read_text(encoding='utf-8'))
        self.assertEqual((data['schema'], data['id']), (1, 'story-forge'))
        entry = data['entry']
        for marker in entry['markers']:
            self.assertTrue((REPO / marker).is_file(), marker)
        for launcher in entry['launchers']:
            self.assertTrue((REPO / launcher).is_file(), launcher)
        parser = sf.build_parser()
        argvs = [entry['doctor']['entrypoint'], entry['verify']['entrypoint'], entry['capabilities']['list'],
                 entry['capabilities']['route']]
        for argv in argvs:
            self.assertEqual(argv[:2], ['python', 'server/storyforge.py'])
            args = parser.parse_args([a if a != '<request>' else 'export EPUB' for a in argv[2:]])
            self.assertTrue(getattr(args, 'json', False), argv)


if __name__ == '__main__':
    unittest.main()
