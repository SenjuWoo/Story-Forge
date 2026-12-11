"""Build the Story Forge release archive reproducibly, or check one that was built.

    python tools/build_release.py [--out build] [--require-clean] [--json]
    python tools/build_release.py --check [ZIP] [--manifest PATH] [--no-doctor] [--json]

Build
  The file list is `git ls-files` (tracked files only, so an untracked private file can never
  ship) limited to the product payload: app/, server/, StoryForge.cmd, README.md, LICENSE, VERSION.
  The bytes are what a fresh checkout of the Git index writes (`git checkout-index` applies
  .gitattributes: CRLF for .cmd/.bat/.ps1, LF for the rest), so stale line endings or unstaged
  edits in the working tree cannot change the result, and the build refuses a file whose line
  endings still differ. Entries are stored, not deflated (zlib builds differ between Python builds;
  stored bytes do not), sorted, with one timestamp (the HEAD commit time, or SOURCE_DATE_EPOCH) and
  the file mode Git records. The archive is built twice from two separate exports and the two
  builds must be byte-identical. A release is built with --require-clean, so index, HEAD and the
  tag are the same tree.

  Writes into --out (default build/, git-ignored):
    StoryForge-<version>.zip   the product, under one StoryForge-<version>/ folder
    manifest.json              version, commit, dirty flag, every file with size, mode and SHA-256
    SHA256SUMS                 checksums of the zip and manifest.json (`sha256sum -c` format)
  Older StoryForge-*.zip in --out are pruned to the current one plus one previous release.

Check
  Validates an existing archive: one StoryForge-<version>/ top folder, nothing outside the payload,
  the file list and hashes equal manifest.json (beside the zip unless --manifest), the checksums in
  a SHA256SUMS beside it hold, and the archive's own `doctor --json` (extracted to a temp folder,
  free port, temp library) reports a healthy payload of the same version.

Exit codes: 0 ok, 1 the build or check failed (one-line cause), 2 bad arguments.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import socket
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NAME = 'StoryForge'
PAYLOAD_DIRS = ('app', 'server')
PAYLOAD_FILES = ('StoryForge.cmd', 'README.md', 'LICENSE', 'VERSION')
PAYLOAD = PAYLOAD_DIRS + PAYLOAD_FILES
REQUIRED = (*PAYLOAD_FILES, 'app/index.html', 'app/js/version.js', 'server/storyforge.py')
# Never in an archive, wherever they sit inside the payload folders.
FORBIDDEN_PARTS = {'tests', 'docs', 'lesson-inbox', 'tools', '.github', 'library', 'logs', 'build', '__pycache__',
                   'node_modules', '.git'}
FORBIDDEN_SUFFIXES = ('.bak', '.pyc', '.log', '.tmp')
CRLF_SUFFIXES = ('.cmd', '.bat', '.ps1')
JS_VERSION_RE = re.compile(r"""VERSION\s*=\s*['"]([^'"]+)['"]""")
EXAMPLES = {'build': 'python tools/build_release.py',
            'check': 'python tools/build_release.py --check build/StoryForge-<version>.zip'}


class BuildError(Exception):
    pass


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def git(root: Path, *args: str) -> str:
    try:
        run = subprocess.run(['git', '-C', str(root), '-c', 'core.quotepath=off', *args], capture_output=True)
    except OSError as exc:
        raise BuildError(f'git could not be started ({exc}); the release is built from a Git checkout') from exc
    if run.returncode != 0:
        raise BuildError(f"git {' '.join(args)} failed: {run.stderr.decode('utf-8', 'replace').strip()}")
    return run.stdout.decode('utf-8', 'replace')


def in_payload(rel: str) -> bool:
    parts = rel.split('/')
    if rel in PAYLOAD_FILES:
        return True
    if parts[0] not in PAYLOAD_DIRS or len(parts) < 2:
        return False
    return not (FORBIDDEN_PARTS.intersection(parts) or rel.endswith(FORBIDDEN_SUFFIXES))


def line_ending_problem(rel: str, data: bytes) -> str | None:
    """None when the bytes have the line endings .gitattributes asks for (binary files pass)."""
    if b'\x00' in data:
        return None
    try:
        text = data.decode('utf-8')
    except UnicodeDecodeError:
        return None
    if rel.lower().endswith(CRLF_SUFFIXES):
        if text.count('\n') != text.count('\r\n'):
            return f'{rel} must use CRLF line endings'
    elif '\r' in text:
        return f'{rel} must use LF line endings'
    return None


def tracked_payload(root: Path) -> dict[str, int]:
    """{path: mode} of the tracked payload files (git ls-files -s)."""
    out = git(root, 'ls-files', '-s', '-z', '--', *PAYLOAD)
    files: dict[str, int] = {}
    for record in out.split('\0'):
        if not record:
            continue
        meta, _, path = record.partition('\t')
        mode = meta.split(' ', 1)[0]
        if mode == '160000':  # a submodule is not a file
            continue
        if in_payload(path):
            files[path] = 0o755 if mode == '100755' else 0o644
    return files


def source_epoch(root: Path) -> int:
    env = os.environ.get('SOURCE_DATE_EPOCH', '').strip()
    if env:
        if not env.isdigit():
            raise BuildError(f'SOURCE_DATE_EPOCH must be whole seconds, not {env!r}')
        return int(env)
    return int(git(root, 'log', '-1', '--format=%ct', 'HEAD').strip())


def zip_time(epoch: int) -> tuple[int, int, int, int, int, int]:
    stamp = time.gmtime(max(epoch, 315532800))  # zip cannot store dates before 1980-01-01
    return stamp.tm_year, stamp.tm_mon, stamp.tm_mday, stamp.tm_hour, stamp.tm_min, stamp.tm_sec


def read_payload(root: Path, files: dict[str, int]) -> dict[str, bytes]:
    """The payload as a fresh checkout of the Git index would write it (git checkout-index applies
    .gitattributes), so stale line endings or unstaged edits in the working tree cannot leak in."""
    data: dict[str, bytes] = {}
    with tempfile.TemporaryDirectory(prefix='storyforge-payload-') as tmp:
        prefix = Path(tmp).as_posix().rstrip('/') + '/'
        try:
            run = subprocess.run(['git', '-C', str(root), 'checkout-index', '--force', '--stdin', '-z',
                                  f'--prefix={prefix}'], input='\0'.join(sorted(files)).encode('utf-8'),
                                 capture_output=True)
        except OSError as exc:
            raise BuildError(f'git could not be started ({exc})') from exc
        if run.returncode != 0:
            raise BuildError(f"git checkout-index failed: {run.stderr.decode('utf-8', 'replace').strip()}")
        for rel in sorted(files):
            path = Path(tmp) / rel
            if not path.is_file():
                raise BuildError(f'{rel} is in the Git index but could not be exported')
            data[rel] = path.read_bytes()
            problem = line_ending_problem(rel, data[rel])
            if problem:
                raise BuildError(f'{problem}; check .gitattributes and the committed file')
    return data


def make_zip(prefix: str, contents: dict[str, bytes], modes: dict[str, int], date_time: tuple[int, ...]) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w', compression=zipfile.ZIP_STORED) as archive:
        for rel in sorted(contents):
            info = zipfile.ZipInfo(prefix + rel, date_time=date_time)  # type: ignore[arg-type]
            info.compress_type = zipfile.ZIP_STORED
            info.create_system = 3  # Unix, so the permission bits below mean what they say
            info.create_version = 20
            info.extract_version = 20
            info.external_attr = (0o100000 | modes.get(rel, 0o644)) << 16
            archive.writestr(info, contents[rel])
    return buffer.getvalue()


def zip_members(data: bytes) -> dict[str, str]:
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        return {info.filename: sha256(archive.read(info)) for info in archive.infolist() if not info.is_dir()}


def version_key(name: str) -> tuple[int, ...]:
    match = re.match(rf'{NAME}-(\d+)\.(\d+)\.(\d+)', name)
    return tuple(int(x) for x in match.groups()) if match else (-1,)


def prune(out: Path, keep: str) -> list[str]:
    """Delete older StoryForge-*.zip in out, keeping `keep` and the newest other version."""
    others = sorted((p for p in out.glob(f'{NAME}-*.zip') if p.name != keep),
                    key=lambda p: (version_key(p.name), p.stat().st_mtime), reverse=True)
    removed = []
    for path in others[1:]:
        try:
            path.unlink()
            removed.append(path.name)
        except OSError:
            pass
    return removed


def write_text(path: Path, text: str) -> None:
    with open(path, 'w', encoding='utf-8', newline='\n') as handle:
        handle.write(text)


def build(root: Path = ROOT, out: Path | None = None, require_clean: bool = False) -> dict:
    root = Path(root).resolve()
    out = Path(out) if out else root / 'build'
    files = tracked_payload(root)
    missing = [rel for rel in REQUIRED if rel not in files]
    if missing:
        raise BuildError(f"{', '.join(missing)} not tracked by Git; the release ships tracked files only "
                         f"(git add {' '.join(missing)})")
    contents = read_payload(root, files)
    match = JS_VERSION_RE.search(contents['app/js/version.js'].decode('utf-8', 'replace'))
    if not match:
        raise BuildError('app/js/version.js has no VERSION')
    version = match.group(1)
    mirror = contents['VERSION'].decode('utf-8', 'replace').strip()
    if mirror != version:
        raise BuildError(f'VERSION says {mirror} but app/js/version.js says {version} (as staged in Git); '
                         f'run python tools/bump.py {version} and git add both')
    commit = git(root, 'rev-parse', 'HEAD').strip()
    dirty_files = sorted({line[3:] for line in git(root, 'status', '--porcelain', '--untracked-files=no', '--',
                                                   *PAYLOAD).splitlines() if len(line) > 3})
    if require_clean and dirty_files:
        raise BuildError(f"payload has uncommitted changes: {', '.join(dirty_files[:5])}; commit them first")
    untracked = sorted(p for p in git(root, 'ls-files', '--others', '--exclude-standard', '-z', '--',
                                      *PAYLOAD).split('\0') if p)
    epoch = source_epoch(root)
    prefix = f'{NAME}-{version}/'
    archive_name = f'{NAME}-{version}.zip'

    first = make_zip(prefix, contents, files, zip_time(epoch))
    second = make_zip(prefix, read_payload(root, files), files, zip_time(epoch))  # a second, separate export
    if first != second:
        a, b = zip_members(first), zip_members(second)
        differ = sorted(name for name in set(a) | set(b) if a.get(name) != b.get(name))
        raise BuildError('two builds differ' + (f" in {', '.join(differ[:5])} (a file changed while building?)"
                                                if differ else ' in zip metadata only'))

    entries = []
    with zipfile.ZipFile(io.BytesIO(first)) as archive:
        for info in archive.infolist():
            body = archive.read(info)
            entries.append({'path': info.filename[len(prefix):], 'bytes': len(body), 'sha256': sha256(body),
                            'mode': oct((info.external_attr >> 16) & 0o777)})
    manifest = {
        'schema': 1, 'name': NAME, 'version': version, 'archive': archive_name, 'prefix': prefix,
        'archive_bytes': len(first), 'archive_sha256': sha256(first), 'commit': commit, 'dirty': bool(dirty_files),
        'source_date_epoch': epoch, 'payload': list(PAYLOAD), 'files': entries,
    }
    out.mkdir(parents=True, exist_ok=True)
    (out / archive_name).write_bytes(first)
    manifest_text = json.dumps(manifest, indent=2) + '\n'
    write_text(out / 'manifest.json', manifest_text)
    write_text(out / 'SHA256SUMS', f'{sha256(first)}  {archive_name}\n'
                                   f"{sha256(manifest_text.encode('utf-8'))}  manifest.json\n")
    return {
        'ok': True, 'archive': archive_name, 'out': str(out), 'version': version, 'commit': commit,
        'dirty': bool(dirty_files), 'dirty_files': dirty_files, 'untracked_not_shipped': untracked,
        'files': len(entries), 'bytes': len(first), 'sha256': sha256(first), 'built_twice_identical': True,
        'pruned': prune(out, archive_name),
    }


# --------------------------------------------------------------------------- check

def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


def safe_extract(archive: zipfile.ZipFile, target: Path) -> None:
    root = target.resolve()
    for info in archive.infolist():
        dest = (target / info.filename).resolve()
        if dest != root and root not in dest.parents:
            raise BuildError(f'{info.filename} would extract outside the folder')
    archive.extractall(target)


def check_sums(sums_path: Path, folder: Path) -> list[str]:
    """Problems with a SHA256SUMS file against the files beside it (missing files are problems)."""
    problems = []
    for line in sums_path.read_text(encoding='utf-8').splitlines():
        if not line.strip():
            continue
        digest, _, name = line.partition('  ')
        name = name.lstrip('*')
        path = folder / name
        if not path.is_file():
            problems.append(f'SHA256SUMS lists {name}, which is not beside it')
        elif sha256(path.read_bytes()) != digest.strip().lower():
            problems.append(f'{name} does not match its SHA256SUMS line')
    return problems


def check_archive(zip_path: Path, manifest_path: Path | None = None, run_doctor: bool = True,
                  python: str = sys.executable) -> dict:
    zip_path = Path(zip_path)
    if not zip_path.is_file():
        raise BuildError(f'{zip_path} does not exist; build it first with {EXAMPLES["build"]}')
    data = zip_path.read_bytes()
    problems: list[str] = []
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as exc:
        raise BuildError(f'{zip_path.name} is not a zip archive ({exc})') from exc
    with archive:
        infos = [info for info in archive.infolist() if not info.is_dir()]
        names = [info.filename for info in infos]
        tops = {name.split('/', 1)[0] for name in names}
        if len(tops) != 1:
            raise BuildError(f"expected one top folder, found {', '.join(sorted(tops)[:5])}")
        top = tops.pop()
        match = re.fullmatch(rf'{NAME}-(.+)', top)
        if not match:
            raise BuildError(f'the top folder {top!r} is not {NAME}-<version>')
        version = match.group(1)
        prefix = top + '/'
        for name in names:
            rel = name[len(prefix):]
            if '\\' in name or name.startswith('/') or '..' in name.split('/'):
                problems.append(f'unsafe path {name}')
            elif not in_payload(rel):
                problems.append(f'{rel} is outside the product payload')
        actual = {info.filename[len(prefix):]: (info.file_size, sha256(archive.read(info))) for info in infos}

        manifest_path = Path(manifest_path) if manifest_path else zip_path.parent / 'manifest.json'
        manifest: dict = {}
        if not manifest_path.is_file():
            problems.append(f'no manifest at {manifest_path.name}; pass --manifest PATH')
        else:
            manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
            listed = {f['path']: (f['bytes'], f['sha256']) for f in manifest.get('files', [])}
            if manifest.get('version') != version:
                problems.append(f"manifest version {manifest.get('version')} but the archive is {version}")
            if manifest.get('archive_sha256') and manifest['archive_sha256'] != sha256(data):
                problems.append('the archive SHA-256 differs from manifest.json')
            for rel in sorted(set(listed) | set(actual)):
                if rel not in actual:
                    problems.append(f'{rel} is in the manifest but not in the archive')
                elif rel not in listed:
                    problems.append(f'{rel} is in the archive but not in the manifest')
                elif listed[rel] != actual[rel]:
                    problems.append(f'{rel} differs from the manifest')
        sums = zip_path.parent / 'SHA256SUMS'
        if sums.is_file():
            problems.extend(check_sums(sums, zip_path.parent))

        doctor: dict | None = None
        if run_doctor:
            with tempfile.TemporaryDirectory(prefix='storyforge-check-') as tmp:
                safe_extract(archive, Path(tmp) / 'x')
                script = Path(tmp) / 'x' / top / 'server' / 'storyforge.py'
                # The archive's doctor proves the payload; sound is information only, so it is not
                # made to wait on an installed AssetForge's provider sweep.
                env = {**os.environ, 'ASSETFORGE': 'storyforge-release-check-no-assetforge'}
                run = subprocess.run([python, '-I', str(script), 'doctor', '--json', '--port', str(free_port()),
                                      '--library', str(Path(tmp) / 'library')],
                                     capture_output=True, timeout=120, stdin=subprocess.DEVNULL, env=env)
                try:
                    report = json.loads(run.stdout.decode('utf-8'))
                except ValueError:
                    report = None
                if not isinstance(report, dict) or 'health' not in report:
                    problems.append(f"the archive's doctor gave no JSON report (exit {run.returncode}): "
                                    f"{run.stderr.decode('utf-8', 'replace').strip()[-200:]}")
                else:
                    groups = report['health']['groups']
                    doctor = {'exit': run.returncode, 'ok': report['ok'],
                              'groups': {name: group['ok'] for name, group in groups.items()},
                              'app_version': report.get('payload', {}).get('app_version')}
                    for name, group in groups.items():
                        for item in group['problems']:
                            problems.append(f"doctor [{name}] {item['message']}")
                    if doctor['app_version'] != version:
                        problems.append(f"doctor reports app version {doctor['app_version']}, archive is {version}")
    return {'ok': not problems, 'archive': zip_path.name, 'version': version, 'bytes': len(data),
            'sha256': sha256(data), 'files': len(actual), 'manifest': manifest_path.name if manifest else None,
            'doctor': doctor, 'problems': problems}


# --------------------------------------------------------------------------- CLI

def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    as_json = '--json' in argv
    mode = 'check' if '--check' in argv else 'build'

    def fail(message: str, code: int) -> int:
        if as_json:
            print(json.dumps({'ok': False, 'error': {'message': message, 'example': EXAMPLES[mode]}}))
        else:
            print(f'error: {message}\nexample: {EXAMPLES[mode]}', file=sys.stderr)
        return code

    parser = argparse.ArgumentParser(prog='build_release', description='Build or check the Story Forge release.')
    parser.add_argument('--out', help='output folder (default: build/)')
    parser.add_argument('--require-clean', action='store_true', help='refuse uncommitted payload changes')
    parser.add_argument('--check', nargs='?', const='', metavar='ZIP',
                        help='check an archive (default: the current version in --out)')
    parser.add_argument('--manifest', help='manifest.json to compare with (default: beside the zip)')
    parser.add_argument('--no-doctor', action='store_true', help="with --check, skip the archive's own doctor")
    parser.add_argument('--json', action='store_true', help='print one JSON object')
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:
        return 0 if exc.code == 0 else fail('bad arguments (see above)', 2)
    out = Path(args.out).resolve() if args.out else ROOT / 'build'
    try:
        if args.check is not None:
            target = Path(args.check) if args.check else None
            if target is None:
                text = (ROOT / 'VERSION').read_text(encoding='utf-8').strip()
                target = out / f'{NAME}-{text}.zip'
            report = check_archive(target, Path(args.manifest) if args.manifest else None, not args.no_doctor)
        else:
            report = build(ROOT, out, args.require_clean)
    except BuildError as exc:
        return fail(str(exc), 1)
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        return fail(f'{type(exc).__name__}: {exc}', 1)
    if as_json:
        print(json.dumps(report))
    elif args.check is not None:
        print(f"{report['archive']}: {'OK' if report['ok'] else 'FAILED'} - {report['files']} files, "
              f"sha256 {report['sha256']}")
        if report['doctor']:
            print('  doctor  ' + '  '.join(f"{g} {'ok' if v else 'FAIL'}" for g, v in report['doctor']['groups'].items()))
        for problem in report['problems']:
            print(f'  - {problem}')
    else:
        print(f"{report['archive']}: {report['files']} files, {report['bytes']} bytes, built twice, identical")
        print(f"  sha256  {report['sha256']}")
        print(f"  commit  {report['commit'][:12]}{' + uncommitted changes' if report['dirty'] else ''}")
        print(f"  out     {report['out']} (zip, manifest.json, SHA256SUMS)")
        if report['dirty_files']:
            print('  dirty   ' + ', '.join(report['dirty_files'][:8]))
        if report['untracked_not_shipped']:
            print('  not shipped (untracked): ' + ', '.join(report['untracked_not_shipped'][:8]))
        if report['pruned']:
            print('  pruned  ' + ', '.join(report['pruned']))
    return 0 if report['ok'] else 1


if __name__ == '__main__':
    sys.exit(main())
