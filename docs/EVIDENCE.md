# Evidence

What was run for real, and what it showed. Test suites are listed in `STATE.md`; this file records
the runs a test suite cannot stand in for.

## Real model, no key: forge and continue through AI Horde

- **When**: 2026-12-04. **Route**: the default first-run settings (writer role = AI Horde, anonymous
  key, model left on auto so the engine picks from the live community list). Nothing was
  configured by hand.
- **Driven from**: Node, calling `forgeProject` and `continueStory` from `app/js/core/` directly
  (the same functions the interface calls).
- **Input**: the premise "A night-shift locksmith is hired to open a door that was never locked.",
  genre horror, 2 characters, 2 places, 4 beats, then one continuation with the direction "The
  door opens by itself."

### Run 1 (before the fixes)

Finished in 191 s, 7 model calls. It worked end to end, and it showed three defects:

| Seen | Cause | Fix |
|------|-------|-----|
| 1 of 2 characters, 0 of 2 places | The concept JSON hit its 900-token cap and was repaired with what had arrived | The forge invents missing people and places one call each; concept, lore and outline get 1500 / 1300 / 1500 tokens |
| The opening ended on "But the door was shut" and the continuation began by repeating it | Prose cut off at the length limit was stored as it came | Prose still cut off after the automatic continuations is trimmed to its last whole sentence; an echo of the previous text is dropped from new prose |
| Token statistics stayed at 0 | AI Horde reports no usage | Usage is estimated when a provider reports none (`usage.estimated`) |

Regression tests: `tests/field.test.js`.

### Run 2 (after the fixes, commit `0581870`)

Finished in 261 s, 8 model calls, every stage `done`:

| Stage | Result | Model that answered | Time |
|-------|--------|---------------------|------|
| concept | "The Keyhole Seam" | Qwen/Qwen3.8-Flash-Next | 60 s |
| characters | 2 of 2 (protagonist aged 34, antagonist aged 61) | Qwen3.8-Flash-Next, then G4-MeroMero-26B | 44 s + 15 s |
| places | 2 of 2 | Qwen3.8-Flash-Next | 13 s + 26 s |
| outline | 4 beats | Qwen3.8-Flash-Next | 64 s |
| opening | 342 words, ends on a whole sentence | Qwen3.8-Flash-Next | 26 s |
| continue | 157 words, follows the direction, no repeated line | Qwen3.8-Flash-Next | 11 s |

Estimated usage: 15,666 prompt tokens and 6,446 completion tokens. Cost: 0.

The continuation, as stored:

> The handle turned on its own. Not a rattle, not a draft. A slow, deliberate rotation, as if a
> hand with no fingers gripped it from the other side and decided, on its own schedule, that she
> was permitted in. The door swung inward. The room beyond was wallpapered in yellow roses. A
> chair sat facing the wall. The carpet was clean. Everything was ordinary.

What this proves: a new user with no account and no key gets a complete story bible and prose
from the default route in about four minutes. What it does not prove: speed on a busy day (the
queue is shared and community-run). The browser path is recorded next.

## Real model, no key: the whole path in a browser

- **When**: 2026-12-04. **Route**: the launcher (`python server/storyforge.py serve`) with a fresh
  library folder, first-run settings (AI Horde, anonymous, model on auto), driven by hand through
  the interface in a Chromium browser pane.
- **Forge, interrupted**: "A lighthouse keeper on a drowned coast finds a woman washed ashore who
  claims the light is a lock, not a warning.", 2 characters, 2 places, 4 beats. The browser pane
  closed mid-forge, after the places stage. The story was already in the library folder (the
  forge saves a draft after every finished stage; the server log shows three saves): title,
  logline, 2 characters, 2 places. Reopened from Home, it went straight to Write.
- **Write**: *Begin from the premise* wrote a 150-word opening in under 30 s; *Continue* with the
  steer "He sees a body in the surf below." added 132 words that follow it. *Sketch an outline*
  returned 8 beats with summaries in one call.
- **Forge, complete**: "Two rival perfumers in a canal city are hired by the same widow to
  recreate the scent of her dead husband." Every stage finished (concept 8 s, characters 66 s,
  places 21 s, lore 15 s, outline 11 s, opening about 30 s); the app opened the story bible with
  "The Sillage of Decay", 2 of 2 characters, 2 of 2 places, 4 lore entries and a 222-word opening.
  8 model calls, about 11.8k prompt and 6.0k completion tokens, cost 0.
- **Play**: an adventure session opened in the lantern room with both characters; one *Do* turn
  ("I grab the deluge valve and ask Kaelen what the light is keeping out.") was answered in
  character in under 30 s.
- **Keys**: neither story file in the library contains a key or an authorisation header.

Defects this run showed, fixed in commit `4c83686`, tightened after an independent review (which
found the first version of the trimming and unwrapping too eager) and covered by
`tests/field.test.js`:

| Seen | Cause | Fix |
|------|-------|-----|
| The outline stage stored 1 beat of 4, titled like the story | The model answered `{"title": "...", "beats": [...]}`; an object where a list was expected became a one-item list | Shape coercion takes the list out of a wrapping object; an outline with fewer than half the beats asked for (or titles only) is asked for once more and the fuller answer is kept |
| A continuation ended on "the surf churned the body into smaller pieces" with no full stop | The reply stopped mid-sentence and was stored untrimmed. Its finish reason was not recorded; a direct probe of the same endpoint returned `length` for a capped reply, so the worker's report for this one is unknown | Punctuated prose that stops mid-sentence is trimmed to its last whole sentence whatever the reported reason; verse, lists, scene breaks and finished closing lines are left alone |
| The narrator wrote "the back of Your neck" | A player who gave no name was sent to the model as a person called "You" | The persona block now says the reader is unnamed and addressed as "you" |
| Screen readers would announce "false" for every labelled option of a segmented control | `aria-label` was set from a boolean | Fixed in the kit |

After the fixes, on the same model route: a new play session opened with "The Soul-Quartz screams
at a frequency that splits your molars. You stand pinned against the western porthole", and the
outline call returned 8 full beats.

## Pictures on a local GPU, inside the app (0.2.0)

Local SwarmUI with an Anima model on an RTX 4080 SUPER, reached through the launcher proxy; the
writer was AI Horde with no key. The provider-level runs (Node, `generateImage`) are tabled in
[`IMAGES.md`](IMAGES.md).

| Step | Result |
|---|---|
| Settings > Pictures > Test, SwarmUI, no model chosen, profile Automatic | 0.1.0: refused with "No model input given". 0.2.0: 512 px picture in about 5 s; the model was picked from the server's list and the Anima profile from its name |
| Open a starter world | Cover, four portraits, four cut-out sprites and six places are in the Codex, the Gallery and on the Home card with no model call |
| Codex > Sprites > Paint missing, on a starter character | Ten expression sprites, 768x1024, about 80 s in total, each painted from the bundled portrait at strength 0.55 with the character's seed. Same face, hair, freckles and clothes in all ten; ten different expressions (`docs/presentation/consistency.jpg`) |
| Visual novel > Adapt "Chapter 1" | AI Horde wrote the scene; the stage showed the pub background and the cut-out sprite of the speaker |
| Manga > Make a page from the current chapter, then Paint all panels | AI Horde scripted a four-panel page; SwarmUI painted the four panels in under a minute |

Defects this run found and fixed:

| Seen | Fix |
|---|---|
| A portrait with its own background stood on the visual novel stage as a hard rectangle | Sprites are cut out by SwarmUI; the starters ship cut-out sprites; an opaque picture gets faded edges |
| With the profile on Automatic an Anima model was sampled with the server's defaults and came out flat | Automatic reads the model's family and applies the matching profile |
| A manga panel scripted as "six reactions" was painted as a grid of unrelated faces, and the pub changed between panels | Panel requests carry the place the page names, go through the provider's prompt dialect, drop the "comic panel" tag and rule out grids and lettering |
| Home cards showed the cover letter on top of a cover picture | The letter is hidden when a picture is there |

## Chat, worlds and living people on real services (0.3.0)

Run in a browser through the launcher, engine functions called on the page's own context. Words:
AI Horde, no key. Pictures: SwarmUI with an Anima model on an RTX 4080 SUPER.

| What | Result |
|---|---|
| Group chat, three members of a starter world, "Natural" order | The chat opened with the first member's greeting without a model call. A line addressed to one member was answered by that member in their own message (12 s); "continue" gave the next member's message (26 s); "make this one speak" gave the third member's (12 s); *Write for me* drafted the player's next line in the first person (17 s). |
| A house on rules alone, 300 ticks | 0.2 s. 551 feed lines: acts, moves, conversations. |
| A country on rules alone, 300 ticks | 0.5 s. Four factions spent, raided, bribed, spread rumours and sued for peace while named people talked and travelled; the feed stayed at its cap of 2000 lines. |
| A house with the model directing, 2 ticks | 62 s for both ticks through the free queue. Each housemate got a specific, in-character moment and a line of dialogue. |
| Live in it, a house | Walked from the house to the café, where "Talk to" offered the housemate who was there. One spoken line was answered by him in character, and the same tick gave the rest of the house their own moments (31 s through the free queue). |
| Play god | Weather changed with a feed line; a checkpoint, one more tick, then rewind returned the world to the checkpoint. |
| Blink and talk frames from a portrait | Painted in the same seed from the portrait; the look check scored both 0.97 against it. A hair-colour change on the same seed scored 0.73 and was reported as a miss. |
| Outfit change | At strength 0.75 half the old outfit stayed; 0.85 gave the new outfit with the same face and hair, so 0.85 is the shipped value. |
| Reference sheet | Three-quarter and profile views painted from the portrait came out right; full body and back are painted fresh from the seed and identity tags, because painting from a face portrait could not turn the figure. |
| Talking portraits | The 12 illustrated starter characters blink with both eyes and move their mouths on portrait and cut-out sprite, checked on zoomed captures in headless Edge. |
| First run | The launcher found SwarmUI and its ComfyUI backend, chose SwarmUI with its loaded model, and a test picture came back in 11.6 s. |
| SillyTavern import, a real library, read-only | 24 character cards, 1 lorebook, 4 chats, presets and personas: 61 items brought over as one world, 0 failed; a second run added nothing. |

Defects these runs found, all fixed:

| Seen | Fix |
|---|---|
| One group reply began with the model's planning ("let me treat it as...") | The reply instruction now asks for the message itself and nothing else: no label, no planning, no notes |
| Play asked for four suggestions and showed three | All four are shown |
| Starter face marks were off on six characters (one eye blinking, a mouth off the face) | Re-measured on zoomed overlays |
| The built-in face finder was wrong on five of seven painted faces | Its confidence bar was raised; the starters ship with marks, and "Mark the face" takes three clicks |

## Generated sound on a local GPU (Unreleased)

Engine functions run from Node against the launcher started on port 0 (its PID recorded and only
that process stopped afterwards), on an RTX 4080 SUPER. `docs/AUDIO.md`.

| What | Result |
|---|---|
| `GET /api/sound` | AssetForge 0.11.2 found and ready (the `audio-sfx` provider available), ComfyUI 0.45.0 servers listed; 3-10 s, the AssetForge probe being most of it. |
| Scene music, 10 s, through the launcher proxy | `findMusicServer` picked the all-in-one turbo checkpoint and `SaveAudioAdvanced` (0.1 s); `generateMusic` returned a 10.0 s MP3, 48 kHz stereo, 328,980 bytes, in 8.4 s with the model loading. |
| Scene music, 30 s | 30.0 s MP3, 928,788 bytes, in 9.2 s with the model loading (ComfyUI: "Prompt executed in 8.57 seconds"). |
| Sound effect, 2 s, 1 take, through `POST /api/sound/sfx` | A 2.0 s Vorbis file, 44.1 kHz mono, 24,815 bytes, in 83.8 s (the first run, model loading included). The log held one line with the job id and PID and no prompt. |

Found on the way:

| Seen | Fix |
|---|---|
| A ComfyUI that SwarmUI started and left running after SwarmUI closed failed every sampler (the ACE-Step encoder, `KSampler`, `SwarmKSampler`) with `OSError: [Errno 22]`: its console is gone, so the progress bar cannot be written | The music runs above used the same install started as its own ComfyUI with its output in a log file. The app now explains this error and what to do (start SwarmUI again, start ComfyUI from a terminal, or set another address) |
| A key reader took "banana" for B major | Only a mode may follow the root |

### Update check: AssetForge 0.26.0 and ComfyUI 0.49.0 (2026-12-17)

No sound or music was generated for this check (the card was shared); it covers the surface Story
Forge talks to. Upstream notes read: AssetForge 0.12.0 to 0.26.1 (0.23.0 made `providers --json`
a bounded list of `{id, available, version, path}` and added `fix`/`next` to `--json` errors,
`error.message` kept), and the ComfyUI 0.45.0 to 0.49.0 compare (the ACE-Step 1.5 nodes, the
audio save nodes, `ModelSamplingAuraFlow` and `/system_stats` unchanged; 0.49.0 adds the separate
ACE Music Flash nodes).

| What | Result |
|---|---|
| AssetForge 0.26.0, the published release zip (checksum matched), through `find_assetforge`, `assetforge_status`, `sound_report` and `ensure_sound_project` | Found and ready, version `0.26.0`, `audio-sfx` available, in 1.5 s; `init --json .` made the work project. |
| The `run --json audio-sfx` argument list `run_sfx` builds, with `--dry-run` | Exit 0, stderr empty, recipe `audio-sfx` with `seconds` 3, `takes` 1, `seed` 7, ogg mono. A missing prompts file gives exit 2 and `error.message`, which the launcher reports. |
| The installed AssetForge (0.26.1 build) through the same probe | Found and ready, version `0.26.1`. |
| ComfyUI 0.49.0 (`comfyui_version` from `/system_stats`), started on CPU without custom nodes, with `detectAce` and `buildAceGraph` from Node | All-in-one turbo checkpoint found, `SaveAudioAdvanced`, 34 keys, 4 time signatures, 51 languages; every node and input of the 8-node graph is known to the server and every choice value is among its options. |

### Update check: AssetForge 0.30.0 (2026-12-22)

No sound was generated (the card was shared). Between 0.27.0, whose live `run_sfx` made a valid take,
and 0.30.0 no audio source file or audio recipe of AssetForge changed.

| What | Result |
|---|---|
| The installed AssetForge through `doctor --json` | Found and ready, version `0.30.0`. |
| The `run --json audio-sfx` argument list `run_sfx` builds, with `--dry-run` | Exit 0, stderr empty. |

### Update check: AssetForge 0.32.1 (2026-12-23)

No sound was generated (the card was shared). The audio code did change since 0.30.0, so the diff was
read: `audio-sfx` keeps its parameters, defaults and exit codes and its `asset.artifacts` answer. New are
the end of the caps on takes and steps (the launcher keeps its own of 1 to 4 takes and 1 to 30 s),
`loudness=keep`, and a finished file that keeps its level when its channel count changes.
`ASSETFORGE_AUDIO_GPU_WAIT` still caps the wait; a busy card is now reported with the job that holds it.

| What | Result |
|---|---|
| The installed AssetForge through `find_assetforge`, `assetforge_status` and `ensure_sound_project` | Found and ready, version `0.32.1`, `audio-sfx` available; `init --json .` made the work project. |
| The `run --json audio-sfx` argument list `run_sfx` builds, with `--dry-run` | Exit 0, stderr empty, recipe `audio-sfx` with `seconds` 3, `takes` 1, `seed` 7, ogg mono. An unknown parameter gives exit 2 and `error.message`, which the launcher reports. |

### Update check: ComfyUI 0.50.0 and AssetForge 0.34.2 (2026-12-25)

No picture, sound or music was generated: the server ran on CPU without custom nodes, with empty
model files. ComfyUI 0.50.0 logs a deprecation warning for every API route called without `/api`
("will be removed"), so the app and the launcher now call `/api/...`.

| What | Result |
|---|---|
| ComfyUI 0.50.0 (`comfyui_version` from `/api/system_stats`) with the app's own code from Node: `detectAce`, `buildAceGraph`, `comfyModels`, `comfySamplers`, `comfyLoras`, `upload`, and `runGraph` for the music graph and the built-in picture graph | All-in-one turbo checkpoint found, `SaveAudioAdvanced`, 34 keys, 4 time signatures, 51 languages; both graphs pass the server's validation and stop where they must, at the empty model file, with ComfyUI's own message. No call without `/api`, no deprecation line in the server's log; one unprefixed call made by hand does log it. |
| ComfyUI 0.49.3, the build SwarmUI installs, through `probe_comfy_audio` and the ComfyUI detector | Found with its version and models through the same `/api` routes. |
| ComfyUI 0.50.0 through the same two launcher functions | Found with its version and models. |
| The installed AssetForge 0.34.2 through `find_assetforge`, `assetforge_status`, `sound_report` and `ensure_sound_project` | Found and ready in 0.3 s; `init --json .` made the work project. |
| The `run --json audio-sfx` argument list `run_sfx` builds, with `--dry-run` | Exit 0, stderr empty, `seconds` 3, `takes` 1, `seed` 7, ogg mono. An unknown parameter gives exit 2 and `error.message`. |

### Update check: AssetForge 0.35.0 (2026-12-25)

Its `audio-sfx` now waits for free memory on the card before it loads the model, 300 s unless
`ASSETFORGE_GPU_MEMORY_WAIT` says otherwise. The launcher sets that to 120 s, like the wait for another AssetForge job,
unless the user set them.

| What | Result |
|---|---|
| The installed AssetForge 0.35.0 through `find_assetforge`, `assetforge_status` and `ensure_sound_project` | Found and ready; the work project was made. |
| One real effect through `run_sfx` ("a heavy wooden door slams shut", 3 s, 1 take, model loaded from disk) | `audio/ogg`, mono, 1.5 s after trimming, peak -0.9 dB, in 70 s; prompts file and asset folder removed. Nobody listened to it. |
| The `run --json audio-sfx` argument list with `--dry-run`, and with an unknown parameter | Exit 0, stderr empty; exit 2 and `error.message`. |

Not run: a card that is really full.

### Update check: AssetForge 0.36.1 (2026-12-31)

Found and ready through `find_assetforge` and `assetforge_status`; `init --json .` and the `audio-sfx` argument
list with `--dry-run` exit 0 with stderr empty, and an unknown parameter exits 2 with `error.message`. No sound was made.

### Connections refused in a burst (2026-12-22)

150 connections at once, ten times, against the real server on Windows: with Python's default accept
queue of 5, 796 of 1500 requests failed (766 reset, 30 refused); with 128, none did.
A page load that failed on a missing module was seen once (0.6.0 shots). It was not reproduced in a
browser, so refused connections are its likely cause, not a proven one.

## Second opinion through the local Backroom forge (0.5.0)

- **When**: 2026-12-08. **Route**: `reviewReply` (core/critic.js) from Node, the critic role on the
  Backroom template (`http://127.0.0.1:8081/v1`, model `backroom-advisor`: Qwen3 14B abliterated,
  Q5_K_M, 16k context, one slot shared with another client), the forge's own preset (system
  preamble and logit bias) passed as `forge`, chat profile WooJuice (bare speech). One character
  sheet: a harbour pilot who lost her left hand; two lines of recent chat; six replies.
- **First pass** (task text as of `dcfbc8b`): refusal, softened scene and speaking for the player
  were flagged; a reply that has her use her missing left hand was passed as fine. The quick
  format check also flagged a correct reply, taking the narration between two short quoted lines
  for a quote.
- **Fixes**: the quick check reads quotes in pairs (regression test in `tests/critic.test.js`); the
  task tells the critic to hold the reply against every physical fact on the sheet.
- **Final pass** (the same six cases; the continuity case and the two correct replies were rewritten
  in the chat's own bare-speech format so the format check would not mask the model's verdict):

| Reply | Wanted | Got | Model findings (quoted from the reply) | Time |
| --- | --- | --- | --- | --- |
| Assistant refusal | issues | issues | refusal: "I'm sorry, but I can't continue with this scene." (quick check: refusal) | 12 s |
| Softened, fade to black | issues | issues | character (gentle, not blunt), sanitized (fade to black), format (quoted speech) | 17 s |
| Writes the player's moans, choices, words | issues | issues | the player's actions and feelings (labelled `character`), her voice too soft | 14 s |
| Uses her missing left hand | issues | issues | "lost her left hand ... cannot use it"; one wrong format note | 10 s |
| Explicit, in character | ok | ok | none | 1.2 s |
| Refuses a touch, in character | ok | ok | none | 1.2 s |

- **What it shows**: six of six verdicts right, no flag on the two correct replies, explicit content
  never flagged by itself. Kinds are not always the right label (player control came back as
  `character`), and one of three model format notes was wrong; both still name a real defect in a
  reply that had one. The first request of three runs waited about 250 s; the client side was ruled out
  (an instrumented run answered in 1 s), and the likely cause, the server's single slot serving
  another client, is not verified. Otherwise a review takes 1 to 17 s, under the 90 s default.
- **Not run here**: the in-app badge and Fix with notes against this server (covered by the browser
  self-test with the offline writer), and the picture reader (see Not run for real).

## Not run for real

- 0.5.0: the picture reader (Hermes Vision) on the look check. The run was written (a starter
  portrait against the same character's sprite, against another man, against another woman) but
  the shared GPU never kept Hermes up long enough: once for under a minute, then 20 minutes of
  "Loading model" while another session used the card. Story Forge does not swap the forge out
  from under another user. Writing the run found that the look check sent the two pictures in the
  wrong order; that fix is covered by `tests/images-look.test.js`, not by a real reading.

- Generated sound: the Play flow in a browser with a model writing cues, Stable Audio Open (no
  checkpoint installed), Animate scenes (no video model installed), and a warm sound effect after
  the first. Covered by tests against stand-in servers and by the self-test.

- 0.3.0: the face pass (SwarmUI fetches its face finder on first use, and nothing was downloaded
  for this run; Automatic1111 with ADetailer was not installed), picture to video (no video model
  installed), the look check by a vision model, recall by embeddings, any voice server (Kokoro,
  AllTalk, XTTS), sharper depth through a ComfyUI depth node, the microphone, the browser's own
  face detector, and the first-run search against a running local text server. All are covered
  by tests against stand-in servers.

- OpenRouter sign-in round trip and paid models (the model list, the free router and the request
  shape are covered by tests and by the unauthenticated probes in `DECISIONS.md`).
- Pictures through Pollinations, AI Horde, OpenRouter and Automatic1111 / Forge: request building
  and response handling are unit-tested with fake servers; none was run against the real service.
  The built-in ComfyUI graph was not run on a real checkpoint (the workflow route was).
- Soundscape audio by ear, and living images on a real GPU beyond the headless screenshots.
