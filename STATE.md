# STATE - Story Forge

- **Version**: 0.1.0 (source of truth `app/js/version.js`), tag `v0.1.0`
- **Goal**: free, local-first, unrestricted story engine: prose, roleplay, visual novels, manga and
  a living-world simulation, from an idea or a picture. OLED-first. Contract: `docs/SPEC.md`.
- **Repository**: https://github.com/SenjuWoo/Story-Forge (public, MIT), branch `main`. CI: `.github/workflows/ci.yml`
  runs the three gates on every push.
- **Run**: `StoryForge.cmd` (double-click) or `python server/storyforge.py serve` -> http://localhost:7707/
- **Tests**: `node --test tests/` (427), `python -I -m unittest discover -s tests/server -p "test_*.py"` (24),
  `python tests/e2e/smoke.py` (76 interface steps in headless Edge or Chrome, offline demo)
- **Logs**: `logs/storyforge.log` (server). User data: `library/` (git-ignored).
- **Last known good**: tag `v0.1.0` (code at `23d4930`: all ten views, every gate exit 0, real-model browser run recorded, verifier PASS).

## NEXT ACTION
- 0.1.0 is published: tag and release `v0.1.0` on GitHub. After a push, check CI and the open
  Dependabot, code-scanning and secret-scanning alerts in the same turn.
- Next work, in order of value: run the image providers from inside the views against real
  services; OpenRouter sign-in round trip with a real account; a second real-model pass on a
  long story (20+ chapters) to exercise memory and summaries.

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
- All ten views against `docs/SHELL.md`: Forge, Write (with the immersive reader), Story bible,
  Play, Visual novel, Manga, World, Codex, Presets, Gallery; each with a self-test step file in
  `app/js/ui/selftest/`.
- Real model in the browser through the launcher (`docs/EVIDENCE.md`): forge with a mid-run
  close and resume from the saved draft, write, continue, outline, play. Four more field defects
  fixed and covered.

## Open items
- See PLAN.md rows that are not `complete`.
- Headless Edge under `--virtual-time-budget` freezes CSS animations and animation frames: the
  self-test must run on timers.
- Known trade-off: when a provider does not report `length`, a final line of six or more words
  with no closing punctuation is treated as cut off and trimmed (at most 40% of the reply).
- Not run for real yet (listed in `docs/EVIDENCE.md`): image providers inside the views,
  OpenRouter sign-in, soundscape by ear.
- Demo-only screenshot states (`?demo=1&...&shot=<state>`, files `*-shot.js`, `manga-demo.js`)
  ship with the app on purpose: they are how a maintainer captures every view without a model.
- `lessons/` is a local inbox (not committed). On this machine it holds four findings from the
  0.1.0 build; read them before the next change.

## Research already done (do not redo)
- 2026-12-04 probes: OpenRouter `/api/v1/models` unauthenticated (468 models, 12 `:free`,
  `openrouter/free` router, `top_provider.is_moderated`, `architecture.input_modalities`); CORS `*`
  on chat completions; OAuth PKCE documents `localhost` callbacks. AI Horde: anonymous key
  `0000000000`, OpenAI-compatible `https://oai.aihorde.net/v1` (non-streamed completions),
  native `https://aihorde.net/api/v2`, CORS `*`. Pollinations: legacy image URL works without a
  key; text is Turnstile-gated for browser origins; the new `gen.pollinations.ai` API needs a key.
- Card formats: V2 `chara` and V3 `ccv3` PNG text chunks (base64 JSON); SillyTavern world info
  `{entries: {uid: {...}}}`.
