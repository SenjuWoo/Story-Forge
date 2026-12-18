# Working on Story Forge

## Start here

1. Read `STATE.md`, then `PLAN.md`, then `lesson-inbox/`: weigh each on its merits, apply or reject,
   close it with the bundle's `lesson.py done`.
2. `python server/storyforge.py doctor` (health by cause, each problem with its fix) and
   `python server/storyforge.py capabilities` (what this version can do, read from the code).
3. `python server/storyforge.py route "<the request>"` names the view, the doc and the first step.

## Sources of truth

| What | Where |
| --- | --- |
| The contract | `docs/SPEC.md`; `docs/API.md`, `docs/API-WORLD.md` (engines), `docs/UI.md` (kit), `docs/SHELL.md` (frame, views, self-test), `docs/SERVER.md` (server, CLI) |
| Feature guides | `docs/CHAT.md`, `docs/MACROS.md`, `docs/IMAGES.md`, `docs/LIVING.md`, `docs/VOICE.md`, `docs/AUDIO.md`, `docs/SETUP.md`; real runs in `docs/EVIDENCE.md` |
| Version | `app/js/version.js` owns it. `VERSION`, `package.json` and the top released `CHANGELOG.md` heading mirror it (`## Unreleased` is renamed by the bump); move all with `python tools/bump.py <version>` |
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
6. What the next agent should not rediscover goes to its owner by `lesson.py drop <owner>`
   (`.` is Story Forge); a defect is one case, not the scope.

## Releases (the one path)

Nothing is pushed, tagged or published without the owner asking.

1. `python tools/bump.py <version>` (patch for fixes, minor when behaviour or the CLI changes) and
   fill in the `## <version>` section of `CHANGELOG.md`.
2. `python server/storyforge.py verify` must say `pass` with `release_ready: true`; commit on `main`.
3. `python tools/build_release.py --require-clean` (builds twice from tracked files, compares) and
   `python tools/build_release.py --check`; the zip, `SHA256SUMS` and `manifest.json` land in `build/`.
4. Push `main`; wait for CI and CodeQL green on that exact SHA and zero open alerts.
5. Tag `v<version>` on that SHA, push the tag, publish the GitHub release with the three files from
   `build/`. `release-verify.yml` rebuilds from the tag and must match byte for byte. Never move a
   published tag or replace a published asset: a mistake gets a new patch version.
6. End on this PC (no separate install: the `storyforge` shim on PATH runs this checkout):
   `storyforge --version` prints the new version and `storyforge doctor` says `Result: ready`.

## CLI (all with `--json`; exit codes in `docs/SERVER.md`)

`storyforge` is `StoryForge.cmd` on Windows, or `python server/storyforge.py` anywhere. `--help`
and `--version` never start the server; no command prompts.

| Command | Does |
| --- | --- |
| `doctor` | health split into `toolchain`, `payload`, `library`, `port`, a fix per problem; local servers; configured paths that are gone (warnings) |
| `capabilities` | commands, views, text and image routes, formats, local servers, read from the code; `--json` is a summary under 8 KB, `--full` gives every field |
| `route "<request>"` | the plan step: view and URL hash, the doc, the first step |
| `verify [--quick]` | the three gates, one verdict, a `failures` list |
| `version`, `--version` | the version |
| `serve` | the app on `http://localhost:7707/` (what `StoryForge.cmd` runs) |

A usage error under `--json` is one object on stdout, stderr empty, exit 2:
`{"ok": false, "error": {"code", "message", "example"}, "fix", "next"}` where `next` is the exact
command to run next.
