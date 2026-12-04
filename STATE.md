# STATE - Story Forge

- **Version**: 0.1.0 in progress (source of truth `app/js/version.js`)
- **Goal**: free, local-first, unrestricted story engine: prose, roleplay, visual novels, manga and
  a living-world simulation, from an idea or a picture. OLED-first. Contract: `docs/SPEC.md`.
- **Repository**: local Git, branch `main`, no remote (publication is the owner's decision).
- **Run**: `StoryForge.cmd` (double-click) or `python server/storyforge.py serve` -> http://localhost:7707/
- **Tests**: `node --test tests/` and `python -I -m unittest discover -s tests/server -p "test_*.py"`
- **Logs**: `logs/storyforge.log` (server). User data: `library/` (git-ignored).
- **Last known good**: none yet.

## NEXT ACTION
- Follow `PLAN.md` in order. T01-T03 are complete; T04 (core foundation) and T05 (server) are being
  built; then T06 (engine layer) against `docs/SPEC.md` section 6 and the data in `app/js/data/`.

## Done
- Spec (`docs/SPEC.md`), plan, ownership record, repository skeleton.
- Built-in content: 5 ratings, 10 styles, 16 genres, 4 prompt stacks, 36 task prompts, art styles,
  manga layouts, living-image presets, simulation rules, 3 starter worlds.

## Open items
- See PLAN.md rows with status `pending`.

## Research already done (do not redo)
- 2026-12-04 probes: OpenRouter `/api/v1/models` unauthenticated (468 models, 12 `:free`,
  `openrouter/free` router, `top_provider.is_moderated`, `architecture.input_modalities`); CORS `*`
  on chat completions; OAuth PKCE documents `localhost` callbacks. AI Horde: anonymous key
  `0000000000`, OpenAI-compatible `https://oai.aihorde.net/v1` (non-streamed completions),
  native `https://aihorde.net/api/v2`, CORS `*`. Pollinations: legacy image URL works without a
  key; text is Turnstile-gated for browser origins; the new `gen.pollinations.ai` API needs a key.
- Card formats: V2 `chara` and V3 `ccv3` PNG text chunks (base64 JSON); SillyTavern world info
  `{entries: {uid: {...}}}`.
