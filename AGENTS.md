# Working on Story Forge

## Start here

1. Read `STATE.md` first, then `PLAN.md`, then any file in `lesson-inbox/` (one finding per file; fold
   in what holds, then delete it).
2. `python server/storyforge.py doctor` (health by cause, each problem with its fix) and
   `python server/storyforge.py capabilities` (what this version can do, read from the code).
3. `python server/storyforge.py route "<the request>"` names the view, the doc and the first step.

## Sources of truth

| What | Where |
| --- | --- |
| The contract | `docs/SPEC.md`; references `docs/API.md`, `docs/API-WORLD.md` (engines), `docs/UI.md` (component kit), `docs/SHELL.md` (app frame, views, self-test), `docs/SERVER.md` (server and CLI) |
| Feature guides | `docs/CHAT.md` (chat, group chat, the SillyTavern table), `docs/MACROS.md`, `docs/IMAGES.md` (routes and look lock), `docs/LIVING.md`, `docs/VOICE.md`, `docs/AUDIO.md` (scene music, sound effects, animated scenes), `docs/SETUP.md` (first run and SillyTavern import); real runs in `docs/EVIDENCE.md` |
| Version | `app/js/version.js` owns it. `VERSION`, `package.json` and the top released `CHANGELOG.md` heading mirror it (work in progress goes under `## Unreleased`, which the bump renames); move all with `python tools/bump.py <version>` (a test fails on drift) |
| Views | `TOP_VIEWS` / `PROJECT_VIEWS` in `app/js/ui/router.js`, one module each in `app/js/ui/views/` |
| Text and image routes | `PROVIDER_TEMPLATES` in `app/js/core/llm-providers.js`, `IMAGE_PROVIDERS` in `app/js/core/images-providers.js` |
| Prompt text | `app/js/data/` |
| Policy choices | `DECISIONS.md`; progress in `STATE.md`; plan in `PLAN.md`; owner record `WORKSPACE_OWNERSHIP.md` |
| Security model | `SECURITY.md` |

## Where the logic lives

- `app/js/core/`: engines, prompt building, providers, store, exporters. DOM-free, runs in Node.
- `app/js/ui/`: the shell, the kit and the views. UI never builds prompts.
- `app/js/data/`: built-in prompts, presets, styles, starters. Code imports it and never copies it.
- `server/storyforge.py`: one stdlib file: static server, disk library, proxy, and the CLI.
- `tools/`: `bump.py` (version), `build_release.py` (reproducible archive and its check).
- `tests/`: `*.test.js` (Node), `tests/server/` (unittest), `tests/e2e/smoke.py` (headless browser).

## Rules

- One source tree, local Git, a tag per release. No version-copy folders.
- No runtime dependencies, no build step, no CDN, no bundled model ids as requirements. The server
  is Python 3.10+ standard library only (CI runs 3.10 and 3.14); no new Node packages.
- `app/js/core/` is DOM-free and tested with `node --test tests/`. UI never builds prompts.
- Prompt text lives in `app/js/data/`. Code imports it and never copies it. Every built-in
  directive stays user-editable; built-in adult presets keep the adults-only line.
- Keys never reach projects, exports, the disk library or logs.
- The server binds `127.0.0.1` only. Never stop processes by name or pattern: a test or tool that
  starts a server records its PID and stops only that one, on port 0.
- `.cmd` and `.ps1` are CRLF, everything else LF (`.gitattributes`); the release build refuses a
  file that does not match.
- Public files name no person, machine path, drive letter or email; the public author is SenjuWoo.

## The loop

1. Route the request, read the doc it names, find the shared function to change.
2. A fix starts with a failing test beside the existing ones and lands in the shared function.
3. While iterating: `python server/storyforge.py verify --quick` (engine and server suites).
4. Before calling anything done, the gates, all three:
   - `node --test tests/`
   - `python -I -m unittest discover -s tests/server -p "test_*.py"`
   - `python tests/e2e/smoke.py`

   `python server/storyforge.py verify` runs the three as one table; a skipped check (no Node, no
   browser) is `incomplete`, never a pass. `docs/TESTING.md` explains the evidence tiers.
5. Update `STATE.md` at every milestone and `CHANGELOG.md` with every user-visible change.
6. A lesson for the next maintainer: the bundle's `lesson.py drop .` (one file per finding, lands in `lesson-inbox/`).

## Releases

`python tools/bump.py <version>`, fill in the changelog section, run `verify`, commit, tag
`v<version>`, then `python tools/build_release.py --require-clean` (builds the archive twice from
tracked files and compares) and `python tools/build_release.py --check`. Publish all three files
from `build/`: the zip, `SHA256SUMS` and `manifest.json`; `release-verify.yml` rebuilds the release
from its tag and fails unless the zip and the manifest are byte-identical. Nothing is pushed or published without the owner asking.

## CLI (all with `--json`; exit codes in `docs/SERVER.md`)

| Command | Does |
| --- | --- |
| `doctor` | health split into `toolchain`, `payload`, `library`, `port`, a fix per problem; local servers incl. ComfyUI |
| `capabilities` | commands, views, text and image routes, formats, local servers, read from the code |
| `route "<request>"` | view and URL hash, the doc, the first step |
| `verify [--quick]` | the three gates, one verdict, a `failures` list |
| `version`, `--version` | the version |
| `serve` | the app on `http://localhost:7707/` (what `StoryForge.cmd` runs) |
