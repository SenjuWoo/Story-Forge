# PLAN - Story Forge 0.1.0

Goal: a free, local-first, unrestricted story engine (prose, roleplay, visual novel, manga, living
world) that turns an idea or a picture into a story, with Sudowrite-class writing tools, living
images and an OLED-first interface. Contract: `docs/SPEC.md`.

| ID | Task | Status | Depends on | Verify | Evidence |
|----|------|--------|------------|--------|----------|
| T01 | Orient, research, live API probes | complete | - | file:docs/SPEC.md | probes recorded under Decisions |
| T02 | Spec: data model, core API, server, engine layer | complete | T01 | file:docs/SPEC.md | - |
| T03 | Built-in content: ratings, styles, genres, stacks, task prompts, visuals, sim rules, starters | complete | T02 | cmd:node --test tests/data.test.js | - |
| T04 | Core foundation (util, sse, llm, json, schema, store, cards, exporters) | pending | T02 | cmd:node --test tests/ | - |
| T05 | Local server and launchers | pending | T02 | cmd:python -I -m unittest discover -s tests/server -p "test_*.py" | - |
| T06 | Engine layer (settings, presets, prompt, context, memory, forge, write, play, vn, manga, images, sim, demo) | pending | T03, T04 | cmd:node --test tests/ | - |
| T07 | UI shell, component kit, themes, onboarding, library, settings | pending | T05, T06 | cmd:python tests/e2e/smoke.py | - |
| T08 | Forge + Write views (vertical slice) and a real-model run | pending | T07 | file:docs/EVIDENCE.md | - |
| T09 | Play, Visual Novel, Manga, Living World, Codex, Presets, Gallery views | pending | T08 | cmd:python tests/e2e/smoke.py | - |
| T10 | Living images engine, immersive reader, exports | pending | T07 | cmd:python tests/e2e/smoke.py | - |
| T11 | Docs (README, CHANGELOG, guides), version, licence | pending | T09, T10 | file:README.md | - |
| T12 | Independent verification, fixes, commit, tag v0.1.0 | pending | T11 | cmd:node --test tests/ && python -I -m unittest discover -s tests/server -p "test_*.py" | - |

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
