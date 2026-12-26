"""A stand-in for the AssetForge CLI (tests/server/test_sound.py). It records every argument list it
gets in the folder FAKE_AF_LOG (one JSON file each) and answers like `assetforge` 0.26 does:

  --version                 'assetforge 0.26.0'
  providers --json          {"schema": 1, "providers": [{"id": "audio-sfx", "available": <FAKE_AF_READY != '0'>, ...}], "full": false}
                            FAKE_AF_SLOW_PROVIDERS=<seconds> sleeps first (a full provider sweep)
  init --json .             writes assetforge.json in the current folder
  run --json audio-sfx ...  FAKE_AF_MODE: ok (default) | exit5 | fail | hang
                            ok/exit5 write assets/<asset>/audio/cue.ogg and print {"job", "asset"}
                            hang starts a grandchild that sleeps, writes its PID to FAKE_AF_CHILD, sleeps
"""
import json
import os
import subprocess
import sys
import time
from pathlib import Path

args = sys.argv[1:]
log = os.environ.get('FAKE_AF_LOG')
if log:
    # One file per call: the launcher runs two probes at once, and appends would interleave.
    Path(log).mkdir(parents=True, exist_ok=True)
    (Path(log) / f'{time.time_ns()}-{os.getpid()}.json').write_text(json.dumps({
        'argv': args, 'cwd': os.getcwd(),
        'waits': [os.environ.get(k) for k in ('ASSETFORGE_AUDIO_GPU_WAIT', 'ASSETFORGE_GPU_MEMORY_WAIT')]}), encoding='utf-8')

if args[:1] == ['--version']:
    print('assetforge 0.26.0')
    sys.exit(0)
if args[:1] == ['providers']:
    time.sleep(float(os.environ.get('FAKE_AF_SLOW_PROVIDERS') or 0))
    print(json.dumps({'schema': 1, 'providers': [{'id': 'audio-sfx', 'available': os.environ.get('FAKE_AF_READY', '1') != '0',
                                                 'version': '2.9.1+cu128', 'path': None}], 'full': False}))
    sys.exit(0)
if args[:1] == ['init']:
    Path('assetforge.json').write_text('{"name": "fake"}', encoding='utf-8')
    print(json.dumps({'ok': True}))
    sys.exit(0)
if args[:1] == ['run']:
    mode = os.environ.get('FAKE_AF_MODE', 'ok')
    asset = args[args.index('--asset') + 1]
    prompts_arg = args[args.index('--input') + 1]
    prompts = json.loads(Path(prompts_arg.split('=', 1)[1]).read_text(encoding='utf-8'))
    if mode == 'hang':
        child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(120)'])
        Path(os.environ['FAKE_AF_CHILD']).write_text(str(child.pid), encoding='utf-8')
        time.sleep(120)
        sys.exit(0)
    if mode == 'fail':
        print(json.dumps({'schema': 1, 'error': {'code': 6, 'kind': 'run', 'message': 'GPU busy at C:\\Users\\someone\\models\\x.bin'},
                      'fix': 'see the job log', 'next': 'assetforge status --last --json'}))
        sys.exit(6)
    out = Path('assets') / asset / 'audio'
    out.mkdir(parents=True, exist_ok=True)
    (out / 'cue.ogg').write_bytes(b'OggS\x00\x02fake-' + json.dumps(prompts).encode('utf-8'))
    print(json.dumps({'job': {'id': 'j1'}, 'asset': {'artifacts': [{'role': 'audio', 'path': f'assets/{asset}/audio/cue.ogg'}]}}))
    sys.exit(5 if mode == 'exit5' else 0)
print('unknown command', file=sys.stderr)
sys.exit(2)
