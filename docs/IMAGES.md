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

## Starter art

The pictures in `app/assets/starters/` (a cover, a portrait and a cut-out sprite per character, a
picture per place) were painted for this project on a local SwarmUI with an Anima model at 28
steps, from the `visual` tags in `app/js/data/starters.js`, and stored as WebP. The sprites are the
portraits with the background removed. `tests/starter-art.test.js` keeps the folder and the data in
step. To replace one, keep its file name.
