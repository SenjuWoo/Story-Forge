# STATE - Story Forge

- **Version**: 0.5.1, released (`v0.5.1` @ `af3f7fe`; source of truth `VERSION`; mirrors moved by `python tools/bump.py <version>`)
- **Goal**: free, local-first, unrestricted story engine: prose, roleplay, visual novels, manga and
  a living-world simulation, from an idea or a picture. OLED-first. Contract: `docs/SPEC.md`.
- **Repository**: https://github.com/SenjuWoo/Story-Forge (public, MIT), branch `main`. CI:
  `.github/workflows/ci.yml` (three gates, four jobs, plus the `gate` job) and
  `.github/workflows/release-verify.yml` (rebuilds a release from its tag).
- **Run**: `StoryForge.cmd` (double-click) or `python server/storyforge.py serve` -> http://localhost:7707/
- **Tests**: `python server/storyforge.py verify` runs the three gates as one table:
  `node --test tests/` (745), `python -I -m unittest discover -s tests/server -p "test_*.py"` (109),
  `python tests/e2e/smoke.py` (112 interface steps in headless Edge or Chrome, offline demo).
- **Build**: `python tools/build_release.py --require-clean` then `--check` (Python 3.14; the zip,
  `SHA256SUMS` and `manifest.json` land in `build/`).
- **Logs**: `logs/storyforge.log` (server). User data: `library/` (git-ignored).
- **Last known good**: tag and release `v0.5.1` @ `af3f7fe` (CI, CodeQL and release-verify green;
  0 open alerts; release assets match `SHA256SUMS`). Previous: tag and release `v0.5.0` @ `9cae63d`.

## NEXT ACTION
- 0.5.0 in progress (owner's full-audit request, 2026-12-08): work PLAN.md rows T52-T65 in order.
  Baseline @ 2b69565: verify pass 745 / 109 / 112 in 98 s. Library backup:
  `artifacts/backups/library-pre-0.5.0.zip`. Nothing is pushed or released without the owner's word.
  Done @ 781dd85: T52-T57 (gates 752 / 112 / 113 green). Done @ a3d8984: T58 regex scripts, T59 Quick Reply import (gates 766 / 112 / 114 green). Done @ 2b23b47: T60 thoughts/times/token meter; QR sets also in the Characters library; CHANGELOG Unreleased written. Done @ dcfbc8b: T61 second opinion (critic role, quick checks, quoted-span model check, badge/sheet, Fix with notes, auto-fix once, Local forges in Settings > Models, forge preset via PATH shim; gates 776 / 112 / 116). Done @ da426e0: T62 Chats view, rail Chat/Story/World, Home groups. Done @ 4782ac5/6aa30b4: T63 custom CSS; T64 Backroom critic 6/6 (fixes: sheet facts, quote pairs, look-check image order, loading state); Hermes look check NOT RUN (shared GPU). Done @ 0f119f7: one tap and search past the 40-chat index cap. T65: version 0.5.0, verify @ 0f119f7 pass (783 / 113 / 118, release_ready), tag v0.5.0, local reproducible build. Released 2026-12-08: pushed, CI + CodeQL green @ 9cae63d, GitHub release with zip/SHA256SUMS/manifest, release-verify green, downloaded assets match SHA256SUMS, 0 open alerts. Next: T66 Hermes look check when the card is free.
- Left from 0.4.0: new README screenshots (Home, Play with a living scene).
- Not run for real: picture reading with a vision model (none installed), a live model writing
  RPG turns, sound cues and scene beats, Living + clips (no video model), Stable Audio Open (no
  checkpoint).
- In order of value: run what 0.3.0 only tested against stand-in servers (list in
  `docs/EVIDENCE.md`, "Not run for real"): a voice server, a video model, the face pass, recall by
  embeddings, a local text server on first run.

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

- 0.3.0 (owner's request: what SillyTavern does, easier and more immersive; worlds at every
  scale; living pictures; one-click setup; look consistency):
  - Lore engine, SillyTavern macros, recall and data bank, card prompt fields (`docs/MACROS.md`).
  - Chat and group chat with every message action, notes, personas, quick replies, slash
    commands, chat files, Stage layout (`docs/CHAT.md`).
  - Worlds: house to world, nested places, factions and crowds, Watch / Live in it / Play god,
    several worlds per story, checkpoints and rewind, two new starters (`docs/API-WORLD.md`).
  - Look lock: identity and outfits, LoRA and negative per character, reference sheet, look
    check with repaint, place variants, living frames, video route (`docs/IMAGES.md`).
  - Living people: talking portraits in three tiers, face marks, voices per character, voice
    servers, speech input (`docs/LIVING.md`, `docs/VOICE.md`).
  - One-screen first run, Setup status, "Bring my SillyTavern" (`docs/SETUP.md`).
  - Real runs recorded in `docs/EVIDENCE.md` ("Chat, worlds and living people on real services").

- 0.4.0-0.4.3:
  - 0.4.0: Home modes (Chat, Group chat, Adventure, Write, Simulate on one screen), picture
    fidelity, WooJuice presets everywhere, RPG mode with hot-seat co-op, company scale and the
    leader role, generated sound (ACE-Step music, AssetForge effects), living scenes
    (wallpaper-style sky/water/lamp regions, scene beats from replies, no GPU) and optional clips.
    First CI run of the merged work caught three CI-only failures (company tick budget, a zombie
    grandchild read as alive, the beats self-test expecting a strike on a hidden page) and one
    code-scanning ReDoS in the sound-cue caps regex; all fixed before the tag.
  - 0.4.1: tooltips flip below / edge-align when they would leave the window or a clipping panel
    (`app/js/ui/tip-place.js`, `tests/tip-place.test.js`; checked in the browser on the World toolbar).
  - 0.4.2: an empty or thin world forges people and places from its premise/title before it starts
    (`core/sim-fill.js`, `ui/world-fill.js`, `tests/sim-fill.test.js`); parallax damped at depth
    edges (no tearing); auto scene pictures default to "scene" plus one when a scene has none
    (`ui/views/play.js`, `data/play.js`).
  - 0.4.3: the Simulate sheet's button names the forge step (concept, each person, each place)
    while a new world is built.
  - Real runs for 0.4.0: ACE-Step 10 s / 30 s through the launcher (8.4 s / 9.2 s), AssetForge
    2 s effect (83.8 s cold); living scenes checked in the browser on a drawn night lake and the
    starter scene art (harbour, saltmarsh, lighthouse, canal: sky and water right; throne hall,
    crypt, cottage: no false sky).

- 0.4.4:
  - Per-mode preset lanes: writing, chat/group chat, adventure and voice calls each carry their own
    stack, sampler and style (`settings.chat*` / `play*` / `callSamplerId`, in Bible > "Chat, play
    and voice"). The stack lanes existed since 0.4.0 but had no picker; the sampler and style were
    single project-wide picks. Null = lane built-in (stacks) or same as writing (samplers/styles),
    so pre-0.4.4 projects behave identically. Built-in `woojuice-chat` / `woojuice-speech` samplers
    carry the curated JSON values (temperature 1, top-p 0.95, reasoning effort low / medium);
    samplers gain a reasoning-effort setting (OpenRouter `reasoning.effort`, flat elsewhere;
    SillyTavern imports keep it). The chat stack's style slot ships disabled and speaks the chat
    lane's style when turned on. `tests/mode-presets.test.js`; verify PASS @ `4edb3aa`
    (730 / 109 / 111; one flaky server-test rerun, green standalone and on the full rerun).
    Pushed on the owner's word: CI, CodeQL and release-verify green on `5c32dff`; release
    published with zip, `SHA256SUMS` and manifest byte-identical to the tag rebuild.

- 0.4.5:
  - Home Characters shelf: every cast entry across worlds in one section separate from
    "Your worlds" (`libraryCharacters`, personas/disabled out, 24-card cap with full total);
    cards open the Codex card or start a chat in the character's world.
  - SillyTavern import rework: characters (with linked lorebooks and personas) land in one
    hidden Characters library project (`ext.libraryKind='characters'`, excluded from the worlds
    grid via the index mirror); lorebooks, groups, chats and backgrounds go to the one world
    project with playable copies (`ensureCopy`). The per-character choice is gone and the old
    option now lands in the library, so re-imports cannot dupe characters into stories. The
    owner's 24 per-character stories were merged into the library on this PC (dupes in
    `library/.trash`, backup kept outside the library).
  - Worlds grid mass delete: Select mode with check circles, one confirmation, bulk delete.
  - Server `st_root` descends one level into plain child folders, so a launcher folder
    wrapping the install (SillyTavern-Launcher/SillyTavern) scans by pasted path.
    Pushed on the owner's word: CI, CodeQL and release-verify green on `4ae343b`; release
    published, zip byte-identical to the tag rebuild; 0 open alerts.

- 0.4.6:
  - Task lanes (`presetLane`): `rpg.*`, `sim.*` and `vn.*` tasks resolve their own stack, sampler
    and style beside the session lanes, picked in Bible > "Presets by mode" (section renamed).
    New built-ins from WooJuice V12.1 discipline: the `rpg` stack (party sheets and dice are the
    truth, outcomes stick) and the `worldsim` stack (events dramatised exactly), plus
    `woojuice-rpg` / `woojuice-vn` / `woojuice-sim` samplers. An explicitly set lane sampler
    overrides a JSON task's built-in temperatures while its ceilings stand; unset lanes keep the
    task's tuned values. Personas documented in `docs/CHAT.md` (Play > Personas > New persona;
    Codex Player character). Pushed on the owner's word: CI, CodeQL and release-verify green on
    `6cddec5`; release published, zip byte-identical to the tag rebuild; 0 open alerts.

- 0.4.7:
  - Settings parity with SillyTavern presets (audited against WooJuice V12.1): preset
    `max_tokens` now sets the reply cap and `max_context` caps the call context (Settings budget
    slider reaches 1M); seed, verbosity and logit bias carried by imports and sent when set.
    Empty/reasoning-only completions retry once at double the cap instead of failing blank.
    Deliberately not carried: model tool-calling, `n` > 1, per-source model fields (DECISIONS).
    Pushed on the owner's word: CI, CodeQL and release-verify green on `96c54e8`; release
    published, zip byte-identical to the tag rebuild; 0 open alerts.

- 0.4.8:
  - Empty-reply retry floored at 8192 tokens (prose, text and JSON correction paths) so reasoning
    models (owner's Nemotron writer) stop starving at passage-length caps; built-in WooJuice
    chat/speech/RPG samplers carry max_tokens 8192/6000/8192. VN advance at the last written line
    now generates the next segment (was: focus the continue box and stall).
  - Visual novel is a full preset lane: built-in `visual-novel` stack sent with `vn.*` calls
    (text blocks, Style slot in the VN lane style, custom directive), `vnStackId`/`vnStyleId`/
    `vnSamplerId`/`contextVn` in Bible > Presets by mode.
  - Settings organised by mode and synced: Settings defaults carry every lane's stack/sampler/
    style/context for new stories (inherited at creation); Bible carries the same lanes per
    story; per-mode context sizes (`contextWrite/Chat/Play/Rpg/Sim/Vn`) win over preset
    max_context under the global budget. Presets "Use for new stories" covers stacks/samplers;
    ST import report offers one-click chat/writing assignment. Locally, the imported WooJuice
    sampler was assigned to the chat lane (Characters story + new-story default).
    Pushed on the owner's word: CI, CodeQL and release-verify green on `c6445d1`; release
    published, zip byte-identical to the tag rebuild; 0 open alerts.

- 0.4.9 (full-audit fixes):
  - Stopping a group turn mid-flight now wipes the whole turn (player message, landed replies,
    lore timers/vars snapshot, no summary) and rethrows — resending starts clean, matching
    single-chat and RPG rollback. Other cancel paths audited clean (Write ghost preview, manga
    page on success only, codex entries on success, Forge explicit Keep/Discard).
  - Visual novel starts with one character from its own tab: scene manager "With a character"
    menu and the empty state's "Scene with …" (`sceneWithCharacter`), mirroring Play.
    Pushed on the owner's word: CI, CodeQL and release-verify green on `4316ffb`; 0 open alerts.

- 0.4.10 (preset-synced formatting):
  - `formatProfileOf(stack)` derives WooJuice/GM/generic from the chosen stack's lock text;
    Do/Say rendering, history, summaries, recall and RPG lines follow it (WooJuice: bare plain
    speech + asterisked actions; GM/generic unchanged).
  - Fix-format takes its rules from the stack's own lock block; impersonate defers to the chat
    format lock instead of hardcoding internet-RP style.
    Pushed on the owner's word: CI, CodeQL and release-verify green on `0fdd0ac`; 0 open alerts.

- 0.4.11 (say-quoting fix):
  - History builders now pass the real preset registry, so a user-imported chat stack (his
    WooJuice V12.1) resolves for Do/Say formatting in history too — previously the built-ins-only
    fallback registry could not resolve it and prior Say lines rendered quoted.
  - `sessionHistory` falls back to the built-in chat profile for unknown custom ids.
    Pushed on the owner's word: CI, CodeQL and release-verify green on `15f9536`; 0 open alerts.
    (One docs-only commit in between hit a flaky sound-timeout server test on CI; re-run green.)

- 0.4.12 (bubble display sync):
  - Player Say bubbles render through `sayBubbleText` with the resolved stack profile: bare
    plain dialogue under WooJuice locks, quoted otherwise — display now matches prompt/history.
    Pushed on the owner's word: CI, CodeQL and release-verify green on `0da67ec`; 0 open alerts.

## Open items
- See PLAN.md rows that are not `complete`.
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
- A dialog opened in one view stays open when the address changes underneath it.
- The SillyTavern folder search looks in the usual places only; elsewhere the path is pasted.
- VN scene outfits are stored but sprites are shared per character, so a scene does not yet
  repaint sprites per outfit.
- `v0.1.0` predates the reproducible build and cannot be release-verified.
- Demo-only screenshot states (`?demo=1&...&shot=<state>`, files `*-shot.js`, `manga-demo.js`)
  ship with the app on purpose: they are how a maintainer captures every view without a model.
- `lesson-inbox/` is a local, git-excluded inbox. Read it before the next change.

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
