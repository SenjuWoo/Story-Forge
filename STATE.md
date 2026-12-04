# STATE - Story Forge

- **Version**: 0.2.0 (source of truth `VERSION`; mirrors moved by `python tools/bump.py <version>`)
- **Goal**: free, local-first, unrestricted story engine: prose, roleplay, visual novels, manga and
  a living-world simulation, from an idea or a picture. OLED-first. Contract: `docs/SPEC.md`.
- **Repository**: https://github.com/SenjuWoo/Story-Forge (public, MIT), branch `main`. CI:
  `.github/workflows/ci.yml` (three gates, four jobs, plus the `gate` job) and
  `.github/workflows/release-verify.yml` (rebuilds a release from its tag).
- **Run**: `StoryForge.cmd` (double-click) or `python server/storyforge.py serve` -> http://localhost:7707/
- **Tests**: `python server/storyforge.py verify` runs the three gates as one table:
  `node --test tests/` (466), `python -I -m unittest discover -s tests/server -p "test_*.py"` (71),
  `python tests/e2e/smoke.py` (77 interface steps in headless Edge or Chrome, offline demo).
- **Build**: `python tools/build_release.py --require-clean` then `--check` (Python 3.14; the zip,
  `SHA256SUMS` and `manifest.json` land in `build/`).
- **Logs**: `logs/storyforge.log` (server). User data: `library/` (git-ignored).
- **Last known good**: tag and release `v0.2.0` at `3293fe0` (CI, CodeQL and release-verify green; 0 open alerts;
  release assets match `SHA256SUMS`).

## NEXT ACTION
- 0.2.0 is released. 0.3.0 is being built: PLAN.md rows T30-T36 (wave 1: T30 lore, T31 worlds, T32
  look lock; wave 2: T33 chat, T34 living people, T35 setup; then T36 real runs and release).
- 0.3.0 (owner's request): everything SillyTavern does, easier and more immersive: chat and group
  chat, world simulation at house / city / country / world scale with the player inside or
  outside and god tools on or off, still pictures brought to life, one-click setup, and more
  systems that keep a character looking the same on Anima and other local picture models. The
  breakdown goes into PLAN.md before the first package starts.

## Done
- 0.1.0: spec, built-in content, core and engines, launcher, design system, living images, shell,
  all ten views, real-model runs on AI Horde, public repository and release.
- 0.2.0:
  - Image engine v2 (`docs/IMAGES.md`): SwarmUI, ComfyUI (built-in graphs and the user's own
    workflow), A1111, AI Horde, OpenRouter, Pollinations; model families and prompt dialects with
    an automatic profile; painting from a portrait; cut-out sprites; Settings > Pictures with a
    model list, a search for local servers and a test picture.
  - Forge standard: `doctor` by cause, `capabilities`, `route`, `verify`; `VERSION` and
    `tools/bump.py`; reproducible release; `SECURITY.md`, `DECISIONS.md`, `docs/TESTING.md`,
    `docs/UPDATING.md`.
  - Starter art for the three starter worlds in `app/assets/starters/` (cover, cast, cut-out
    sprites, places), applied when a starter opens.
  - Consistency tests (`tests/consistency.test.js`): documents against the code, one seed and
    verbatim visual tags per character in every picture.
  - Real run in the app on SwarmUI + Anima (`docs/EVIDENCE.md`): test picture, portrait, ten
    expression sprites, a visual novel scene, a manga page; the defects it found are fixed.
  - README to the forge standard with real screenshots (`docs/presentation/`).

## Open items
- See PLAN.md rows that are not `complete`.
- Headless Edge under `--virtual-time-budget` freezes CSS animations and animation frames: the
  self-test must run on timers.
- Known trade-off: when a provider does not report `length`, a final line of six or more words
  with no closing punctuation is treated as cut off and trimmed (at most 40% of the reply).
- Not run for real yet (listed in `docs/EVIDENCE.md`): the built-in ComfyUI graph on a real
  checkpoint, A1111, OpenRouter pictures and sign-in, a 20+ chapter story, soundscape by ear,
  Python 3.10 on Windows.
- The launcher has no endpoint that probes local servers; the app probes known ports through the
  proxy.
- `v0.1.0` predates the reproducible build and cannot be release-verified.
- Demo-only screenshot states (`?demo=1&...&shot=<state>`, files `*-shot.js`, `manga-demo.js`)
  ship with the app on purpose: they are how a maintainer captures every view without a model.
- `lessons/` is a local inbox. Read it before the next change.

## Research already done (do not redo)
- 2026-12-04 probes: OpenRouter `/api/v1/models` unauthenticated (468 models, 12 `:free`,
  `openrouter/free` router, `top_provider.is_moderated`, `architecture.input_modalities`); CORS `*`
  on chat completions; OAuth PKCE documents `localhost` callbacks. AI Horde: anonymous key
  `0000000000`, OpenAI-compatible `https://oai.aihorde.net/v1` (non-streamed completions),
  native `https://aihorde.net/api/v2`, CORS `*`. Pollinations: legacy image URL works without a
  key; text is Turnstile-gated for browser origins; the new `gen.pollinations.ai` API needs a key.
- Card formats: V2 `chara` and V3 `ccv3` PNG text chunks (base64 JSON); SillyTavern world info
  `{entries: {uid: {...}}}`.
- Local pictures: SwarmUI `/API/GenerateText2Image` needs a session id and a model; background
  removal is the `removebackground` parameter; Anima wants tags with the character first and
  reads "comic panel" as a grid of panels.
