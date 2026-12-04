# Pictures

Story Forge paints portraits, expression sprites, backgrounds, scenes, manga panels and covers
through one engine (`app/js/core/images.js`, reference in [API-WORLD.md](API-WORLD.md)). Pick the
route in **Settings > Models > Pictures**. Nothing in the engine filters or softens prompts;
providers that have a safety switch get it turned off (Horde `nsfw: true`, `censor_nsfw: false`).

## Routes

| Route | Needs | Models | Paints from a picture | Sampling numbers |
|---|---|---|---|---|
| Pollinations | nothing (default) | list from the service | no | no |
| AI Horde | nothing; a Horde key gets bigger sizes and a shorter queue | Horde's image models | no | steps, CFG, sampler |
| OpenRouter | an OpenRouter key on a chat provider | OpenRouter's image models (a model is required) | no | no |
| Automatic1111 / Forge | the WebUI started with `--api` | `/sdapi/v1/sd-models` | yes (`img2img`) | steps, CFG, sampler, scheduler |
| SwarmUI | a running SwarmUI | its checkpoint list | yes (`initimage`) | steps, CFG, sampler, scheduler, shift, Flux guidance |
| ComfyUI | a running ComfyUI | `/object_info` checkpoints and diffusion models | yes (upload + `VAEEncode`) | steps, CFG, sampler, scheduler, shift |

Local servers (Automatic1111, SwarmUI, ComfyUI) are reached through the Story Forge launcher
(`StoryForge.cmd`, "Use the launcher proxy" on). A page opened without the launcher usually cannot
talk to them because the browser blocks it; the settings say so. **Look for local servers** asks the
usual ports (SwarmUI 7801, ComfyUI 8188 and 7821, Automatic1111 7860) and offers **Use it** for each
one that answers.

**Image model**: empty means automatic. For local servers the app lists the models; automatic
picks one that fits the image profile (its family name), preferring the one already loaded. The
refresh button asks the server again; a server that is down gets a plain message instead of a list.

**Test** paints a small picture (512 px local, 256 px cloud) and shows it with the time it took,
the model that made it and the seed.

## Image profiles

A profile says how a family of models wants to be asked. It sets the prompt dialect, the quality
prefix, the negative prompt and the sampling numbers. Anything typed in the settings beats the
profile; empty fields fall back to it, and then to the server.

| Profile | Dialect | Steps | CFG | Sampler / scheduler | Shift / guidance |
|---|---|---|---|---|---|
| Automatic | fits the model | fits the model | fits the model | fits the model | - |
| SDXL / Illustrious tags | tags | 28 | 4.5 | euler_ancestral / sgm_uniform | - |
| Anima tags | tags | 28 | 4.5 | euler / sgm_uniform | shift 3 |
| Flux / natural language | sentences | 28 | 1 | euler / simple | guidance 3.5 |

**Automatic** looks at the model that will paint on a local server (the one chosen, else the one
the app picks) and uses the profile whose family it names: Anima, Illustrious / NoobAI / Pony, or
Flux. Any other model, and every cloud route, gets sentences and the server's own numbers.

Automatic1111 gets its own sampler names (`Euler a`, `SGM Uniform`, ...). The profiles live in
`app/js/data/visuals.js` (`IMAGE_PROFILES`) as plain data and can be edited there.

**Dialect.** Sentences: "an adult woman, auburn hair tied back, ..., upper body portrait, anime
style". Tags: `masterpiece, best quality, 1girl, adult woman, auburn hair tied back, solo, upper
body, looking at viewer, smile, anime coloring, cel shading`. Every built-in art style, frame and
expression carries both forms, so the same character prompts correctly for either kind of model.
The settings can force a dialect regardless of the profile.

## ComfyUI

**Built-in graph** (default): CheckpointLoaderSimple, two CLIPTextEncode, EmptyLatentImage,
KSampler, VAEDecode, SaveImage, and for painting from a picture LoadImage, ImageScale and
VAEEncode with a denoise. This works for checkpoints that carry their own text encoder and VAE
(SD 1.5, SDXL, Illustrious, Pony). Newer families keep those in separate files (Flux, Anima,
others); with them ComfyUI reports that the text encoder input is missing, and the app explains
that a workflow is needed.

**My workflow**: paste a graph exported from ComfyUI with *Workflow > Export (API)* (the editor's
normal save format is recognised and refused with that hint). Put placeholders where Story Forge
fills in values. A placeholder that is the whole string becomes a number where the value is one
(`"seed": "%seed%"` sends `42`); inside a longer string the text is spliced in.

| Placeholder | Value |
|---|---|
| `%prompt%`, `%negative%` | the prompt in the profile's dialect with its quality prefix; the negative prompt |
| `%seed%`, `%width%`, `%height%` | seed and size (multiples of 16) |
| `%steps%`, `%cfg%`, `%sampler%`, `%scheduler%` | sampling numbers (settings, else profile, else ComfyUI defaults 25 / 6 / euler / normal) |
| `%model%` | the chosen model, or the automatic pick |
| `%shift%`, `%guidance%` | sigma shift and Flux guidance |
| `%image%` | the uploaded starting picture (repaint workflow only) |
| `%denoise%` | how far the picture may change, 0..1 |
| `%start_step%` | `steps - round(steps * denoise)`, for KSamplerAdvanced-style graphs |

`%prompt%` and an output node are required; the box checks the graph as you paste and lists what is
missing (no `%seed%`, no size, no negative are warnings). The optional **repaint workflow** must
use `%image%`; it is used for sprites from a portrait and for variations. Without it those are
painted from the prompt alone.

**Worked example: Anima.** *Examples > Anima* loads a pair of graphs built from core nodes only:

- txt2img: CheckpointLoaderSimple `%model%` (diffusion model), CLIPLoader
  `qwen_3_06b_base.safetensors` type `stable_diffusion`, VAELoader `qwen_image_vae.safetensors`,
  ModelSamplingAuraFlow shift `%shift%`, two CLIPTextEncode, EmptySD3LatentImage `%width%` x
  `%height%`, KSampler, VAEDecode, SaveImage.
- repaint: the same with LoadImage `%image%` -> ImageScale -> VAEEncode instead of the empty
  latent, and denoise `%denoise%`.

It also sets the profile to *Anima tags*. Check the text encoder and VAE file names against your
ComfyUI's `models/text_encoders` and `models/vae` folders.

Errors come back in plain words: a refused graph lists each node, input and reason ("node 5
(KSampler): sampler_name: Value not in list"), and a failed run says which node broke. A ComfyUI
whose console window has been closed can fail every sampler with `OSError: [Errno 22]` because it
cannot write its progress bar; the app names that cause. Restart that ComfyUI with a console.

## Consistent characters

- **Same seed.** Every picture of a character uses `seedFor(character id)`.
- **Look reference.** A character's portrait is the picture their expression sprites and busts are
  painted from (image to image, strength 0.55: `LOOK_REFERENCE` in `data/visuals.js`). The
  Codex expression sheet and the visual novel sprite painter both do this. Providers that cannot
  paint from a picture paint from the prompt and the app says so once.
- **Cut-out sprites.** With SwarmUI a sprite comes back without its background
  (`removebackground`), so it stands on the visual novel stage. A SwarmUI without that extension
  paints the sprite with its background; the stage then fades the picture's edges into the scene.
- **Full record.** Each picture keeps provider, model, seed, steps, CFG, sampler, scheduler, size,
  the exact prompt and negative, the starting picture and strength, the profile and the time it
  took. The gallery viewer shows it.
- **Same again** repeats exactly that request (same prompt, seed, size and, on the same provider,
  the same model and numbers). **Variation** keeps the prompt, takes a new seed and paints from
  this picture at strength 0.5 where the provider can.

## Look lock (0.3.0)

Local models drift: the same seed and tags still give a different nose, another hair shade or a
second person. Story Forge stacks several independent locks. Each one works on its own, is on by
default where the server supports it, and steps aside silently where it cannot run. The switches
are in Settings > Pictures > "Keeping characters consistent"; a character's own look is under
Codex > the character > "Keeping the look".

| Lock | What it does | Where it runs |
|---|---|---|
| Identity and outfits | A character's tags are split into identity (body, face, hair, eyes, skin, marks) and outfits. Every outfit is the same person in other clothes; a play session or a visual novel scene can pick an outfit per character. The visual line is composed from identity + the default outfit, so everything that reads it keeps working. | Every route |
| Identity pressure | Identity tags get a weight (`(silver hair:1.15)`) on models that read weights; the negative gets the opposites of the identity (other hair colours, other eye colours and heterochromia, the other hair length, the other skin tone) and, only when exactly one character is in the picture, the tags that keep a second person out. With two or more characters only opposites they all share are added, so they never push each other's colours away. | Weights: tag profiles (Anima, SDXL). Negative: every route that takes one |
| Character LoRAs | A character can carry LoRAs with weights and trigger words. "From the server" lists what the server has. | SwarmUI (`<lora:...>` in the prompt), Automatic1111 (`<lora:...>`), ComfyUI (a LoraLoader per LoRA on the built-in graph; a pasted workflow only through `%loras%`) |
| Face pass | After the picture, the face is repainted with the identity's face tags and the picture's expression. Setting Auto / On / Off; Auto turns it on once the server has proven it. | SwarmUI `<segment:face,0.45,0.5>` (Auto after "Test face sharpening" returned a picture; SwarmUI fetches its face finder on first use), Automatic1111 ADetailer when its script list has it |
| Reference sheet | Five views painted with the character's seed and identity: front, three-quarter, profile, full body, back. Front, three-quarter and profile start from the portrait; full body and back are painted fresh (image to image cannot turn a figure round). Full-body frames (sprites, scenes, panels, covers) start from the full-body view when there is one ("Paint from references"). | Every route; image to image where the route can |
| Look check | Each character picture painted from a reference is compared with the portrait: a colour signature of the head region (Oklab palette histogram, transparent pixels skipped), or the writing model looking at both when it can see pictures. A miss is repainted automatically, up to N times, each time closer to the reference; the best try is kept and nothing ever blocks. Scores show in the gallery viewer and as a badge on each sprite, with a repaint button on a miss. | Every route that returns a picture |
| Place variants | Dawn, day, dusk, night, rain and snow painted from the place's own picture with its seed. A scene with no characters starts from the place's picture. | Every route with image to image |
| Living frames | "Make it able to blink and talk" paints the same picture with the eyes closed and with the mouth open, at a low strength with the same seed. The gallery viewer plays them (blink on a timer, talk on a switch). | Every route with image to image |
| Picture to video | "Bring it to life as a video" (gallery viewer) turns a still into a short clip, linked to the still. The button only shows when the server can do it. | SwarmUI with an image-to-video model (Wan i2v, LTX Video, Hunyuan i2v, Stable Video Diffusion, Cosmos), ComfyUI with a video workflow that loads `%image%` |

Tips that came out of the real runs:

- Name outfit colours in the tags ("white apron", not "apron"). A fresh full-body or back view
  keeps the identity from the seed and the tags, but an uncoloured garment can come back in any
  colour.
- An outfit change paints from the reference at 0.85. At 0.75 the picture kept half of the old
  clothes even though the look check passed.
- A blink frame on Anima needs `(closed eyes:1.4)` and `open eyes` in the negative at 0.4; plain
  "closed eyes" at 0.3 to 0.4 left the eyes open. Models that do not read weights get a higher
  strength instead.
- Every number is in `app/js/data/visuals.js` (`LOOK_REFERENCE`, `LOOK_OPPOSITES`, `LOOK_CHECK`,
  `REFERENCE_VIEWS`, `LIVING_FRAMES`, `PLACE_VARIANTS`, `VIDEO_FAMILIES`, `FACE_PASS`) and can be
  changed there.

Nothing in the look lock filters content: the negative only ever holds look tags (opposites, the
character's own negative, the single-character tags) and the profile's quality negative.

## Cancelling

Stop in the top bar stops the job on the server, not only the request: SwarmUI interrupts this
session's generation, ComfyUI deletes a queued job or interrupts the running one and waits until it
has left the queue, Automatic1111 is interrupted, and Horde jobs are deleted.

## What was run for real

Run from Node through the app's own `generateImage` against a local SwarmUI
and its ComfyUI backend, plus one run from the Settings page in a browser through the launcher:

| Run | Route | Model | Size | Time |
|---|---|---|---|---|
| Portrait, Anima tags | SwarmUI | Anima merge (automatic pick, already loaded) | 768x1024 | 8.5 s |
| Happy sprite from the portrait, strength 0.55 | SwarmUI img2img | same | 768x1024 | 9.7 s |
| Angry sprite from the portrait, strength 0.55 | SwarmUI img2img | same | 768x1024 | 4.9 s |
| Portrait, Anima example workflow | ComfyUI | a second Anima merge (automatic pick) | 768x1024 | 11 s |
| The same request again (what Same again sends) | ComfyUI | same | 768x1024 | 8.2 s, byte-identical file |
| Surprised sprite from the portrait | ComfyUI repaint workflow | same | 768x1024 | 9.9 s |
| Full size | SwarmUI | Anima merge | 1024x1536 | 22 s |
| Settings > Test through the launcher proxy | SwarmUI | Anima merge | 512x512 | 7.5 s |
| Stop after 3 s / 4 s | SwarmUI / ComfyUI | - | - | job interrupted on the server; queue empty right after |

In the app itself: with the profile on Automatic the Anima profile was chosen from the model name,
and the Codex painted all ten expression sprites of a starter character from her bundled portrait in
about 80 seconds (768x1024 each). The ten faces are the same woman with ten different expressions;
the sheet is in the README.

The sprites kept the portrait's face, hair and coat while the expression changed. The built-in
ComfyUI graph was not proven on these Anima checkpoints (they carry no text encoder or VAE, which
is the case the workflow route exists for); it is covered by the unit tests with a fake server.

Look lock (0.3.0), through `generateImage` against a local SwarmUI with an Anima merge, 768x1024:

| Run | Result | Look check score |
|---|---|---|
| Portrait | 13 s | - |
| Blink frame from the portrait, 0.4, `(closed eyes:1.4)` | eyes closed, rest unchanged | 0.97 |
| Talk frame from the portrait, 0.35 | mouth open, rest unchanged | 0.97 |
| Outfit change at 0.75 | passed, but half the old clothes stayed | 0.94 |
| Outfit change at 0.85 (the default) | the new outfit, same face and hair | passed |
| Same seed, hair colour changed to blue | caught as a miss | 0.73 |
| A style LoRA from the server's list | accepted in the prompt, style changed | 0.55 to 0.78 (another look, as expected) |
| Reference views: three-quarter 0.75, profile 0.8 | head turned, same person | passed |
| Full body and back from the portrait at 0.85 / 0.9 | stayed an upper-body front view, so these two are painted fresh | - |
| Feature probe | 9 LoRAs listed, weights read, face pass "not proven yet", no video model | - |

Not run for real: the SwarmUI face pass (its face finder would have been downloaded on first use),
ADetailer (no Automatic1111 here), picture to video (no video model installed) and the look check
by a vision model. Those paths are covered by unit tests against fake servers.

## Starter art

The pictures in `app/assets/starters/` (a cover, a portrait and a cut-out sprite per character, a
picture per place) were painted for this project on a local SwarmUI with an Anima model at 28
steps, from the `visual` tags in `app/js/data/starters.js`, and stored as WebP. The sprites are the
portraits with the background removed. `tests/starter-art.test.js` keeps the folder and the data in
step. To replace one, keep its file name.
