"""The sound-effect launcher (/api/sound, /api/sound/sfx, /api/sound/cancel) against a fake AssetForge:
argument lists only (the prompt goes in a file), the process recorded by PID and stopped with its
children, timeouts, cancel, and a missing tool reported as optional.

Run from the project root:
    python -I -m unittest discover -s tests/server -p "test_*.py"
"""

from __future__ import annotations

import http.client
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

REPO = Path(__file__).resolve().parents[2]
SCRIPT = REPO / 'server' / 'storyforge.py'
FAKE = Path(__file__).resolve().with_name('fake_assetforge.py')
sys.path.insert(0, str(SCRIPT.parent))
sys.dont_write_bytecode = True

import storyforge as sf  # noqa: E402

HOSTILE = '" & echo PWNED > pwned.txt & rem %PATH% ^| <x> !y!\r\nnext line'


def pid_alive(pid: int) -> bool:
    """Is this PID running? (tasklist on Windows: os.kill(pid, 0) would terminate it there.)"""
    if os.name == 'nt':
        out = subprocess.run(['tasklist', '/FI', f'PID eq {pid}', '/NH', '/FO', 'CSV'], capture_output=True, text=True).stdout
        return f'"{pid}"' in out
    # A killed process nobody has reaped yet is a zombie: it answers kill(pid, 0) but is gone.
    try:
        state = Path(f'/proc/{pid}/stat').read_text(encoding='utf-8').rsplit(')', 1)[1].split()[0]
        return state not in ('Z', 'X')
    except (OSError, IndexError):
        pass
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    return True


def wait_until_dead(pid: int, seconds: float = 15.0) -> bool:
    """Poll until the pid is gone. A killed grandchild whose parent also died is reaped by init
    on its own schedule; a loaded CI runner can take longer than a few seconds (seen once at
    0.4.8: 5s was not always enough)."""
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if not pid_alive(pid):
            return True
        time.sleep(0.1)
    return not pid_alive(pid)


class SoundCase(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix='storyforge-sound-')
        root = Path(self.tmp.name)
        self.root = root
        app = root / 'app'
        (app / 'js').mkdir(parents=True)
        (app / 'index.html').write_text('<!doctype html><title>t</title>', encoding='utf-8')
        self.log = root / 'argv'
        self.child = root / 'child.pid'
        self._env = {k: os.environ.get(k) for k in ('FAKE_AF_LOG', 'FAKE_AF_MODE', 'FAKE_AF_READY', 'FAKE_AF_CHILD',
                                                       'ASSETFORGE_AUDIO_GPU_WAIT', 'ASSETFORGE_GPU_MEMORY_WAIT')}
        os.environ['FAKE_AF_LOG'] = str(self.log)
        os.environ['FAKE_AF_CHILD'] = str(self.child)
        for k in set(self._env) - {'FAKE_AF_LOG', 'FAKE_AF_CHILD'}:
            os.environ.pop(k, None)
        self.server = sf.StoryForgeServer(port=0, app_dir=app, library_dir=root / 'library', log_dir=root / 'logs')
        self.server.sound_tool = [sys.executable, str(FAKE)]
        self.server.sound_work = root / 'work'
        self.server.sound_ports = ()
        self.port = self.server.port
        self.thread = threading.Thread(target=self.server.serve_forever, kwargs={'poll_interval': 0.05}, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(5)
        for k, v in self._env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        self.tmp.cleanup()

    def call(self, method: str, path: str, doc=None, timeout: float = 60):
        conn = http.client.HTTPConnection('127.0.0.1', self.port, timeout=timeout)
        try:
            body = json.dumps(doc).encode() if doc is not None else None
            headers = {'Host': f'127.0.0.1:{self.port}'}
            if body is not None:
                headers['Content-Type'] = 'application/json'
            conn.request(method, path, body=body, headers=headers)
            resp = conn.getresponse()
            return resp.status, {k.lower(): v for k, v in resp.getheaders()}, resp.read()
        finally:
            conn.close()

    def argvs(self) -> list[list[str]]:
        if not self.log.is_dir():
            return []
        return [json.loads(p.read_text(encoding='utf-8'))['argv'] for p in sorted(self.log.glob('*.json'))]

    def run_calls(self) -> list[list[str]]:
        return [a for a in self.argvs() if a[:1] == ['run']]


class SoundEndpointTests(SoundCase):
    def test_status_reports_ready_without_paths(self):
        status, _, data = self.call('GET', '/api/sound')
        self.assertEqual(status, 200)
        doc = json.loads(data)
        self.assertEqual(doc['assetforge'], {'found': True, 'ready': True, 'version': '0.26.0', 'reason': ''})
        self.assertEqual(doc['comfyui'], [])
        self.assertNotIn(str(FAKE), data.decode())

    def test_sfx_runs_an_argument_list_and_returns_the_file(self):
        status, headers, body = self.call('POST', '/api/sound/sfx', {'prompt': 'A door slams in a stone hall', 'seconds': 2, 'takes': 1, 'job': 'job_1'})
        self.assertEqual(status, 200, body[:300])
        self.assertEqual(headers['content-type'], 'audio/ogg')
        self.assertTrue(body.startswith(b'OggS'))
        self.assertIn(b'A door slams in a stone hall', body)  # the prompt reached the tool through the file
        self.assertIn('x-sound-ms', headers)
        run = self.run_calls()
        self.assertEqual(len(run), 1)
        self.assertEqual(run[0], ['run', '--json', 'audio-sfx', '--input', 'prompts=prompts-job_1.json', '--set', 'seconds=2',
                                  '--set', 'takes=1', '--set', 'seed=0', '--asset', 'sf-job_1'])
        self.assertFalse(any('door' in a for a in run[0]), 'the prompt is never an argument')
        calls = [json.loads(p.read_text(encoding='utf-8')) for p in self.log.glob('*.json')]
        self.assertEqual({tuple(c['waits']) for c in calls if c['argv'][0] == 'run'}, {('120', '120')},
                         'a full or busy card is waited for two minutes, not the tool\'s own limits')
        work = self.root / 'work'
        self.assertFalse((work / 'prompts-job_1.json').exists(), 'prompts file removed')
        self.assertFalse((work / 'assets' / 'sf-job_1').exists(), 'asset folder removed')
        log = (self.root / 'logs' / 'storyforge.log').read_text(encoding='utf-8')
        self.assertRegex(log, r'SOUND sfx job job_1 pid \d+ \(2 s, 1 take\(s\)\)')
        self.assertNotIn('door', log)

    def test_the_waits_a_user_set_are_kept(self):
        names = ('ASSETFORGE_AUDIO_GPU_WAIT', 'ASSETFORGE_GPU_MEMORY_WAIT')
        with mock.patch.dict(os.environ):
            for k in names:
                os.environ.pop(k, None)
            self.assertEqual([sf._sound_env()[k] for k in names], ['120', '120'])
            os.environ[names[1]] = '30'
            self.assertEqual([sf._sound_env()[k] for k in names], ['120', '30'])
            os.environ[names[1]] = ' '
            self.assertEqual([sf._sound_env()[k] for k in names], ['120', '120'], 'blank is not set')

    def test_a_long_reason_keeps_its_advice(self):
        text = 'x' * 340 + ' close one, or let the job wait longer (ASSETFORGE_GPU_MEMORY_WAIT, in seconds)'
        self.assertEqual(sf._clean_message(text, self.root), text)
        longer = sf._clean_message('The card is full: ' + 'program.exe, ' * 60 + text[340:], self.root)
        self.assertLessEqual(len(longer), 500)
        self.assertTrue(longer.startswith('The card is full: ') and longer.endswith(text[340:]), longer)

    def test_values_are_clamped_and_exit_5_still_returns_the_file(self):
        os.environ['FAKE_AF_MODE'] = 'exit5'
        status, _, body = self.call('POST', '/api/sound/sfx', {'prompt': 'x', 'seconds': 999, 'takes': 99, 'seed': -5, 'job': 'j2'})
        self.assertEqual(status, 200, body[:300])
        run = self.run_calls()[0]
        self.assertIn(f'seconds={sf.SOUND_MAX_SECONDS}', run)
        self.assertIn(f'takes={sf.SOUND_MAX_TAKES}', run)
        self.assertIn('seed=0', run)

    def test_hostile_prompt_stays_in_the_file(self):
        status, _, body = self.call('POST', '/api/sound/sfx', {'prompt': HOSTILE, 'job': 'hostile'})
        self.assertEqual(status, 200, body[:300])
        self.assertFalse((self.root / 'work' / 'pwned.txt').exists())
        for argv in self.argvs():
            self.assertFalse(any('PWNED' in a or '&' in a for a in argv), argv)
        self.assertNotIn(b'\r', body)

    @unittest.skipUnless(os.name == 'nt', 'cmd.exe shims exist on Windows')
    def test_hostile_prompt_through_a_cmd_shim(self):
        shim = self.root / 'shim dir' / 'assetforge.cmd'
        shim.parent.mkdir()
        shim.write_text(f'@"{sys.executable}" "{FAKE}" %*\r\n', encoding='utf-8')
        self.server.sound_tool = [str(shim)]
        status, _, body = self.call('POST', '/api/sound/sfx', {'prompt': HOSTILE, 'job': 'shim1'})
        self.assertEqual(status, 200, body[:300])
        self.assertFalse(any(p.name == 'pwned.txt' for p in self.root.rglob('pwned.txt')))
        self.assertEqual(self.run_calls()[0][-2:], ['--asset', 'sf-shim1'])

    def test_bad_requests(self):
        status, _, body = self.call('POST', '/api/sound/sfx', {'prompt': 'x', 'job': 'bad job;rm'})
        self.assertEqual((status, json.loads(body)['error']['code']), (400, 'bad_job'))
        status, _, body = self.call('POST', '/api/sound/sfx', {'prompt': '   ', 'job': 'j'})
        self.assertEqual(status, 400)
        status, _, body = self.call('POST', '/api/sound/cancel', {'job': '../x'})
        self.assertEqual((status, json.loads(body)['error']['code']), (400, 'bad_job'))
        self.assertEqual(self.run_calls(), [])

    def test_tool_failure_is_reported_without_paths(self):
        os.environ['FAKE_AF_MODE'] = 'fail'
        status, _, body = self.call('POST', '/api/sound/sfx', {'prompt': 'x', 'job': 'f1'})
        self.assertEqual(status, 502)
        err = json.loads(body)['error']
        self.assertEqual(err['code'], 'sfx_failed')
        self.assertIn('GPU busy', err['message'])
        self.assertNotIn('someone', err['message'])

    def test_timeout_stops_the_process_and_its_children(self):
        os.environ['FAKE_AF_MODE'] = 'hang'
        self.server.sound_timeout = 4
        t = time.monotonic()
        status, _, body = self.call('POST', '/api/sound/sfx', {'prompt': 'x', 'job': 'slow'})
        self.assertEqual((status, json.loads(body)['error']['code']), (504, 'sfx_timeout'))
        self.assertLess(time.monotonic() - t, 40)
        child = int(self.child.read_text(encoding='utf-8'))
        self.assertTrue(wait_until_dead(child), 'the grandchild was stopped with its parent')
        self.assertEqual(self.server.sound_jobs, {})

    def test_cancel_stops_only_that_job(self):
        os.environ['FAKE_AF_MODE'] = 'hang'
        result = {}

        def post():
            result['r'] = self.call('POST', '/api/sound/sfx', {'prompt': 'x', 'job': 'c1'})
        th = threading.Thread(target=post)
        th.start()
        for _ in range(200):
            if self.child.is_file() and self.child.read_text(encoding='utf-8').strip():
                break
            time.sleep(0.05)
        proc = self.server.sound_jobs.get('c1')
        self.assertIsNotNone(proc, 'the job is recorded by its process')
        status, _, body = self.call('POST', '/api/sound/cancel', {'job': 'other'})
        self.assertEqual(json.loads(body)['stopped'], False)
        self.assertIsNone(proc.poll(), 'another id stops nothing')
        status, _, body = self.call('POST', '/api/sound/cancel', {'job': 'c1'})
        self.assertEqual((status, json.loads(body)['stopped']), (200, True))
        th.join(30)
        self.assertEqual(result['r'][0], 409)
        self.assertEqual(json.loads(result['r'][2])['error']['code'], 'sfx_cancelled')
        child = int(self.child.read_text(encoding='utf-8'))
        self.assertTrue(wait_until_dead(child))


class MissingToolTests(SoundCase):
    def test_missing_tool_is_optional(self):
        self.server.sound_tool = None
        status, _, data = self.call('GET', '/api/sound')
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(data)['assetforge']['found'], False)
        status, _, body = self.call('POST', '/api/sound/sfx', {'prompt': 'x', 'job': 'm1'})
        self.assertEqual((status, json.loads(body)['error']['code']), (503, 'sfx_unavailable'))

    def test_not_ready_runtime(self):
        os.environ['FAKE_AF_READY'] = '0'
        status, _, body = self.call('POST', '/api/sound/sfx', {'prompt': 'x', 'job': 'n1'})
        self.assertEqual(status, 503)
        self.assertIn('audio-setup sfx', json.loads(body)['error']['message'])
        self.assertEqual(self.run_calls(), [])


class SoundReportTests(unittest.TestCase):
    def test_find_assetforge_by_env_and_path(self):
        self.assertEqual(sf.find_assetforge({'ASSETFORGE': str(FAKE)}), [sys.executable, str(FAKE)])
        self.assertIsNone(sf.find_assetforge({'ASSETFORGE': str(FAKE.with_name('nope-not-here.exe'))}))

    def test_report_does_not_wait_on_a_slow_provider_sweep(self):
        # 0.5.0 (T57): doctor waited on `assetforge providers --json`, which sweeps every provider.
        os.environ['FAKE_AF_SLOW_PROVIDERS'] = '30'
        try:
            t = time.monotonic()
            report = sf.sound_report(True, [sys.executable, str(FAKE)], (), timeout=1.5)
            self.assertLess(time.monotonic() - t, 15)
        finally:
            os.environ.pop('FAKE_AF_SLOW_PROVIDERS', None)
        af = report['assetforge']
        self.assertEqual((af['found'], af['ready'], af['version']), (True, False, '0.26.0'))
        self.assertIn('did not answer within 1.5 s', af['reason'])

    def test_doctor_and_capabilities_report_sound_as_optional(self):
        missing = sf.sound_report(True, None, ())
        self.assertEqual(missing['assetforge']['found'], False)
        self.assertIn('music', missing['routes'])
        with tempfile.TemporaryDirectory() as tmp:
            app = Path(tmp) / 'app'
            (app / 'js').mkdir(parents=True)
            (app / 'index.html').write_text('x', encoding='utf-8')
            report = sf.doctor_report(app_dir=app, library_dir=Path(tmp) / 'lib', port=0, local_targets=[],
                                      tools={'node': None, 'browser': None}, sound=missing)
            self.assertEqual(report['sound']['assetforge']['found'], False)
            self.assertFalse(any('AssetForge' in p for p in report['problems']), 'a missing AssetForge is never a problem')
            self.assertIn('sound    sfx   AssetForge not found (optional', sf.format_doctor(report))
        caps = sf.capabilities_report(probe=False)
        self.assertEqual(caps['sound']['probed'], False)
        self.assertIn('sfx', caps['sound']['routes'])
        paths = [e['path'].split('?')[0] for e in caps['endpoints']]
        for p in ('/api/sound', '/api/sound/sfx', '/api/sound/cancel'):
            self.assertIn(p, paths)
        self.assertIn('sound', [r['id'] for r in sf.ROUTES])


if __name__ == '__main__':
    unittest.main()
