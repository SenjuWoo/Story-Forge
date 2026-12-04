"""The version has one owner (app/js/version.js); every mirror must agree with it.

Also covers tools/bump.py, which moves all of them together (run on a temp copy only).
"""

from __future__ import annotations

import contextlib
import io
import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / 'server'))
sys.path.insert(0, str(REPO / 'tools'))
sys.dont_write_bytecode = True

import bump  # noqa: E402
import storyforge as sf  # noqa: E402

MIRRORS = ('app/js/version.js', 'VERSION', 'package.json', 'CHANGELOG.md')


def versions(root: Path) -> dict[str, str | None]:
    js = re.search(r"VERSION\s*=\s*['\"]([^'\"]+)['\"]", (root / 'app/js/version.js').read_text(encoding='utf-8'))
    # "## Unreleased" gathers notes for the next version; the first other heading is the version.
    log = bump.TOP_VERSION_RE.search((root / 'CHANGELOG.md').read_text(encoding='utf-8'))
    return {
        'app/js/version.js': js.group(1) if js else None,
        'VERSION': (root / 'VERSION').read_text(encoding='utf-8').strip(),
        'package.json': json.loads((root / 'package.json').read_text(encoding='utf-8'))['version'],
        'CHANGELOG.md (top heading)': log.group(1) if log else None,
    }


class VersionMirrorTests(unittest.TestCase):
    def test_every_mirror_agrees(self):
        found = versions(REPO)
        found['server (storyforge.py version)'] = subprocess.run(
            [sys.executable, '-I', str(REPO / 'server' / 'storyforge.py'), 'version'], capture_output=True,
            text=True, timeout=30).stdout.strip()
        found['server (--version)'] = subprocess.run(
            [sys.executable, '-I', str(REPO / 'server' / 'storyforge.py'), '--version'], capture_output=True,
            text=True, timeout=30).stdout.strip()
        found['server (server_version())'] = sf.server_version()
        owner = found['app/js/version.js']
        self.assertTrue(owner and re.match(r'^\d+\.\d+\.\d+', owner), owner)
        disagree = {where: value for where, value in found.items() if value != owner}
        self.assertEqual(disagree, {}, f'app/js/version.js says {owner}; fix with python tools/bump.py {owner}')

    def test_version_file_is_one_line(self):
        self.assertRegex((REPO / 'VERSION').read_bytes().decode('ascii'), r'^\S+\n$')


class BumpTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix='storyforge-bump-')
        self.root = Path(self.tmp.name)
        for rel in MIRRORS:
            (self.root / rel).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(REPO / rel, self.root / rel)
        self.current = versions(self.root)['app/js/version.js']

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def bump(self, *args: str) -> tuple[int, dict]:
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = bump.main([*args, '--root', str(self.root), '--json'])
        return code, json.loads(out.getvalue())

    def test_moves_every_mirror_and_opens_a_heading(self):
        pkg_before = (self.root / 'package.json').read_text(encoding='utf-8')
        # Without an "## Unreleased" section (covered by the next test), a new heading is opened.
        log_before = re.sub(r'^## Unreleased[ \t]*\n.*?(?=^## )', '', (self.root / 'CHANGELOG.md').read_text(encoding='utf-8'),
                            count=1, flags=re.M | re.S)
        (self.root / 'CHANGELOG.md').write_text(log_before, encoding='utf-8', newline='\n')
        code, report = self.bump('99.0.0')
        self.assertEqual(code, 0, report)
        self.assertEqual(set(versions(self.root).values()), {'99.0.0'})
        self.assertEqual(sorted(c['file'] for c in report['changed']), sorted(MIRRORS))
        pkg_after = (self.root / 'package.json').read_text(encoding='utf-8')
        self.assertEqual(pkg_after, pkg_before.replace(f'"version": "{self.current}"', '"version": "99.0.0"', 1))
        log_after = (self.root / 'CHANGELOG.md').read_text(encoding='utf-8')
        self.assertTrue(log_after.endswith(log_before[log_before.index('## '):]))
        self.assertIn('## 99.0.0\n\n## ', log_after)
        for rel in MIRRORS:
            self.assertNotIn(b'\r', (self.root / rel).read_bytes(), rel)
        code, again = self.bump('99.0.0')
        self.assertEqual((code, again['changed']), (0, []))
        self.assertEqual(log_after, (self.root / 'CHANGELOG.md').read_text(encoding='utf-8'))

    def test_unreleased_heading_becomes_the_version(self):
        log = f'# Changelog\n\n## Unreleased\n\n- New thing\n\n## {self.current}\n\n- Old thing\n'
        (self.root / 'CHANGELOG.md').write_text(log, encoding='utf-8', newline='\n')
        self.assertEqual(versions(self.root)['CHANGELOG.md (top heading)'], self.current)
        code, report = self.bump('99.0.0')
        self.assertEqual(code, 0, report)
        self.assertEqual((self.root / 'CHANGELOG.md').read_text(encoding='utf-8'), log.replace('## Unreleased', '## 99.0.0', 1))
        self.assertEqual(set(versions(self.root).values()), {'99.0.0'})
        code, again = self.bump('99.0.0')
        self.assertEqual((code, again['changed']), (0, []))

    def test_dry_run_and_refusals(self):
        before = {rel: (self.root / rel).read_bytes() for rel in MIRRORS}
        code, report = self.bump('99.0.0', '--dry-run')
        self.assertEqual((code, len(report['changed'])), (0, 4))
        self.assertEqual(before, {rel: (self.root / rel).read_bytes() for rel in MIRRORS})
        code, report = self.bump('0.0.1')
        self.assertEqual(code, 1)
        self.assertIn('--force', report['error']['message'])
        code, report = self.bump('not-a-version')
        self.assertEqual(code, 2)
        self.assertEqual(report['error']['example'], bump.EXAMPLE)
        self.assertEqual(before, {rel: (self.root / rel).read_bytes() for rel in MIRRORS})


if __name__ == '__main__':
    unittest.main()
