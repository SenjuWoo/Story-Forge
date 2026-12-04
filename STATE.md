# STATE - Story Forge

- **Version**: 0.1.0 in progress (source of truth `app/js/version.js`)
- **Goal**: free, local-first, unrestricted story engine: prose, roleplay, visual novels, manga and
  a living-world simulation, from an idea or a picture. OLED-first. Contract: `docs/SPEC.md`.
- **Repository**: local Git, branch `main`, no remote (publication is the owner's decision).
- **Run**: `StoryForge.cmd` (double-click) or `python server/storyforge.py serve` -> http://localhost:7707/
- **Tests**: `node --test tests/` and `python -I -m unittest discover -s tests/server -p "test_*.py"`
- **Logs**: `logs/storyforge.log` (server). User data: `library/` (git-ignored).
- **Last known good**: commit `16a29da` (the app opens: Home, onboarding, Settings; no story views yet).

## NEXT ACTION
- Five view packages are being built against `docs/SHELL.md`, each in its own files
  (`app/js/ui/views/<name>.js`, helpers `<name>-*.js`, `app/css/view-<name>.css`,
  `app/js/ui/selftest/<name>.js`): Forge + Write + Bible; Play + Visual Novel; Manga + Gallery;
  World; Codex + Presets. When each lands: run `node --test tests/` and
  `python tests/e2e/smoke.py`, look at it in a browser, fix, commit. Then the full smoke run with
  every step file, a real-model run in the browser, README, verifier pass, tag `v0.1.0`.

## Done
- Spec (`docs/SPEC.md`), plan, ownership record, repository skeleton.
- Built-in content: 5 ratings, 10 styles, 16 genres, 4 prompt stacks, 36 task prompts, art styles,
  manga layouts, living-image presets, simulation rules, 3 starter worlds.
- Core and engines in `app/js/core/` (reference: `docs/API.md`, `docs/API-WORLD.md`), 330 tests,
  including the whole chain offline on every starter (`tests/offline-run.test.js`).
- Local server and single launcher (`docs/SERVER.md`), 24 tests.
- Design system and kit (`docs/UI.md`, `app/kit-demo.html`); living images (`docs/LIVING.md`,
  `app/living-demo.html`).
- App shell (`docs/SHELL.md`): page, rail, top bar, routing, Home, onboarding, Settings, model
  switch, context inspector, command palette, self-test (`?selftest=1`) and its headless driver
  `tests/e2e/smoke.py`; shared pictures and sound for views (`app/js/ui/media.js`).
- Real model, no key: a forge and a continuation ran through AI Horde from Node; its defects are
  fixed and covered by `tests/field.test.js`.

## Open items
- See PLAN.md rows that are not `complete`.
- Headless Edge under `--virtual-time-budget` freezes CSS animations and animation frames: the
  self-test must run on timers.

## Research already done (do not redo)
- 2026-12-04 probes: OpenRouter `/api/v1/models` unauthenticated (468 models, 12 `:free`,
  `openrouter/free` router, `top_provider.is_moderated`, `architecture.input_modalities`); CORS `*`
  on chat completions; OAuth PKCE documents `localhost` callbacks. AI Horde: anonymous key
  `0000000000`, OpenAI-compatible `https://oai.aihorde.net/v1` (non-streamed completions),
  native `https://aihorde.net/api/v2`, CORS `*`. Pollinations: legacy image URL works without a
  key; text is Turnstile-gated for browser origins; the new `gen.pollinations.ai` API needs a key.
- Card formats: V2 `chara` and V3 `ccv3` PNG text chunks (base64 JSON); SillyTavern world info
  `{entries: {uid: {...}}}`.
