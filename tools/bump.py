"""Set a new Story Forge version everywhere it is written, in one step.

    python tools/bump.py 0.2.0 [--root PATH] [--dry-run] [--force] [--json]

`app/js/version.js` owns the version. This script writes the same value into the mirrors
(`VERSION`, `package.json`) and opens a `## <version>` heading at the top of `CHANGELOG.md`
(an existing `## Unreleased` heading is renamed to it, so notes gathered there become the release).
`tests/server/test_version.py` fails whenever they disagree, so a hand edit that misses one is
caught. Nothing is committed or tagged; the reply lists the next steps.

Exit codes: 0 done (or already at that version), 1 a file is missing or cannot be edited,
2 bad arguments (the message shows a working example).
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXAMPLE = 'python tools/bump.py 0.2.0'
SEMVER_RE = re.compile(r'^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$')
JS_RE = re.compile(r"""(export\s+const\s+VERSION\s*=\s*)(['"])([^'"]*)(['"])""")
PKG_RE = re.compile(r'^(\s*"version"\s*:\s*")([^"]*)(")', re.M)
HEADING_RE = re.compile(r'^## ', re.M)
UNRELEASED_RE = re.compile(r'^## Unreleased[ \t]*$', re.M)
# The newest released version: the first "## " heading that is not "## Unreleased".
TOP_VERSION_RE = re.compile(r'^## (?!Unreleased[ \t]*$)(\S+)', re.M)


class BumpError(Exception):
    pass


def read(path: Path) -> str:
    try:
        with open(path, encoding='utf-8', newline='') as handle:  # newline='' keeps the file's line endings
            return handle.read()
    except OSError as exc:
        raise BumpError(f'cannot read {path.name}: {exc}') from exc


def write_atomic(path: Path, text: str) -> None:
    fd, tmp = tempfile.mkstemp(prefix=f'.{path.name}.', suffix='.tmp', dir=path.parent)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8', newline='') as handle:
            handle.write(text)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def plan(root: Path, version: str, force: bool = False) -> tuple[str, list[dict[str, str]], dict[Path, str]]:
    """(current version, the changes, {path: new text}) without writing anything."""
    js_path = root / 'app' / 'js' / 'version.js'
    js = read(js_path)
    match = JS_RE.search(js)
    if not match:
        raise BumpError("app/js/version.js has no `export const VERSION = '...'` line")
    current = match.group(3)
    cur = SEMVER_RE.match(current)
    new = SEMVER_RE.match(version)
    if cur and new and not force and tuple(map(int, new.groups())) < tuple(map(int, cur.groups())):
        raise BumpError(f'{version} is older than the current {current}; pass --force to go back on purpose')
    changes: list[dict[str, str]] = []
    texts: dict[Path, str] = {}

    def change(path: Path, old: str, new_text: str, before: str) -> None:
        if new_text != old:
            texts[path] = new_text
            changes.append({'file': path.relative_to(root).as_posix(), 'from': before, 'to': version})

    change(js_path, js, JS_RE.sub(lambda m: f'{m.group(1)}{m.group(2)}{version}{m.group(4)}', js, count=1), current)

    version_path = root / 'VERSION'
    old_version = read(version_path) if version_path.exists() else ''
    change(version_path, old_version, f'{version}\n', old_version.strip() or '(missing)')

    pkg_path = root / 'package.json'
    pkg = read(pkg_path)
    pkg_match = PKG_RE.search(pkg)
    if not pkg_match:
        raise BumpError('package.json has no "version" field')
    change(pkg_path, pkg, PKG_RE.sub(lambda m: f'{m.group(1)}{version}{m.group(3)}', pkg, count=1), pkg_match.group(2))

    log_path = root / 'CHANGELOG.md'
    log = read(log_path)
    if not re.search(r'^## ' + re.escape(version) + r'\s*$', log, re.M):
        first = HEADING_RE.search(log)
        unreleased = UNRELEASED_RE.search(log)
        heading = f'## {version}\n\n'
        if unreleased:
            # Notes gathered under "## Unreleased" become this version's section.
            new_log = log[:unreleased.start()] + f'## {version}' + log[unreleased.end():]
        elif first:
            new_log = log[:first.start()] + heading + log[first.start():]
        else:
            new_log = log.rstrip('\n') + '\n\n' + heading
        top = TOP_VERSION_RE.search(log)
        change(log_path, log, new_log, top.group(1) if top else '(none)')
    return current, changes, texts


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    as_json = '--json' in argv
    parser = argparse.ArgumentParser(prog='bump', description='Set a new version in every place that carries it.')
    parser.add_argument('version', nargs='?', help='the new version, for example 0.2.0')
    parser.add_argument('--root', default=str(ROOT), help='project root (default: this checkout)')
    parser.add_argument('--dry-run', action='store_true', help='show the changes without writing')
    parser.add_argument('--force', action='store_true', help='allow a version older than the current one')
    parser.add_argument('--json', action='store_true', help='print one JSON object')

    def fail(message: str, code: int) -> int:
        if as_json:
            print(json.dumps({'ok': False, 'error': {'message': message, 'example': EXAMPLE}}))
        else:
            print(f'error: {message}\nexample: {EXAMPLE}', file=sys.stderr)
        return code

    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:
        return 0 if exc.code == 0 else fail('bad arguments (see above)', 2)
    if not args.version:
        return fail('give the new version', 2)
    if not SEMVER_RE.match(args.version):
        return fail(f'{args.version!r} is not a version like 1.2.3 (or 1.2.3-rc.1)', 2)
    root = Path(args.root).resolve()
    try:
        current, changes, texts = plan(root, args.version, args.force)
        if not args.dry_run:
            for path, text in texts.items():
                write_atomic(path, text)
    except BumpError as exc:
        return fail(str(exc), 1)
    except OSError as exc:
        return fail(f'cannot write: {exc}', 1)
    report = {
        'ok': True, 'from': current, 'to': args.version, 'dry_run': args.dry_run, 'changed': changes,
        'next': ['describe the release under the new CHANGELOG.md heading',
                 'python server/storyforge.py verify', f'git commit -am "Version {args.version}"',
                 f'git tag v{args.version}', 'python tools/build_release.py'],
    }
    if as_json:
        print(json.dumps(report))
    else:
        verb = 'would change' if args.dry_run else 'changed'
        print(f"{current} -> {args.version}: {verb} {len(changes)} file(s)")
        for item in changes:
            print(f"  {item['file']}: {item['from']} -> {item['to']}")
        print('next: ' + '; '.join(report['next']))
    return 0


if __name__ == '__main__':
    sys.exit(main())
