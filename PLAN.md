# PLAN - Story Forge 0.1.0

Goal: a free, local-first, unrestricted story engine (prose, roleplay, visual novel, manga, living
world) that turns an idea or a picture into a story, with Sudowrite-class writing tools, living
images and an OLED-first interface. Contract: `docs/SPEC.md`.

| ID | Task | Status | Depends on | Verify | Evidence |
|----|------|--------|------------|--------|----------|
| T01 | Orient, research, live API probes | complete | - | file:docs/SPEC.md | probes recorded under Decisions |
| T02 | Spec: data model, core API, server, engine layer, interface | complete | T01 | file:docs/SPEC.md | file:docs/SPEC.md @ b5077fd |
| T03 | Built-in content: ratings, styles, genres, stacks, task prompts, visuals, sim rules, starters | complete | T02 | cmd:node --test tests/data.test.js | cmd:node --test tests/ @ 0581870 exit=0 |
| T04 | Core foundation (util, sse, llm, json, schema, store, cards, exporters) | complete | T02 | cmd:node --test tests/ | cmd:node --test tests/ @ b5077fd exit=0 |
| T05 | Local server and launcher | complete | T02 | cmd:python -I -m unittest discover -s tests/server -p "test_*.py" | cmd:python -I -m unittest discover -s tests/server -p "test_*.py" @ 0581870 exit=0 (24 tests) |
| T06 | Engine layer (settings, presets, prompt, context, memory, forge, write, play, vn, manga, images, sim, demo) and the offline chain on every starter | complete | T03, T04 | cmd:node --test tests/ | cmd:node --test tests/ @ 0581870 exit=0 (330 pass) |
| T06a | Design system and component kit | complete | T02 | cmd:node --test tests/kit.test.js | cmd:node --test tests/ @ 47a571a exit=0 |
| T06b | Living images engine (WebGL parallax, particles, soundscape) | complete | T02 | cmd:node --test tests/living.test.js | cmd:node --test tests/ @ 89b2cb0 exit=0 |
| T06c | Real-model run of the engines (AI Horde, no key) and the fixes it forced | complete | T06 | file:docs/EVIDENCE.md | file:docs/EVIDENCE.md (run 2 @ 0581870: every stage done, 2/2 cast, 2/2 places); cmd:node --test tests/ @ 0581870 exit=0 |
| T07 | UI shell, onboarding, library, settings, self-test runner, browser smoke driver, shared pictures/sound module | complete | T05, T06 | cmd:python tests/e2e/smoke.py | cmd:python tests/e2e/smoke.py @ 16a29da exit=0 (16 steps); cmd:node --test tests/ @ 16a29da exit=0 (343 pass) |
| T08 | Forge + Write + Bible views, immersive reader (vertical slice) | complete | T07 | cmd:python tests/e2e/smoke.py | cmd:python tests/e2e/smoke.py @ 4c83686 exit=0 (76 steps) |
| T09 | Play, Visual Novel, Manga, Gallery, Living World, Codex, Presets views | complete | T07 | cmd:python tests/e2e/smoke.py | cmd:python tests/e2e/smoke.py @ 4c83686 exit=0 (76 steps); cmd:node --test tests/ @ 4c83686 exit=0 (422 pass) |
| T10 | Real-model run in the browser through the launcher | complete | T08 | file:docs/EVIDENCE.md | file:docs/EVIDENCE.md (forge, draft resume, write, continue, outline, play on AI Horde; four defects fixed @ 4c83686); cmd:node --test tests/field.test.js @ 4c83686 exit=0 |
| T11 | Docs (README, CHANGELOG, guides), version, licence | complete | T09, T10 | file:README.md | file:README.md, file:CHANGELOG.md, file:docs/EVIDENCE.md, file:LICENSE; version 0.1.0 in app/js/version.js and package.json |
| T12 | Independent verification, fixes, commit, tag v0.1.0 | complete | T11 | cmd:node --test tests/ && python -I -m unittest discover -s tests/server -p "test_*.py" && python tests/e2e/smoke.py | cmd:node --test tests/ @ 23d4930 exit=0 (427 pass); cmd:python -I -m unittest discover -s tests/server -p "test_*.py" @ 23d4930 exit=0 (24); cmd:python tests/e2e/smoke.py @ 23d4930 exit=0 (76 steps); verifier: FAIL @ fdfe030 (3 defects, 4 nits), fixed, PASS @ 23d4930 |
| T13 | Publish: public MIT repository, CI, alerts at zero, release v0.1.0 with the product zip | complete | T12 | cmd:gh run list --repo SenjuWoo/Story-Forge --limit 1 | CI run 47298182394 @ 4330fb8 success (4 jobs: Ubuntu Python 3.14 and 3.10, Windows Python 3.14, headless interface self-test); CodeQL @ 4330fb8: 0 open alerts (6 raised, fixed in code); Dependabot 0, secret scanning 0; release asset checked against its local SHA-256 |

## Decisions

- **Stack**: plain ES modules, HTML and CSS; no build, no runtime dependencies. Python standard
  library launcher. Reason: nothing to install, runs from a double-click, hosts as static files.
- **Free route**: AI Horde anonymous OpenAI-compatible endpoint is the default writer (probed
  2026-12-04: anonymous chat completion returned prose, CORS `*`, community roleplay models
  listed). OpenRouter is the recommended upgrade (probed: `/models` answers without a key, CORS `*`
  on chat completions, a free router id exists, 12 free models listed). Local OpenAI-compatible
  servers go through the launcher's proxy. An offline demo engine covers no-network use.
- **Not used**: Pollinations text (browser calls are Turnstile-gated; the app does not route
  around a bot check). Pollinations image URLs remain an anonymous image source.
- **Storage**: one primary store per deployment, no sync: disk library under the launcher,
  IndexedDB when hosted statically. Keys only in `localStorage`. Launcher pins port 7707.
- **Prompt control**: stacks of ordered blocks with positions (system, post-history, depth) and
  engine-filled slots; every built-in text is editable and overridable; SillyTavern presets,
  character cards (V1/V2/V3, PNG) and world info import and export.
- **Structured output**: one tolerant path (extract, repair, coerce, one retry) shared by forge,
  codex, visual novel, manga and the simulation.
- **Simulation**: deterministic core (seeded RNG, sim clock), one batched director call per tick,
  at most three model calls per tick, call cap, pause on rate limit, rules-only mode.
- **Default rating**: Unbound. It removes limits and adds nothing the story did not reach.
  Built-in adult presets keep one line: sexual content involves adults only.
- **Publication**: local Git only. A public repository is the owner's call at the end.

## Assumptions

- Users on the anonymous route accept slow, short generations; the engine chains short calls.
- Image providers without transparency are used; sprites are framed busts, not cut-outs.
- Browser: any current Chromium or Firefox. WebGL2 is used for living images with a 2D fallback.

## Risks

- Free community models produce weak JSON: mitigated by repair, coercion, retry and per-item calls.
- Anonymous endpoints change or rate-limit: providers are data, the model list is fetched live,
  and every failure names the next route (OpenRouter key, local server, offline demo).
- Scope is wide for one release: views are independent packages on a frozen engine API.
