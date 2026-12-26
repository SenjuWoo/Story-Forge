# Generated sound and animated scenes

Story Forge can score a Play scene with a short piece of music, turn the sounds written into a reply
into real sound effects, and let a fresh scene picture move. Everything runs on your own graphics
card through tools you already have (ComfyUI, AssetForge, SwarmUI); nothing is downloaded by Story
Forge. All three are off until you turn them on in **Settings > Interface > Sound**.

| File | Role |
|---|---|
| `app/js/core/audio-gen.js` | DOM-free: ACE-Step graph, server detection, music and effect jobs, the per-project cache, the prompt tasks |
| `app/js/core/sound-cues.js` | DOM-free: finds the sound cues in a reply |
| `app/js/core/gpu-queue.js` | DOM-free: one GPU job at a time per app (pictures, videos, music, effects) |
| `app/js/core/sound-settings.js` | `settings.sound`, normalised and clamped |
| `app/js/data/sound.js` | Defaults, limits, ACE-Step variants, Stable Audio values, mood fallbacks |
| `app/js/data/tasks.js` | Prompt tasks `audio.music` and `audio.sfx` (editable like every task) |
| `app/js/ui/play-sound.js` | Play: when to ask for a theme or an effect, the cross-fading player |
| `app/js/ui/scene-motion.js` | Play: "Animate scenes" set to Living + clips (queue a clip, loop it over the still) |
| `app/js/ui/play-beats.js` | Play: scene beats on the living scene picture (`docs/LIVING.md`) |
| `app/js/ui/settings-sound.js` | Settings > Interface > Sound |
| `server/storyforge.py` | `/api/sound`, `/api/sound/sfx`, `/api/sound/cancel` (AssetForge launcher) |
| `tests/audio.test.js`, `tests/server/test_sound.py` | Node and server suites |

## What you get

| Feature | Route | Default | GPU cost (RTX 4080-class card) |
|---|---|---|---|
| Scene music | ACE-Step 1.5 in ComfyUI | off, 30 s (15-120), instrumental, plays once | measured: 30 s of music in 9.2 s, 10 s in 8.4 s, each with the model loading |
| Sound effects | AssetForge `audio-sfx` (MOSS-SoundEffect v2), else Stable Audio Open in ComfyUI | off, 3 s (1-10), 1 take, 2 per reply | measured: one 2 s effect in 84 s with the model loading; later ones are faster (not measured); each take costs the time again |
| Animate scenes: Living | The living picture in the browser (regions and scene beats) | on | none: no GPU job |
| Animate scenes: + clips | Picture to video in SwarmUI (Wan, LTX, Hunyuan, SVD, Cosmos image-to-video) or a ComfyUI video workflow with `%image%` | off | not measured (no video model here); expect a minute or more |

Every result is kept with the story (`project.sound`, `project.assetLinks`): a scene's theme and a
cue's effect are made once and replayed from then on, so the cost is paid the first time only.

## Scene music

- A **scene** is its place, its mood (the ambience of the place or genre), the story's first genre,
  the length and the loop setting (`sceneSignature`). When it changes, the theme for the new scene
  is looked up; only a new scene costs anything.
- A new scene asks the writer model for the music (`audio.music`: comma-separated ACE-Step tags,
  tempo, key, from the last few messages, the place and the mood). Whatever the scene is, the music
  follows it. With no model, a table per mood (`MUSIC_MOODS`) gives the tags. A theme with the same
  prompt already in the story is reused (cache by prompt hash, `musicKey`).
- The graph is ACE-Step 1.5 as in the Comfy-Org templates and comfy-forge's music tool:
  checkpoint (or diffusion model, two text encoders and VAE), `ModelSamplingAuraFlow`,
  `TextEncodeAceStepAudio1.5`, `ConditioningZeroOut`, `EmptyAceStep1.5LatentAudio`, `KSampler`,
  `VAEDecodeAudio`, a save node. Lyrics are `[Instrumental]` unless lyrics are given.
- **Variant**: Automatic takes the first one whose files the server lists, all-in-one turbo first
  (`ace_step_1.5_turbo_aio.safetensors`); the others are turbo split, turbo 4B, XL turbo, XL SFT
  and XL base. The keys, time signatures and languages come from the server's own lists.
- **Which ComfyUI**: the address set under Sound, else the picture ComfyUI, else the first that
  answers on 8188 or 7820-7832 (asked through the launcher).
- **Loop** asks for a seamless loop and repeats the theme; off plays it once per scene and fades
  out before the end. Themes cross-fade over 2.5 s.

## Sound effects

- **Cues** (`extractCues`) are the sounds a reply writes: an em-dash sound inside `*narration*`
  (`*The door shuts with a hard —SLAM— behind him.*`, `*She hums —hmh— and looks away.*`, the
  WooJuice format) and CAPS onomatopoeia inside narration (`*CRASH! Then BANG BANG.*`). In a
  narrator reply without asterisks, everything outside quotes counts as narration. Em dashes in
  dialogue are pauses and stutters (`"I—I don't know—"`), and shouted dialogue is speech; neither
  is a cue. At most *Sounds per reply* cues (2 by default) are taken.
- Each cue is made **once per cue text and length** (`sfxKey`: case, spacing and stretched letters
  are ignored, so `SLAM`, `slam` and `Slaaam!` are one sound). The cache is read before any model
  call: a known cue costs nothing. A new cue asks `audio.sfx` for a caption-style prompt (what makes
  the sound, what it does, the space, how it ends), with a rule when no model answers.
- **When it plays**: a cached cue plays as the message shows. A new cue takes longer to render than
  the message takes to read, so it plays when it is ready only if that message is still the latest
  and less than two minutes old; otherwise it is kept for the next time the cue appears.
- **Sound for this** (the zap button on a reply, shown while sound effects are on) makes and plays
  that message's cues now, or, when it has none, the one sound the moment needs.
- **Route**: Automatic uses AssetForge through the launcher when it is found and its sound-effect
  runtime is ready, else ComfyUI with Stable Audio Open when a server has the nodes, a Stable Audio
  checkpoint and the T5 base encoder.

## Animate scenes

Three settings. **Living** (the default) needs nothing: the scene picture moves the way a living
wallpaper does (clouds drift, water ripples, lamps glow) and reacts to each reply: lightning
flashes the sky, a —SLAM— shakes the frame, rain starts falling, the lights go out
(`docs/LIVING.md`, "Scene beats"). **Off** stops the reacting. **Living + clips** adds a
picture-to-video clip:

When the picture source can turn a picture into a video
(`videoSupport`), every fresh "Illustrate this moment" picture in Play gets a short clip, made with
the lowest priority in the GPU queue and linked to the still (`assetLinks[still].video`). The clip
loops muted over the still; webm and mp4 play as video, animated webp as a picture. Reduce motion
(Settings or the system setting) hides the clips.

## One GPU job at a time

Pictures and videos from a local picture server, music and effects all wait in one queue per app
(`gpuQueue(ctx)`): higher priority first, then in order; a stop while waiting removes the job;
a failed job never blocks the next. Clips use priority -1, so a picture is never held up by one.
Cloud picture services skip the queue.

## The launcher: `/api/sound*`

AssetForge is a command-line tool, so the launcher starts it for the app. The launcher finds it by
probe: the `ASSETFORGE` environment variable (an executable, or a `.py` entry run with the same
Python), else `assetforge` on PATH. Missing is fine: the routes say so and the app falls back.

| Route | Method | Answer |
|---|---|---|
| `/api/sound` | GET | `{"app":"storyforge","ok":true,"assetforge":{"found","ready","version","reason"},"comfyui":[{"url","version"}]}`; `?refresh=1` probes again (else a minute's cache). No paths. |
| `/api/sound/sfx` | POST `{prompt, seconds?, takes?, seed?, job}` | The audio file (`audio/ogg`, `audio/wav`, `audio/flac`, `audio/mpeg`) with `X-Sound-Ms`. |
| `/api/sound/cancel` | POST `{job}` | `{"ok":true,"job","stopped"}` |

- The job runs `assetforge run --json audio-sfx --input prompts=<file> --set seconds=<n> --set
  takes=<n> --set seed=<n> --asset sf-<job>` as an argument list in a work project in the temp
  folder (`storyforge-sound`). The prompt is written to the prompts file, never into an argument,
  and an argument cmd.exe would interpret is refused before a `.cmd` shim runs.
- `seconds` 1-30 (default 3), `takes` 1-4 (default 1), `job` matches `^[A-Za-z0-9_-]{1,64}$`; the
  prompt is one line of at most 400 characters. AssetForge waits at most 120 s for its turn
  on the card and, since AssetForge 0.35.0, at most 120 s for memory that another program holds
  (`ASSETFORGE_AUDIO_GPU_WAIT` and `ASSETFORGE_GPU_MEMORY_WAIT`, in seconds, change that).
- One job at a time; a job is recorded by the PID of the process the launcher started, and cancel,
  a timeout (600 s) or closing the launcher stops that process and its children by that PID
  (`taskkill /PID <pid> /T /F` on Windows, the process group elsewhere). Nothing is ever stopped by
  name. A job cancelled while it waits for its turn never starts.
- Exit 0 and exit 5 (made, but a quality check under the bar) return the file; the asset folder and
  the prompts file are removed afterwards.
- Errors: 400 `bad_request` / `bad_job` / `bad_json`, 503 `sfx_unavailable` (not found or not
  ready, with the reason), 409 `sfx_busy` / `sfx_cancelled`, 502 `sfx_failed` (AssetForge's own
  message, paths removed), 504 `sfx_timeout`.
- The log has one line per job (`SOUND sfx job <id> pid <pid> (<s> s, <n> take(s))`), never the
  prompt. These routes get the same Origin and fetch-site checks as `/api/detect`.
- `doctor` shows AssetForge as information (`sound sfx AssetForge ready 0.35.0 ...` or
  `not found (optional: sound effects stay off)`), never as a problem. `capabilities` lists the
  routes, AssetForge and the ComfyUI servers that answer.

## Setup

- **Sound effects**: install AssetForge and its sound-effect runtime: `assetforge audio-setup sfx`.
  Check with `assetforge providers --json` (`audio-sfx` available) or the **Check** button.
- **Music**: a ComfyUI recent enough to have the ACE-Step 1.5 nodes (tested with 0.50.0, nodes and graph; the music runs in `docs/EVIDENCE.md` were on 0.45.0; SwarmUI's ComfyUI backend works too) with an ACE-Step 1.5 model;
  comfy-forge installs them with `TOOLS\Install-MusicModels.ps1` (the all-in-one turbo checkpoint
  is enough). **Try a theme** makes 15 s and plays it.
- **Stable Audio Open** (effects without AssetForge): its checkpoint in `models/checkpoints` and
  `t5_base` in `models/text_encoders` of that ComfyUI.
- **Animate scenes**: Living needs nothing. Living + clips needs a SwarmUI image-to-video model,
  or a ComfyUI video workflow in Settings > Pictures.

## When it does not work

- *"This ComfyUI lost its console"*: a ComfyUI that SwarmUI started keeps running after SwarmUI is
  closed, and then every sampler fails with `OSError: [Errno 22]` because it cannot write its
  progress bar. Start SwarmUI again, start ComfyUI from a terminal, or set another ComfyUI address
  under Sound.
- *Music: no ACE-Step nodes or files*: the reason names the missing node or file; update ComfyUI
  or install the model.
- *Sound effects: not ready*: run `assetforge audio-setup sfx`.
- *No sound plays*: browsers start audio only after a click on the page; click once and the next
  sound plays.
