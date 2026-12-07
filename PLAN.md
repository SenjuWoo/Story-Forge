# PLAN - Story Forge

Goal: a free, local-first, unrestricted story engine (prose, roleplay, visual novel, manga, living
world) that turns an idea or a picture into a story, with Sudowrite-class writing tools, living
images and an OLED-first interface. Contract: `docs/SPEC.md`. Policy choices: `DECISIONS.md`.

## 0.1.0 (released, tag `v0.1.0`)

| ID | Task | Status | Depends on | Verify | Evidence |
|----|------|--------|------------|--------|----------|
| T01 | Orient, research, live API probes | complete | - | file:docs/SPEC.md | probes recorded in DECISIONS.md |
| T02 | Spec: data model, core API, server, engine layer, interface | complete | T01 | file:docs/SPEC.md | file:docs/SPEC.md @ b5077fd |
| T03 | Built-in content: ratings, styles, genres, stacks, task prompts, visuals, sim rules, starters | complete | T02 | cmd:node --test tests/data.test.js | cmd:node --test tests/ @ 0581870 exit=0 |
| T04 | Core foundation (util, sse, llm, json, schema, store, cards, exporters) | complete | T02 | cmd:node --test tests/ | cmd:node --test tests/ @ b5077fd exit=0 |
| T05 | Local server and launcher | complete | T02 | cmd:python -I -m unittest discover -s tests/server -p "test_*.py" | @ 0581870 exit=0 (24 tests) |
| T06 | Engine layer and the offline chain on every starter | complete | T03, T04 | cmd:node --test tests/ | @ 0581870 exit=0 (330 pass) |
| T06a | Design system and component kit | complete | T02 | cmd:node --test tests/kit.test.js | @ 47a571a exit=0 |
| T06b | Living images engine (WebGL parallax, particles, soundscape) | complete | T02 | cmd:node --test tests/living.test.js | @ 89b2cb0 exit=0 |
| T06c | Real-model run of the engines (AI Horde, no key) and the fixes it forced | complete | T06 | file:docs/EVIDENCE.md | run 2 @ 0581870 |
| T07 | UI shell, onboarding, library, settings, self-test runner, browser smoke driver | complete | T05, T06 | cmd:python tests/e2e/smoke.py | @ 16a29da exit=0 |
| T08 | Forge + Write + Bible views, immersive reader | complete | T07 | cmd:python tests/e2e/smoke.py | @ 4c83686 exit=0 (76 steps) |
| T09 | Play, Visual Novel, Manga, Gallery, Living World, Codex, Presets views | complete | T07 | cmd:python tests/e2e/smoke.py | @ 4c83686 exit=0 (76 steps, 422 engine tests) |
| T10 | Real-model run in the browser through the launcher | complete | T08 | file:docs/EVIDENCE.md | four defects fixed @ 4c83686 |
| T11 | Docs, version, licence | complete | T09, T10 | file:README.md | version 0.1.0 |
| T12 | Independent verification, fixes, commit, tag v0.1.0 | complete | T11 | the three gates | @ 23d4930 exit=0 (427 / 24 / 76); verifier FAIL @ fdfe030, fixed, PASS @ 23d4930 |
| T13 | Publish: public MIT repository, CI, alerts at zero, release v0.1.0 | complete | T12 | cmd:gh run list --repo SenjuWoo/Story-Forge --limit 1 | CI 47298182394 @ 4330fb8 success; 0 open alerts; asset SHA-256 checked |

## 0.2.0: pictures that work on a local GPU, the forge standard, a repository that shows the product

| ID | Task | Status | Depends on | Verify | Evidence |
|----|------|--------|------------|--------|----------|
| T20 | Image engine v2: SwarmUI, ComfyUI (built-in graphs and the user's workflow), A1111, Horde, OpenRouter, Pollinations; model families and prompt dialects; painting from a portrait; cut-out sprites; picture settings with model list, server search and a test picture | complete | T13 | cmd:node --test tests/ | cmd:node --test tests/ @ 4934e45 exit=0 (466 pass) |
| T21 | Forge standard: `doctor` by cause, `capabilities`, `route`, `verify`, `VERSION` + `tools/bump.py`, reproducible release (`tools/build_release.py`, `release-verify.yml`), `SECURITY.md`, `DECISIONS.md`, `docs/TESTING.md`, `docs/UPDATING.md` | complete | T13 | cmd:python server/storyforge.py verify --json | cmd:python server/storyforge.py verify --json @ 4934e45 exit=0 (verdict pass, release_ready true) |
| T22 | Starter art: cover, cast portraits, cut-out sprites and places for the three starter worlds, shipped in `app/assets/starters/` and applied when a starter opens | complete | T20 | cmd:node --test tests/starter-art.test.js | cmd:node --test tests/ @ 4934e45 exit=0 (44 files checked by tests/starter-art.test.js) |
| T23 | Consistency: one seed and verbatim visual tags per character across portrait, expressions and manga panels; automatic model profile; panel requests carry the place; documents checked against the code | complete | T20 | cmd:node --test tests/consistency.test.js | cmd:node --test tests/ @ 4934e45 exit=0 (tests/consistency.test.js, tests/images-review.test.js) |
| T24 | Real run in the app on a local GPU (SwarmUI + Anima): test picture, portrait, ten expression sprites, visual novel scene, manga page; defects fixed | complete | T20, T22 | file:docs/EVIDENCE.md | file:docs/EVIDENCE.md ("Pictures on a local GPU, inside the app") |
| T25 | Presentation: README to the forge standard with real screenshots, hero, social preview; changelog; spec amendments | complete | T22, T24 | cmd:node --test tests/consistency.test.js | cmd:node --test tests/ @ 4934e45 exit=0; file:README.md, file:docs/presentation/ |
| T26 | Independent verification, fixes, commit, CI and alerts on the commit, reproducible release `v0.2.0` | complete | T20-T25 | cmd:python server/storyforge.py verify --json | gates @ 4934e45 exit=0 (466 / 71 / 77); verifier: FAIL @ 56e4570 (8 defects), fixed @ 4934e45; CI, alerts and release recorded in STATE.md; shipped as tag v0.2.0 @ 3293fe0 |

## 0.3.0: chat and group chat, worlds at every scale, living pictures, one-click setup

Owner's request: everything SillyTavern does, easier and more immersive; any still picture brought
to life; set up in one click; as many systems as it takes to keep a character looking the same on
Anima and other local picture models; chat, group chat, or a simulated house, city, country or
world, with the player inside or outside it and god powers on or off.

Measured gaps (SillyTavern 1.19.1 against Story Forge 0.2.0): no branch, checkpoint, hide,
impersonate, quick reply or chat file import/export; one speaker per turn in a group; alternate
greetings and the card's own system prompt, post-history instruction and depth prompt kept but
never used; lore without secondary keys, probability, recursion, per-entry depth or position,
sticky, cooldown or groups; no recall beyond summaries; a flat map with one clock and named
characters only; pictures breathe but no face blinks or talks; browser voice only, no speech
input; no LoRA, face pass, outfit, per-character negative, reference sheet or look check.

Packages share no files inside a wave; shared registries (`core/schema.js`, `data/tasks.js`,
`data/index.js`) take additive edits only. README, CHANGELOG, STATE and PLAN belong to the
maintainer session.

| ID | Wave | Package | Files it owns | Status | Verify | Evidence |
|----|------|---------|---------------|--------|--------|----------|
| T30 | 1 | Lore engine and prompt fidelity: activation with secondary keys and logic, probability, recursion, per-entry scan depth, position (before or after the cast, at depth, with the note), sticky, cooldown, delay, groups, case and whole-word switches, budget; SillyTavern world info and card fields mapped onto it both ways; the card's system prompt, post-history instruction and depth prompt used; the SillyTavern macro set (names, time, dice, picks, variables, last message); recall of old messages and attached files by keyword score, by embeddings when the text server offers them; codex editor "Advanced" section in plain words | `core/lore.js`, `core/macros.js`, `core/recall.js`, `core/prompt*.js`, `core/cards*.js`, `core/memory.js`, `ui/codex-*.js` | done | cmd:node --test tests/ | cmd:node --test tests/ @ e789758 exit=0 |
| T31 | 1 | Worlds at every scale: house, town, city, country, world presets; nested places that the simulation walks (rooms in a house, districts in a city, regions in a country) with travel time; a clock per scale (minutes to seasons); factions and crowds as actors with resources, stances and events; player modes: watcher, one of them (a body in the world, a turn each tick), god (every tool) or hands-off; several worlds per project; a house starter and a country starter | `core/sim*.js`, `data/simrules.js`, `ui/views/world.js`, `ui/world-*.js`, `css/view-world.css` | done | cmd:node --test tests/ | cmd:node --test tests/ @ e789758 exit=0 |
| T32 | 1 | Look lock for pictures: identity tags split from outfit tags, named outfits, per-character negative and LoRA with weight on every local route, identity tags weighted and their opposites pushed into the negative, a face pass where the server has one, a reference sheet (turnaround) painted once and used as the source for every later picture, places painted from their own picture at other hours, a look check after each picture (colour signature against the portrait, and a vision model when the writer has eyes) with automatic repaint, frames for living sprites (eyes closed, mouth open) from the portrait, a picture-to-video route where the server has a video model | `core/images*.js`, `core/look.js`, `data/visuals.js`, `ui/codex-media.js`, `ui/settings-pictures.js`, `ui/gallery-viewer.js` | done | cmd:node --test tests/ ; real run on SwarmUI + Anima | cmd:node --test tests/ @ e789758 exit=0 ; real runs in docs/EVIDENCE.md |
| T33 | 2 | Chat and group chat: every member replies as itself; who speaks next by natural order, list, pool or the player's pick, with talkativeness, mute, auto-play and self-reply; message actions: edit with history, delete one, swipe anywhere, regenerate, continue, write for me, branch, checkpoint, hide from the model; greetings as swipes; note for this chat (place, depth, every N turns); chats grouped by character; chat file import and export (SillyTavern JSONL, text); quick replies and a small set of slash commands; expression sprite, background and picture chosen automatically as the chat goes | `core/play*.js`, `core/chat-io.js`, `ui/views/play.js`, `ui/play-*.js`, `css/view-play.css` | done | cmd:python tests/e2e/smoke.py | cmd:python tests/e2e/smoke.py @ e789758 exit=0 |
| T34 | 2 | Living people: blink, breathe and talk on any portrait (painted frames blended where they differ; without frames, eye and mouth points found or placed by hand and warped), mouth driven by the voice, in Play, the visual novel and the world; voices per character; voice servers (any OpenAI-compatible speech endpoint) beside the browser voice; speech input; "Bring this picture to life" on any gallery picture | `ui/living*.js`, `ui/talking.js`, `core/voice.js`, `ui/vn-stage.js`, `ui/settings-ui.js` | done | cmd:python tests/e2e/smoke.py | cmd:python tests/e2e/smoke.py @ e789758 exit=0 |
| T35 | 2 | One-click setup: the launcher finds every local text, picture and voice server and the app configures the best one, picks a model and proves it with a test line and a test picture; first run is one screen; "Bring my SillyTavern" imports characters, lorebooks, personas, chats and presets from a SillyTavern folder; plain-language names with the technical word in the hint | `server/storyforge.py`, `ui/views/onboarding.js`, `ui/settings-models.js`, `ui/setup.js`, `core/st-import.js` | done | cmd:python server/storyforge.py verify | cmd:python server/storyforge.py verify @ e789758 exit=0 |
| T36 | 3 | Real runs (group chat on a real model, a house and a country simulated, look lock on SwarmUI + Anima, a talking portrait, the SillyTavern import on a real folder), docs, version 0.3.0, independent verification, CI and alerts, reproducible release | all | done | cmd:python server/storyforge.py verify --json | cmd:python server/storyforge.py verify --json @ e789758 exit=0 ; real runs in docs/EVIDENCE.md |

## 0.4.x (released, tags v0.4.0-v0.4.3)

| ID | Task | Status | Depends on | Verify | Evidence |
|----|------|--------|------------|--------|----------|
| T40 | Home modes on one screen (Chat, Group chat, Adventure, Write, Simulate), picture fidelity, WooJuice presets everywhere, RPG mode with hot-seat co-op, company scale and the leader role, generated sound (ACE-Step music, AssetForge effects), living scenes and optional clips | complete | T36 | cmd:python -I server/storyforge.py verify | CI and release-verify green @ f54f80e (723 / 109 / 111); assets match SHA256SUMS; real runs in STATE.md Done |
| T41 | Tooltip flip/edge-align (0.4.1), empty-world forge + parallax damping at depth edges + auto scene pictures (0.4.2), Simulate button names the forge step (0.4.3) | complete | T40 | cmd:node --test tests/ | CI green @ f54f80e; tags v0.4.1, v0.4.2, v0.4.3 |
| T42 | Per-mode presets (0.4.4): writing, chat, adventure and voice-call lanes each carry their own stack, sampler and style (`chat/playCall*` settings, `resolveSamplerId`/`resolveStyleId`); WooJuice chat/speech samplers from the curated JSONs (temperature 1, top-p 0.95, reasoning effort low/medium); Bible pickers per lane; null = lane default / same as writing | complete | T41 | cmd:python server/storyforge.py verify | cmd:python server/storyforge.py verify @ 4edb3aa exit=0 (730 / 109 / 111); tests/mode-presets.test.js; pushed, CI + release-verify green, release v0.4.4 published |
| T43 | Home Characters shelf (0.4.5): every cast entry across worlds on one shelf separate from "Your worlds" (`libraryCharacters` in ui/views/home.js, personas/disabled out, capped cards with full total); SillyTavern imports surface as characters however shaped | complete | T42 | cmd:python server/storyforge.py verify | cmd:python server/storyforge.py verify @ a64d44c exit=0 (731 / 109 / 112) |
| T44 | ST import rework (0.4.5): characters to a hidden Characters library project (`ext.libraryKind`, never stories; legacy per-character ignored), world project gets lorebooks/personas/groups/chats/backgrounds + playable copies via `ensureCopy`; Home grid hides library projects (`visibleWorlds` + index mirror) and gains mass-select delete; server `st_root` descends one level (launcher folders) | complete | T43 | cmd:python server/storyforge.py verify | cmd:python server/storyforge.py verify @ a64d44c exit=0 (731 / 109 / 112); local migration: 24 dupes merged to Characters library prj_p8h3a1uplvlx, dupes trashed, backup in scratch sf-dupes-backup-20261207 |
| T45 | Task lanes (0.4.6): `presetLane` gives rpg/sim/vn their own stack/sampler/style resolution; built-in `rpg` + `worldsim` stacks and `woojuice-rpg/vn/sim` samplers from WooJuice V12.1; explicit lane sampler overrides JSON task temperatures (ceilings stand); Bible "Presets by mode" pickers; personas how-to documented | complete | T44 | cmd:python server/storyforge.py verify | cmd:python server/storyforge.py verify @ 6863389 exit=0 (737 / 109 / 112) |
| T46 | Settings parity (0.4.7): preset max_tokens + max_context honoured (WooJuice 40000/1048576), seed/verbosity/logit_bias carried + editor, context budget slider to 1M, empty-reply retry at double cap | complete | T45 | cmd:python server/storyforge.py verify | cmd:python server/storyforge.py verify @ 6d31383 exit=0 (740 / 109 / 112) |
| T47 | Settings organisation + VN lane + reasoning headroom (0.4.8): per-mode defaults in Settings inherited by new stories, per-mode context sizes (story setting > preset > model > budget), visual-novel stack/style/sampler/context lane sent with script calls, empty retry floored at 8192 (prose + JSON), VN advance-at-end generates, ST import report assigns chat/writing in one click | complete | T46 | cmd:python server/storyforge.py verify | cmd:python server/storyforge.py verify @ 6e2ec81 exit=0 (742 / 109 / 112) |
| T48 | Audit fixes (0.4.9): group-chat stop rolls back the whole turn (messages + lore snapshot, no summary); VN character-first start (`sceneWithCharacter`, scene manager + empty state); cancel paths audited across Play/Write/Forge/Codex/Manga/World/VN | complete | T47 | cmd:python server/storyforge.py verify | cmd:python server/storyforge.py verify @ fc91784 exit=0 (743 / 109 / 112) |
| T49 | Preset-synced formatting (0.4.10): `formatProfileOf` derives WooJuice/GM/generic from the chosen stack's lock text; Do/Say rendering, history, summaries, recall and RPG lines follow it; Fix-format takes the stack's lock text; impersonate defers to the chat format | complete | T48 | cmd:python server/storyforge.py verify | cmd:python server/storyforge.py verify @ cd0c27f exit=0 (744 / 109 / 112) |
| T50 | Say-quoting fix (0.4.11): all core `sessionHistory` call sites pass the real preset registry so user-imported chat stacks resolve for formatting; built-in chat fallback for unknown custom ids in default registries; custom-stack playTurn regression test | complete | T49 | cmd:python server/storyforge.py verify | cmd:python server/storyforge.py verify @ 3b869cf exit=0 (745 / 109 / 112) |
| T51 | Bubble display sync (0.4.12): player Say bubbles render via `sayBubbleText` with the resolved stack profile (WooJuice bare, else quoted) instead of always wrapping quotes | complete | T50 | cmd:python server/storyforge.py verify | cmd:python server/storyforge.py verify @ 78cd390 exit=0 (745 / 109 / 112) |

## Assumptions

- Users on the anonymous route accept slow, short generations; the engine chains short calls.
- A picture service without background removal gives framed busts; SwarmUI gives cut-outs.
- Browser: any current Chromium or Firefox. WebGL2 is used for living images with a 2D fallback.

## Risks

- Free community models produce weak JSON: mitigated by repair, coercion, retry and per-item calls.
- Anonymous endpoints change or rate-limit: providers are data, the model list is fetched live,
  and every failure names the next route (OpenRouter key, local server, offline demo).
- Local picture servers differ by version: every route has a recorded real run or is listed as
  not run in `docs/EVIDENCE.md`.
