# STATE - Story Forge

- **Version**: 0.6.0 (owner `app/js/version.js`; `VERSION`, `package.json` and the top released
  `CHANGELOG.md` heading mirror it; move all with `python tools/bump.py <version>`)
- **Goal**: free, local-first, unrestricted story engine: prose, roleplay, visual novels, manga and
  a living-world simulation, from an idea or a picture. OLED-first. Contract: `docs/SPEC.md`.
- **Repository**: https://github.com/SenjuWoo/Story-Forge (public, MIT), branch `main`. CI:
  `.github/workflows/ci.yml` (three gates, four jobs, plus the `gate` job) and
  `.github/workflows/release-verify.yml` (rebuilds a release from its tag). CodeQL default setup
  and Dependabot (github-actions) are on.
- **Run**: `StoryForge.cmd` (double-click) or `python server/storyforge.py serve` -> http://localhost:7707/
- **Tests**: `python server/storyforge.py verify` runs the three gates as one table (`node --test
  tests/`, the server suite one process per test file, `python tests/e2e/smoke.py`). Counts: see
  `verify --json`.
- **Release**: the one path is the Releases section of `AGENTS.md`.
- **Logs**: `logs/storyforge.log` (server, rotates at about 1 MB). User data: `library/` (git-ignored).
- **Last known good**: tag and release `v0.6.0` @ `8feb84c` (CI, CodeQL and release-verify green;
  0 open alerts; release assets match `SHA256SUMS` and a local rebuild byte for byte).

## NEXT ACTION
- PLAN.md rows in order: T66 (Hermes look check, needs the GPU free), T68 (a first-load
  module failure seen once), T67 (the pre-0.5.0 library backup, owner's call).
- Not run for real: the list in `docs/EVIDENCE.md` ("Not run for real").

## Done
- 0.1.0-0.5.1: see `CHANGELOG.md` (and `git log`).
- 0.6.0 (released): `storyforge --help` shows every command, bounded `capabilities --json`
  with `--full`, usage errors carry `fix` and `next`, doctor names configured paths that are gone,
  verify runs the server suite one process per file, STATE/PLAN trimmed to current truth, README
  shots of Home and Chats retaken from the running app (headless Edge, offline demo).
- 2026-12-17 (no release, nothing shipped changed): `upstreams.json` brought level with the update
  watch: AssetForge 0.26.1 (doctor sound line `AssetForge ready 0.26.1`, sound and CLI server tests 55 OK) and ComfyUI 0.49.0 (source now `Comfy-Org/ComfyUI`) tested and recorded
  in `docs/AUDIO.md` and `docs/EVIDENCE.md`; the AssetForge stand-in in `tests/server/` answers in
  the 0.26 shape. `verify` pass.
- 2026-12-18 (no release, `AGENTS.md` is not in the release archive): learning loop in `AGENTS.md`
  (lesson-inbox judged on merits and closed with `lesson.py done`; findings for another owner go to
  that owner by `lesson.py drop <owner>`). AGENTS.md sits 1 byte under the 6144-byte cap
  `test_agent_contract_has_one_home_and_holds` enforces; that test and `consistency.test.js` pass.
- 2026-12-18 (no release, nothing shipped changed): AssetForge 0.26.2 tested (upstream change is
  its AGENTS.md learning loop only); doctor sound line `AssetForge ready 0.26.2`, sound and CLI
  server tests 55 OK; `upstreams.json` bumped.
- 2026-12-18 (no release, nothing shipped changed): AssetForge 0.27.0 tested (adds an audio-sfx
  tail check, WARN by default; `run_sfx` already accepts exit 0 and 5 and reads only the audio
  artifact). Live `run_sfx` through AssetForge 0.27.0 made a valid 1.25 s Vorbis take in 80 s;
  sound and CLI server tests 55 OK; `upstreams.json` bumped.

## Open items
- See PLAN.md.
- Headless Edge under `--virtual-time-budget` freezes CSS animations and animation frames: the
  self-test must run on timers.
- Known trade-off: when a provider does not report `length`, a final line of six or more words
  with no closing punctuation is treated as cut off and trimmed (at most 40% of the reply).
- Not run for real yet (listed in `docs/EVIDENCE.md`): the built-in ComfyUI graph on a real
  checkpoint, A1111, OpenRouter pictures and sign-in, a 20+ chapter story, soundscape by ear,
  Python 3.10 on Windows; from 0.3.0: face pass, picture to video, vision look check, embeddings
  recall, voice servers, sharper depth, microphone, first-run detection of a local text server.
- Free community models sometimes write their planning into a reply; the group reply instruction
  asks for the message alone, which reduces it and cannot rule it out.
- The SillyTavern folder search looks in the usual places only; elsewhere the path is pasted.
- VN scene outfits are stored but sprites are shared per character, so a scene does not yet
  repaint sprites per outfit.
- `v0.1.0` predates the reproducible build and cannot be release-verified.
- Demo-only screenshot states (`?demo=1&...&shot=<state>`, files `*-shot.js`, `manga-demo.js`)
  ship with the app on purpose: they are how a maintainer captures every view without a model.
- `lesson-inbox/` and `QUALITY.md` are local, git-excluded records (`.git/info/exclude`).
- Story Forge is a user app: no MCP bridge and no skill (the reverted 0.5.2 contract stays out).

## Dead ends
- An MCP bridge (`forge_mcp.py`) and an agent-contract version were tried for 0.5.2 and reset off
  `main`: the CLI plus `AGENTS.md` is the agent surface.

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
