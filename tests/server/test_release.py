"""tools/build_release.py: tracked files only, payload only, byte-identical builds, archive checks.

The fixture is a throwaway Git repository; the real-tree test builds this checkout into a temp
folder and runs the archive's own doctor.
"""

from __future__ import annotations

import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / 'tools'))
sys.dont_write_bytecode = True

import build_release as br  # noqa: E402

GIT = shutil.which('git')
COMMIT_EPOCH = 1764806400  # 2025-12-04T00:00:00Z


def git(root: Path, *args: str) -> str:
    env = {**os.environ, 'GIT_AUTHOR_DATE': f'{COMMIT_EPOCH} +0000', 'GIT_COMMITTER_DATE': f'{COMMIT_EPOCH} +0000',
           'GIT_CONFIG_NOSYSTEM': '1'}
    run = subprocess.run(['git', '-C', str(root), '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid',
                          '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', *args],
                         capture_output=True, text=True, env=env)
    if run.returncode != 0:
        raise AssertionError(run.stderr)
    return run.stdout


@unittest.skipUnless(GIT, 'git not found')
class FixtureBuildTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix='storyforge-release-', ignore_cleanup_errors=True)
        self.root = Path(self.tmp.name) / 'repo'
        files = {
            'app/index.html': b'<!doctype html>\n<script type="module" src="js/main.js"></script>\n',
            'app/js/main.js': b'export const x = 1;\n',
            'app/js/version.js': b"export const VERSION = '1.2.3';\n",
            'server/storyforge.py': b'print("server")\n',
            'StoryForge.cmd': b'@echo off\r\necho hi\r\n',
            'README.md': b'# Fixture\n',
            'LICENSE': b'MIT\n',
            'VERSION': b'1.2.3\n',
            'tests/a.test.js': b'test\n',
            'docs/SPEC.md': b'spec\n',
            'STATE.md': b'state\n',
            '.gitattributes': b'* text=auto eol=lf\n*.cmd text eol=crlf\n',
        }
        for rel, data in files.items():
            (self.root / rel).parent.mkdir(parents=True, exist_ok=True)
            (self.root / rel).write_bytes(data)
        git(self.root, 'init', '-q')
        git(self.root, 'add', '-A')
        git(self.root, 'commit', '-q', '-m', 'fixture')
        (self.root / 'app' / 'private-notes.txt').write_text('never ship me', encoding='utf-8')
        self.out = Path(self.tmp.name) / 'out'

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_identical_bytes_payload_only(self):
        first = br.build(self.root, self.out)
        data1 = (self.out / first['archive']).read_bytes()
        manifest1 = (self.out / 'manifest.json').read_bytes()
        later = time.time() + 3600
        for path in self.root.rglob('*'):
            if path.is_file() and '.git' not in path.parts:
                os.utime(path, (later, later))  # new mtimes must not change a byte
        second = br.build(self.root, Path(self.tmp.name) / 'out2')
        self.assertEqual(data1, (Path(self.tmp.name) / 'out2' / second['archive']).read_bytes())
        self.assertEqual(manifest1, (Path(self.tmp.name) / 'out2' / 'manifest.json').read_bytes())
        self.assertTrue(first['built_twice_identical'])
        self.assertEqual(first['archive'], 'StoryForge-1.2.3.zip')
        self.assertEqual(first['untracked_not_shipped'], ['app/private-notes.txt'])
        self.assertFalse(first['dirty'])
        with zipfile.ZipFile(io.BytesIO(data1)) as archive:
            infos = archive.infolist()
            names = [i.filename for i in infos]
            self.assertEqual(names, sorted(names))
            self.assertEqual([n[len('StoryForge-1.2.3/'):] for n in names],
                             ['LICENSE', 'README.md', 'StoryForge.cmd', 'VERSION', 'app/index.html', 'app/js/main.js',
                              'app/js/version.js', 'server/storyforge.py'])
            self.assertEqual({i.date_time for i in infos}, {(2025, 12, 4, 0, 0, 0)})
            self.assertEqual({i.compress_type for i in infos}, {zipfile.ZIP_STORED})
            self.assertEqual({(i.external_attr >> 16) & 0o777 for i in infos}, {0o644})
            self.assertEqual(archive.read('StoryForge-1.2.3/StoryForge.cmd'), b'@echo off\r\necho hi\r\n')
        sums = (self.out / 'SHA256SUMS').read_text(encoding='utf-8').splitlines()
        self.assertEqual([line.split('  ')[1] for line in sums], ['StoryForge-1.2.3.zip', 'manifest.json'])
        self.assertEqual(br.check_sums(self.out / 'SHA256SUMS', self.out), [])
        manifest = json.loads(manifest1)
        self.assertEqual((manifest['version'], manifest['source_date_epoch']), ('1.2.3', COMMIT_EPOCH))

    def test_check_accepts_the_build_and_names_tampering(self):
        built = br.build(self.root, self.out)
        report = br.check_archive(self.out / built['archive'], run_doctor=False)
        self.assertTrue(report['ok'], report['problems'])
        manifest = json.loads((self.out / 'manifest.json').read_text(encoding='utf-8'))
        manifest['files'][0]['sha256'] = '0' * 64
        (self.out / 'manifest.json').write_text(json.dumps(manifest), encoding='utf-8')
        report = br.check_archive(self.out / built['archive'], run_doctor=False)
        self.assertFalse(report['ok'])
        self.assertTrue(any(manifest['files'][0]['path'] in p for p in report['problems']), report['problems'])
        self.assertTrue(any('manifest.json does not match' in p for p in report['problems']), report['problems'])

    def test_check_refuses_files_outside_the_payload(self):
        bad = Path(self.tmp.name) / 'bad.zip'
        with zipfile.ZipFile(bad, 'w') as archive:
            archive.writestr('StoryForge-1.2.3/app/index.html', 'x')
            archive.writestr('StoryForge-1.2.3/tests/a.test.js', 'x')
            archive.writestr('StoryForge-1.2.3/STATE.md', 'x')
        report = br.check_archive(bad, run_doctor=False)
        joined = ' | '.join(report['problems'])
        self.assertIn('tests/a.test.js is outside the product payload', joined)
        self.assertIn('STATE.md is outside the product payload', joined)
        self.assertIn('no manifest', joined)

    def test_untracked_required_file_is_named(self):
        git(self.root, 'rm', '-q', '--cached', 'VERSION')
        with self.assertRaises(br.BuildError) as caught:
            br.build(self.root, self.out)
        self.assertIn('VERSION', str(caught.exception))
        self.assertIn('git add VERSION', str(caught.exception))

    def test_working_tree_line_endings_do_not_leak_in(self):
        # A Windows editor rewrote these with CRLF; Git still holds LF, so the archive must too.
        (self.root / 'README.md').write_bytes(b'# Fixture\r\n')
        (self.root / 'StoryForge.cmd').write_bytes(b'@echo off\necho hi\n')
        report = br.build(self.root, self.out)
        with zipfile.ZipFile(self.out / report['archive']) as archive:
            self.assertEqual(archive.read('StoryForge-1.2.3/README.md'), b'# Fixture\n')
            self.assertEqual(archive.read('StoryForge-1.2.3/StoryForge.cmd'), b'@echo off\r\necho hi\r\n')

    def test_wrong_line_endings_are_refused(self):
        # Attributes that stop converting a file let its committed line endings through: refused.
        (self.root / '.gitattributes').write_bytes(b'* text=auto eol=lf\nStoryForge.cmd -text\n')
        (self.root / 'StoryForge.cmd').write_bytes(b'@echo off\necho hi\n')
        git(self.root, 'add', '-A')
        git(self.root, 'commit', '-q', '-m', 'lf cmd')
        with self.assertRaises(br.BuildError) as caught:
            br.build(self.root, self.out)
        self.assertIn('StoryForge.cmd must use CRLF', str(caught.exception))
        (self.root / '.gitattributes').write_bytes(b'* text=auto eol=lf\n*.cmd text eol=crlf\nREADME.md -text\n')
        (self.root / 'StoryForge.cmd').write_bytes(b'@echo off\r\necho hi\r\n')
        (self.root / 'README.md').write_bytes(b'# Fixture\r\n')
        git(self.root, 'add', '-A')
        git(self.root, 'commit', '-q', '-m', 'crlf readme')
        with self.assertRaises(br.BuildError) as caught:
            br.build(self.root, self.out)
        self.assertIn('README.md must use LF', str(caught.exception))

    def test_dirty_tree_and_require_clean(self):
        (self.root / 'app' / 'js' / 'main.js').write_bytes(b'export const x = 2;\n')
        report = br.build(self.root, self.out)
        self.assertTrue(report['dirty'])
        self.assertEqual(report['dirty_files'], ['app/js/main.js'])
        with zipfile.ZipFile(self.out / report['archive']) as archive:  # the index, not the unstaged edit
            self.assertEqual(archive.read('StoryForge-1.2.3/app/js/main.js'), b'export const x = 1;\n')
        git(self.root, 'add', 'app/js/main.js')
        report = br.build(self.root, self.out)
        with zipfile.ZipFile(self.out / report['archive']) as archive:  # staged changes are in
            self.assertEqual(archive.read('StoryForge-1.2.3/app/js/main.js'), b'export const x = 2;\n')
        with self.assertRaises(br.BuildError):
            br.build(self.root, self.out, require_clean=True)

    def test_version_mirror_must_agree(self):
        (self.root / 'VERSION').write_text('1.2.4\n', encoding='utf-8')
        git(self.root, 'add', 'VERSION')
        with self.assertRaises(br.BuildError) as caught:
            br.build(self.root, self.out)
        self.assertIn('tools/bump.py', str(caught.exception))

    def test_prunes_to_current_plus_one(self):
        self.out.mkdir()
        for old in ('StoryForge-1.0.0.zip', 'StoryForge-1.1.0.zip', 'StoryForge-1.2.2.zip'):
            (self.out / old).write_bytes(b'old')
        report = br.build(self.root, self.out)
        self.assertEqual(sorted(report['pruned']), ['StoryForge-1.0.0.zip', 'StoryForge-1.1.0.zip'])
        self.assertEqual(sorted(p.name for p in self.out.glob('*.zip')), ['StoryForge-1.2.2.zip', 'StoryForge-1.2.3.zip'])


def real_tree_ready() -> str | None:
    if not GIT:
        return 'git not found'
    if not (REPO / '.git').exists():
        return 'not a Git checkout'
    run = subprocess.run(['git', '-C', str(REPO), 'ls-files', '--error-unmatch', 'VERSION'], capture_output=True)
    return None if run.returncode == 0 else 'VERSION is not tracked yet (git add VERSION)'


PRIVATE_PATTERNS = (
    (re.compile(r'\b[A-Z]:[\\/](?:Users|Backup|Program Files)', re.I), 'a machine path'),
    (re.compile(r'AppData[\\/]', re.I), 'a home folder'),
    (re.compile(r'[\\/]Users[\\/](?!<|\w*example)[a-z0-9._-]+[\\/]', re.I), 'a user folder'),
    (re.compile(r'[\w.+-]+@(?:gmail|outlook|hotmail|yahoo|proton(?:mail)?)\.\w+', re.I), 'an email address'),
)
TEXT_SUFFIXES = ('.md', '.py', '.js', '.json', '.yml', '.yaml', '.cmd', '.html', '.css', '.txt', '.toml')


class PublicTextTests(unittest.TestCase):
    def test_tracked_text_names_no_machine_path_or_private_address(self):
        """Every tracked text file is public: the only name in it is SenjuWoo, never a machine path,
        a user folder or a private address."""
        if not GIT or not (REPO / '.git').exists():
            self.skipTest('not a Git checkout')
        files = subprocess.run(['git', '-C', str(REPO), 'ls-files', '-z'], capture_output=True, check=True).stdout
        checked = 0
        for rel in files.decode('utf-8').split('\0'):
            if not rel.endswith(TEXT_SUFFIXES) or not (REPO / rel).is_file():
                continue
            text = (REPO / rel).read_text(encoding='utf-8', errors='replace')
            checked += 1
            for pattern, what in PRIVATE_PATTERNS:
                match = pattern.search(text)
                self.assertIsNone(match, f'{rel} holds {what}: {match.group(0) if match else ""}')
        self.assertGreater(checked, 100)
        self.assertIn('SenjuWoo', (REPO / 'README.md').read_text(encoding='utf-8'))


class RealTreeTests(unittest.TestCase):
    def test_builds_identically_and_the_archive_passes_its_own_doctor(self):
        reason = real_tree_ready()
        if reason:
            self.skipTest(reason)
        with tempfile.TemporaryDirectory(prefix='storyforge-real-release-') as tmp:
            report = br.build(REPO, Path(tmp))
            self.assertTrue(report['built_twice_identical'])
            manifest = json.loads((Path(tmp) / 'manifest.json').read_text(encoding='utf-8'))
            paths = [f['path'] for f in manifest['files']]
            for rel in br.REQUIRED:
                self.assertIn(rel, paths)
            self.assertTrue(all(br.in_payload(p) for p in paths))
            self.assertFalse(any(p.startswith(('tests/', 'docs/', 'tools/')) for p in paths))
            # Every product file the shipped README names (what a zip user runs or opens) is in the
            # zip. Its docs/ links point at the repository on GitHub, by design (docs/ never ships).
            readme = (REPO / 'README.md').read_text(encoding='utf-8')
            named = {m for m in re.findall(r'`([A-Za-z0-9_./-]+\.(?:cmd|py|js|html|css|md))`', readme)
                     if br.in_payload(m) or m in br.PAYLOAD_FILES}
            self.assertIn('StoryForge.cmd', named)
            self.assertIn('server/storyforge.py', named)
            for rel in sorted(named):
                self.assertIn(rel, paths, f'README names {rel}, which the release zip does not carry')
            check = br.check_archive(Path(tmp) / report['archive'])
            self.assertTrue(check['ok'], check['problems'])
            self.assertEqual(check['doctor']['groups'], {'toolchain': True, 'payload': True, 'library': True,
                                                         'port': True})


if __name__ == '__main__':
    unittest.main()
