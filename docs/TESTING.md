# Testing Story Forge

## The gates

Three suites, run from the repository root. All three must pass before anything is called done;
CI runs the same commands.

```
node --test tests/                                              # engine and interface logic
python -I -m unittest discover -s tests/server -p "test_*.py"   # local server, CLI, version, release
python tests/e2e/smoke.py                                       # the real interface in a headless browser
```

`python server/storyforge.py verify` runs the engine and server suites in parallel (the server
suite as one process per test file, reported as one row), then the browser smoke on its own (it
times real interface steps), and prints one table with one verdict:

```
python server/storyforge.py verify            # all three
python server/storyforge.py verify --quick    # skips the browser smoke, says so
python server/storyforge.py verify --json     # one JSON object; ends with a `failures` list
```

| Verdict | Exit | Meaning |
| --- | --- | --- |
| `pass` | 0 | every check that ran passed. With `--quick` the smoke was skipped by request, so it is not a release verdict (`release_ready: false`). |
| `fail` | 1 | a check failed; `failures` names each check with a one-line cause. |
| `incomplete` | 3 | a check could not run: no Node.js, no Edge or Chrome, or no `tests/` (a release archive ships without it). A skip is never a pass. |

Each suite isolates its own temp folders and ephemeral ports, so they can run side by side. The
smoke test starts its own server on a free port with a temporary library and stops only that
process.

## What each tier proves

Report each tier that was exercised and name the ones that were not. A lower tier passing is not
evidence for a higher one.

| Tier | How | Proves | Does not prove |
| --- | --- | --- | --- |
| Unit | `node --test tests/`, the server suite | engines, prompt building, parsers, exporters, store, the server's routes, proxy, CLI and release build behave as specified, offline, with fakes | that the interface renders, or that any real service answers |
| Headless interface | `python tests/e2e/smoke.py` (the in-app self-test) | the real app boots from the launcher, every view mounts, and the scripted user steps work end to end against the offline demo model | output quality of a real model, real network behaviour |
| Real model | a story run through AI Horde, OpenRouter or a local server, recorded in `docs/EVIDENCE.md` | the forge, writing and play chains survive real (slow, imperfect) model output | pictures |
| Real image backend | Pollinations, AI Horde, OpenRouter images, SwarmUI or AUTOMATIC1111 driven from the views | the picture paths, sizes and the proxy route for local backends | anything not listed in `docs/EVIDENCE.md` as run |

`docs/EVIDENCE.md` lists what has been run against real services and what has not.

## The in-app self-test

Open `http://localhost:7707/?selftest=1`. The app starts on an in-memory store with the offline
demo model (nothing is saved, no key is read), runs every step file in `app/js/ui/selftest/` and
writes the result as JSON into `<pre id="selftest-result">`. `tests/e2e/smoke.py` opens that page
in headless Edge or Chrome and reads the JSON:

```
python tests/e2e/smoke.py [--browser PATH] [--timeout 180] [--mode auto|dump|cdp] [--keep]
```

- `dump` uses `--virtual-time-budget --dump-dom` (fast); `cdp` drives the page in real time over
  the DevTools protocol; `auto` tries `dump` and falls back to `cdp`.
- `--keep` leaves the server running and prints the URL, to watch the steps in a normal browser.
- Exit 0 only when the self-test reports `ok`; 2 when no browser is found or the server does not
  start.

### Adding a self-test step

One step file per view lives in `app/js/ui/selftest/<view>.js`; `docs/SHELL.md` section 6 is the
contract (the helpers `go`, `click`, `type`, `waitFor`, `expect` and the rest are listed there).
In short:

1. Add an entry `{ name, async run(app, helpers) { ... } }` to the `steps` array exported by the
   view's file. A new view gets a new file, and its name goes into `STEP_FILES` in
   `app/js/ui/selftest.js` (that list sets the order; a missing file is reported as skipped).
2. Steps share one app and run in order, so start each step with `go(hash)` and create the data it
   needs. Fail with `expect(cond, 'what was expected')` so the summary names the cause.
3. Wait with `waitFor` and timers, never on `requestAnimationFrame` or `transitionend`: headless
   Edge under `--virtual-time-budget` freezes animations.
4. Run `python tests/e2e/smoke.py`; the `passed` count goes up by the steps you added.

## Writing tests

- `app/js/core/` is DOM-free and imported directly by `node --test`. Fixtures live in
  `tests/fixtures/`. No network: inject `fetchImpl`.
- Server tests are stdlib `unittest`, use temp folders and port 0, and never open a browser or
  touch the real library. `verify` is tested with an injected runner, so the suite never runs
  itself.
- A fix starts with a failing test beside the existing ones, lands in the shared function, and
  ends with the whole gate re-run.
- `tests/server/test_version.py` fails when a version mirror drifts; fix it with
  `python tools/bump.py <version>`, not by hand.
- `tests/server/test_release.py` builds a throwaway Git repository twice and checks identical
  bytes, the payload rule and the archive check. Its real-tree test is skipped until `VERSION` is
  tracked.

## What the suites cannot see

- The offline demo provider proves the engines agree with each other. It cannot show truncation,
  thin JSON, planning text in a reply or missing usage: run one real community-model pass per
  release, record it in `EVIDENCE.md`, and turn each field defect into a case in
  `tests/field.test.js`.
- A text, picture or voice route is done when one real answer came back through it. Until then it
  is listed under "Not run for real" in `EVIDENCE.md`.
- Browser checks by hand: a hash-only navigation never re-fetches modules, so change a query value
  (`/?r=2#/forge`). A phone layout needs device metrics over CDP (`smoke.py --mode cdp`), not a
  window size. A virtual time budget freezes animation frames, so self-test steps wait on timers.
- DOM `replaceChildren` and `append` print the word "null" for a null node: use the kit's `h()` and
  `clear()`, which skip it.
- README pictures are screenshots of real views with real art, taken through the `CDP` class of
  `tests/e2e/smoke.py` at 1440x900.
- Code that holds backslashes is written with an editor, not through a shell heredoc, which
  unescapes it once.

## Release checks

```
python tools/build_release.py --require-clean                   # builds build/StoryForge-<version>.zip twice, compares
python tools/build_release.py --check build/StoryForge-<version>.zip
```

The check validates the archive itself (one top folder, payload only, manifest and checksums) and
runs the archive's own `doctor --json` from a temp folder. A release is built from the clean,
tagged commit (`--require-clean`): the manifest records the commit and a dirty flag, so a build
with uncommitted changes can never match the rebuild. `.github/workflows/release-verify.yml`
rebuilds every published release from its tag and requires the published zip and manifest to be
byte-identical and `SHA256SUMS` to hold. That rebuild runs Python 3.14, so build the published
archive with Python 3.14 as well: another `zipfile` version may write different header fields.
CI's `gate` job builds twice on every push.
