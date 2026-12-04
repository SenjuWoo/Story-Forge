# Story Forge core API: visual novel, manga, images, living world

Compact reference for `app/js/core/vn.js`, `manga.js`, `images.js` and `sim.js` (SPEC 6.9-6.12).
All four are DOM-free, have no import-time side effects and run under `node --test`. Helper files
(`sim-*.js`, `images-*.js`) are implementation details; import from the four main modules. Every
function that calls a model takes the app `ctx` (SPEC 6.4) as its first argument and only uses
`ctx.run(taskId, opts)`, `ctx.settings`, `ctx.presets` (optional), `ctx.getKey` (optional),
`ctx.fetchImpl` (optional) and `ctx.proxyBase` (optional).

## vn.js

| Export | Notes |
|---|---|
| `generateSegment(ctx, project, scene, { direction, sourceText, choiceText, lines = 14, signal })` -> `VNLine[]` | One `vn.script` call. Lines are normalised (see below) and **appended to `scene.lines`**; the new lines are returned. Throws `VNError('empty')` when nothing usable came back (the scene is unchanged). `sourceText` is sent as `tail` too. |
| `sceneFromChapter(ctx, project, chapterId, opts)` -> `VNScene` | First segment from `chapterText(chapter)`. The scene is pushed to `project.vn.scenes` and made active **only after** the segment succeeded. `sourceLink = { type: 'chapter', id }`. `VNError('not_found')` for a bad id. |
| `sceneFromSession(ctx, project, sessionId, opts)` -> `VNScene` | Same, from the last 20 non-system messages ("Name: text"). `sourceLink = { type: 'session', id }`. |
| `stageAt(project, scene, cursor = scene.cursor)` | Pure, total, cheap: replays lines `0..cursor`. Returns `{ bg: { locationId, visual, assetId }, cast: [{ charId, name, position, expression, speaking, assetId }], line, isChoice, atEnd }`. Call it on every cursor change. |
| `advance(scene)` -> `VNLine \| null` | Moves `scene.cursor` forward and returns the new line. `null` at the end (generate more) or while an unanswered choice is showing. |
| `choose(scene, optionIndex)` -> `string` | Answers the choice at the cursor: sets `line.chosen = index`, `line.text = option text`, jumps to `option.next` (a line id) when set. Pass the returned text as `choiceText` to the next `generateSegment`, then `advance`. `VNError('bad_choice')` when the cursor is not on a choice. |
| `normalizeSegment(project, scene, raw)` -> `VNLine[]` | The normaliser on its own (not appended). Useful for importing scripts. |
| `normExpression(e, { keepEmpty })`, `normPosition(p)`, `VNError` | Helpers. `VNError.code`: `empty`, `bad_choice`, `not_found`. |

Normalisation rules: type whitelist with synonyms (`background`, `dialogue`, `narration`, `leave`...);
`bg` resolves `name` to a location (`locationId`) or keeps `visual`/`name` for a new place; `enter`,
`exit`, `say` resolve `name` to `charId` (tolerant: "maren", "Ser Ysolde", "Pike"), unknown names stay
as free-text `name` (no sprite; a voice); a `say` by a codex character not on stage gets an `enter`
inserted before it; positions are unique across left/center/right (a fourth character makes the
least recent speaker exit first); unknown expressions become `neutral`; at most one `choice`, always
last, only when options were supplied (strings or `{ text }`, max 4).

Rendering `stageAt`: draw `bg.assetId` (else render `bg.visual` as a placeholder or generate it with
`locationImageRequest`), then each `cast` sprite at its `position` (`assetId` = the character's
`fields.expressions[expression]`, else `expressions.neutral`, else `imageAssetId`, else null ->
silhouette). Dim everyone whose `speaking` is false while a `say` line shows. `line.type` decides
the text box: `say` (name + text), `narrate`, `choice` (buttons from `line.options[].text`),
`music`/`sfx` (cue only, auto-advance), `cg` (full-screen `visual`).

## manga.js

| Export | Notes |
|---|---|
| `generatePage(ctx, project, { sourceText, direction, artStyleId, signal })` -> `MangaPage` | One `manga.page` call; the page is validated, fitted and placed, **appended to `project.manga.pages`**, and carries `artStyleId` (and `purpose` when given). Never throws on junk model output (worst case: a one-panel splash page). |
| `normalizePage(project, raw, { sourceText })` -> `MangaPage` | Validation on its own. Layout id checked against `MANGA_LAYOUTS` (fallback `layoutForCount(panels)`); surplus panels' bubbles merge into the last panel; missing panels are padded with a quiet establishing panel (the named place's `visual`, else the first sentence). Shots and motions normalised; bubble kinds normalised; bubbles over 140 chars keep their text and get `long: true`. |
| `placeBubbles(panel)` -> `panel` | Sets every bubble's `x`, `y`. Mutates. |
| `layoutById(id)` (tolerates names/slugs, else null), `layoutForCount(n)` | Layout objects from `data/visuals.js`. |
| `panelImageRequest(project, presets, page, panel, { artStyleId, dialect })` -> `{ prompt, parts, dialect, negative, width, height, seed }` | Panel visual + visual line of every character named in the visual or bubbles + art style + panel frame. Size follows the panel's grid cell (long side 1024, multiples of 64). Seed stable per page + panel. |
| `normBubbleKind(kind, speaker)`, `fitPanels(...)` | Helpers. |
| `PAGE_ASPECT` (0.7), `GRID` (6), `LONG_BUBBLE` (140), `BUBBLE_GAP` (0.18) | Constants the renderer should share. |

Page geometry: the page is `PAGE_ASPECT` wide per 1 tall, split into a 6 x 6 grid. Panel `i` uses
`layout.panels[i] = [colStart, rowStart, colSpan, rowSpan]` (1-based), i.e. CSS
`grid-column: colStart / span colSpan; grid-row: rowStart / span rowSpan`. `inset` layouts draw
panel 2 over panel 1; `tilt` layouts may slant panel edges.

Bubble coordinates: `(x, y)` is the **centre** of the bubble in 0..1 coordinates of its panel
(0,0 = top-left). Speech/thought alternate left (x 0.28) / right (x 0.72) from the top in reading
order (starting lower when a caption sits top-left); captions sit top-left (0.2, 0.08) then
bottom-left (0.2, 0.92); sfx sit lower-centre (x 0.5 +- 0.06, y ~0.74). No two anchors are closer
than 0.18 in both axes. Render with `left: x*100%; top: y*100%; transform: translate(-50%, -50%)`,
cap the bubble width at ~45% of the panel, and let `long` bubbles wrap smaller.

## images.js

The barrel for the picture engine: `images-providers.js` (routing, settings, `generateImage`),
`images-local.js` (SwarmUI, Automatic1111), `images-comfy.js` (ComfyUI), `images-cloud.js`
(Pollinations, Horde, OpenRouter), `images-net.js` (fetch, proxy, caches) and `images-prompts.js`
(request builders). How to set each route up: [IMAGES.md](IMAGES.md).

| Export | Notes |
|---|---|
| `generateImage(ctx, request)` -> `Asset` | Provider = `ctx.settings.roles.image.providerId` (null -> `pollinations`). Request: `{ prompt, negative, width, height, seed, signal, onProgress, pollMs, parts, dialect, raw, init, reference, model, steps, cfg, sampler, scheduler, shift, guidance }`. Typed request values beat the provider settings, which beat the image profile. `parts` (from the builders) is recomposed in the provider's dialect, then the profile's quality prefix and negative are added; `raw: true` sends `prompt`/`negative` exactly as given ("Same again"). `init: { dataUrl \| assetId, strength }` paints from a picture (img2img) where the provider can; elsewhere it is dropped and `meta.initNote` says so. `reference` is the asset id the look came from. Asset: `{ id, kind: 'asset', mime, dataUrl, width, height, prompt, provider, model, seed, createdAt, meta }`, `meta = { ...request.meta, charId, outfitId, loras, face, provider, model, seed, steps, cfg, sampler, scheduler, shift, guidance, width, height, prompt, negative, init, strength, initAssetId, cutout, reference, profileId, dialect, seconds, workflow?, initNote? }` (the engine's own keys win over `request.meta`). Look lock request keys (0.3.0): `charId`, `outfitId`, `frame`, `loras` (overrides the characters' own), `face: false` (no face pass), `initFrom: 'reference'`, `init.strengthPlain` (strength for profiles that do not read weights), `lookCheck` (read by the UI's checked paint), `meta`. Everything is shaped by `shapeRequest` unless `raw`. |
| `ImageError` | `code`: `none` (turned off / unknown provider), `network` (also the launcher's 502 `upstream_unreachable`), `auth`, `rate_limit` (`retryAfter` seconds), `failed` (`status` when HTTP; ComfyUI validation and execution errors are put in plain words), `aborted` (`name 'AbortError'`, so `isAbortError` matches). |
| `IMAGE_PROVIDERS` | `[{ id, name, free, needsKey, local, note, caps }]`: pollinations, horde, openrouter, a1111, swarmui, comfyui, none. `caps = { listModels, img2img, negative, params, needsModel, cutout, lora, faceFix, video }`; `imageCaps(id)` reads it. `lora`: a1111, swarmui, comfyui. `faceFix`: a1111, swarmui. `video`: swarmui, comfyui. |
| `IMAGE_PROVIDER_DEFAULTS` | `a1111`/`swarmui`: `{ baseUrl, useProxy: true }`; `comfyui`: `{ baseUrl: 'http://127.0.0.1:8188', useProxy: true, workflow: '', workflowImg2img: '', workflowVideo: '' }`; `openrouter`: `{ providerId: 'openrouter' }`. Per-provider optional keys: `model`, `profileId`, `dialect`, `steps`, `cfg`, `sampler`, `scheduler`, `shift`, `guidance`, `features: { faceFix: true }` (set by "Test face sharpening"). |
| `resolveImageSettings(settings, providerId)` | `{ providerId, conf, profile, caps, dialect, model, quality, negative, params }` as `generateImage` will use them. Automatic1111 gets its own sampler/scheduler names from the profile; providers without `caps.params` get nulls. |
| `imageProfile(id)` | One of `IMAGE_PROFILES` (`data/visuals.js`): `auto`, `sdxl-tags`, `anima-tags`, `flux-natural`. |
| `listImageModels(ctx, providerId, { refresh, signal })` | `[{ id, name, hint, loaded?, kind?, family }]`. SwarmUI ListModels, ComfyUI `/object_info` (checkpoints and diffusion models, `kind`), Automatic1111 `/sdapi/v1/sd-models`, Horde, Pollinations, OpenRouter. Cached per server for a minute; `refresh` asks again. A server that is down rejects with `network`. |
| `listImageSamplers(ctx, providerId)` | `{ samplers, schedulers }` from ComfyUI's KSampler or Automatic1111. |
| `findLocalImageServers(ctx, { signal, timeoutMs = 2500, servers })` | Asks the usual ports (`LOCAL_IMAGE_SERVERS`) through the launcher and resolves `[{ providerId, name, baseUrl }]` for each that answers. Never throws. |
| `describeComfyWorkflow(text)`, `validateWorkflow(input)` | `{ ok, graph, errors, warnings, placeholders, canImg2img, nodes }`. Recognises the editor format (asks for Export (API)), a `/prompt` body, a missing `%prompt%`, a missing output node and broken links. |
| `fillWorkflow(graph, values)`, `COMFY_PLACEHOLDERS`, `explainComfyErrors(body)` | Placeholder filling (a placeholder that fills a whole string becomes a number where the value is one) and the plain-words explanation of a refused `/prompt`. |
| `pickModel(list, family)` | The automatic model: one that fits the profile family, the loaded one first, else the first listed. |
| `fitImageSize(providerId, w, h, { keyed })` | Horde anonymous: multiples of 64, <= 1024 a side, <= 1024x1024 area (proportional). Horde keyed: 2048 a side, 1536x1536 area. SwarmUI and ComfyUI: multiples of 16. Others: multiples of 8, 64..2048. |
| `characterImageRequest(project, presets, entry, { frame = 'portrait', expression, artStyleId, dialect, fromPortrait, strength, outfitId = '' })` | Pure. Identity + the outfit (`outfitId`, else the default; `'none'` = nothing on) + expression + frame + art style, as `prompt` and `parts` (`parts.looks` carries the subject records). `seed = seedFor(entry.id)`, so every picture of a character shares a seed. `fromPortrait: true` adds `init: { assetId, strength }` from `referenceFor(entry, frame)` (strength `referenceStrength(frame, { outfitChange })`), `reference`, `initFrom: 'reference'` on full-body frames, and `lookCheck: { referenceAssetId, identity }` when there is a portrait. Another outfit puts the default outfit's leftover tags in the negative. Also returns `charId`, `outfitId`, `frame`. |
| `expressionImageRequest(project, presets, entry, expression, { frame = 'bust', artStyleId, dialect, strength })` | Pure. The expression sprite painted from the portrait (look reference) when there is one. Used by the codex expression sheet and the VN sprite painter. |
| `locationImageRequest(project, presets, entry, { artStyleId, fromPicture, extra, strength })` | Pure. Background frame (1280x720); `fromPicture` repaints the location's own picture (`extra` is added to the place, e.g. a time of day or weather). |
| `repeatImageRequest(asset, { providerId, prompt, negative })` | Pure. "Same again": the stored prompt, negative, seed and size sent `raw`; model and sampling numbers only when `providerId` painted it; the starting picture kept. Pictures without a record fall back to `prompt`/`negative`. `null` without a prompt. |
| `composePrompt(parts, dialect)`, `mergeTags(...lists)` | `natural`: the sentence order the app always used. `tags`: subjects, framing, expression, place, moment, style, deduplicated. |
| `sceneImageRequest(ctx, project, { text, castIds, artStyleId, useModel = true, outfits = null, locationId = '', signal })` | `image.prompt` task with rule fallback. Returns the request plus `source: 'model' \| 'rules'`, `livingPresetId`, and `error` when it fell back. Abort is rethrown. `outfits` = `{ [charId]: outfitId }` (a session's or scene's choice); the place is `locationId`, else the first location named in `text`. Both paths carry `looks` (identity pressure); a scene with no cast starts from the place's picture. |
| `ruleSceneRequest(project, presets, { text, cast, artStyleId, dialect, outfits = null, place = null })`, `subjectsBy(cast, { outfits })` | Rule scene: one character with a full-body reference starts from it (`initFrom: 'reference'`); no characters and a place with a picture starts from that picture. `subjectsBy(...).looks` = one subject record per cast member. |
| `shapeRequest(request, { dialect, quality, negative, weights, caps, look, faceProven })` | Pure; what `generateImage` does before sending. -> `{ prompt, negative, loras, face: { prompt } \| null, strength, weight, dropInit }`: dialect recompose, identity weights and `parts.emphasis` (tag profiles that read weights), quality prefix, `lookNegative` + profile negative, LoRAs when `caps.lora`, a face plan when `caps.faceFix`, one character, not a background and the face setting is `on` (or `auto` with `faceProven`). `strength` = `init.strengthPlain` for profiles without weights. `dropInit` when "Paint from references" is off and `initFrom === 'reference'`. |
| `videoSupport(ctx, { signal, refresh })` | Never throws (except when stopped). -> `{ ok, providerId, models: [{ id, name, family }], reason }`. SwarmUI: models matching `VIDEO_FAMILIES` (image-to-video builds); ComfyUI: `workflowVideo` set, valid and loading `%image%`. Other routes: `ok: false` with the reason. |
| `generateVideo(ctx, { init: { assetId \| dataUrl }, prompt, negative, seed, width, height, videoModel, frames, fps, format, signal, onProgress, meta })` -> `Asset` | Video mime (webm / mp4 / animated webp as returned). `meta = { ...meta, role: 'video', of: init.assetId, provider, model, seed, width, height, prompt, frames, fps, seconds }`. SwarmUI takes the first video model when none is given (`VIDEO_DEFAULTS`); ComfyUI runs the video workflow. `ImageError('none')` on a route without `caps.video`. |
| `listImageLoras(ctx, providerId, { refresh, signal })` | `[{ id, name, hint }]` from SwarmUI ListModels (LoRA), Automatic1111 `/sdapi/v1/loras`, ComfyUI LoraLoader; `[]` elsewhere. Cached per server for a minute. |
| `probeImageFeatures(ctx, providerId, { signal })` | After Settings > Test. -> `{ providerId, lora, loras, faceFix: true \| 'unproven' \| false, video, videoModels, weights, checkedAt }`. A1111 face pass = ADetailer listed; SwarmUI = `'unproven'` until "Test face sharpening" stored `features.faceFix: true`. |

Look lock helpers (`images-look.js`, pure):

| Export | Notes |
|---|---|
| `lookOf(entry)` | `{ identity, outfits: [{ id, name, tags, note }], defaultOutfitId, negative, loras: [{ name, weight }], triggerWords, references: { [viewId]: assetId }, saved }`. The saved look counts while `fields.visual === look.composed`; otherwise identity and the default outfit are split from `fields.visual` by `classifyTag` (`LOOK_WORDS`). |
| `setLook(entry, patch)` | Saves `fields.look` and composes `fields.visual` = identity + the default outfit. Mutates; returns `lookOf(entry)`. |
| `setReference(entry, viewId, assetId \| null)`, `referenceFor(entry, frame)` -> `{ assetId, view } \| null`, `referenceStrength(frame, { outfitChange })` | Reference sheet records and which picture a frame starts from (portrait/bust: the portrait; full-body frames: the full-body view, a sprite falls back to the portrait). |
| `outfitById(look, id)`, `currentOutfit(container, charId)`, `outfitLeftovers(entry, outfitId)`, `DEFAULT_OUTFIT_ID` | Outfit lookups; `'none'` is `LOOK_NONE_OUTFIT`. `container` is a session or a VN scene (`outfits`). |
| `characterSubject(entry, { dialect, outfitId })`, `derivedVisual(entry, dialect)`, `looksOf(holder)` | Subject record `{ id, name, line, identity: [], outfit: [], outfitId, count: 'woman' \| 'man' \| 'person', negative, loras, triggers: [] }` and where requests carry them. |
| `oppositesFor(identity)`, `lookNegative(looks, { pressure })`, `weightTag(tag, w)`, `applyWeights(prompt, looks, w, emphasis)`, `facePrompt(look, parts, dialect, w)` | Identity pressure (`LOOK_OPPOSITES`). The solo tags only with exactly one character. |
| `splitTags`, `joinTags`, `hasWord`, `classifyTag(tag)` -> `'identity' \| 'outfit'` (unknown stays identity), `splitVisual(visual)` -> `{ identity, outfit }`, `normLoras(list)`, `loraName(name, route)` | Tag helpers. |
| `lookSettings(settings)` | `settings.imageLook` over `LOOK_SETTINGS`: `{ pressure: true, weight: 1.15 (1..1.6), faceFix: 'auto' \| 'on' \| 'off', lookCheck: 'off' \| 'colours' \| 'model', repaints: 2 (0..5), writerSees: false, references: true }`. |

Look check (`images-check.js`):

| Export | Notes |
|---|---|
| `colourSignature(rgba, width, height, opts)` -> `{ hist, bins, count, mean }`, `signatureSimilarity(a, b)` -> 0..1, `compareLook(ref, cand, opts)`, `oklab(r, g, b)` | Soft trilinear Oklab histogram over `LOOK_CHECK.region` (the head), pixels with alpha < 128 skipped; histogram intersection. |
| `scoreLook({ refPixels, candPixels, mode = 'colours', ask, pass, modelPass, signal })` | -> `null` when the mode is `off`, else `{ score, passed, colours, model, traits, note }`. Mode `model` also calls `ask()`: the share of yes answers is the model score; a failed or absent model leaves the colour score with a note. Nothing to compare -> `passed: true`. |
| `askLook(ctx, { image, reference, identity, signal })`, `canModelSee(ctx, { signal })` -> `true \| false \| 'unknown'` | The `look.check` task (vision role, both pictures attached) answering yes/no per trait; `canModelSee` honours `settings.imageLook.writerSees`. |
| `lockLook({ request, paint, score, repaints = 2, step = 0.1, floor = 0.3, signal, onTry })` -> `Asset` | Paints, scores, repaints a miss with `repaintSeed(seed, n)` and the starting strength lowered by `step` (not below `floor`), keeps the best. Abort or an error after the first paint keeps the best; only a failed first paint throws. Sets `asset.meta.look = { score, passed, colours, model, traits, note, tries: [{ n, seed, strength, score, passed }] }`. |

Sets (`images-sets.js`, pure except where noted):

| Export | Notes |
|---|---|
| `linkAsset(project, baseId, kind, assetId \| null)`, `linkedAsset(project, baseId, kind)` | `project.assetLinks[baseId] = { blink?, talk?, video? }`. Mutates. |
| `livingFramesFor(project, assetId)` -> `{ base, blink, talk }` | Asset ids (null where missing). |
| `livingFramesRequest(project, presets, entry, { expression, assetId, seed, dialect, artStyleId, outfitId })` -> `{ baseAssetId, blink, talk }` | Each a request painted from the base at `LIVING_FRAMES[k].strength` (`strengthPlain` for profiles without weights), same seed, `face: false`, the frame tag in `parts.emphasis`, the frame's negative, words that contradict it removed, `meta: { role: 'frame', frame, of, expression }`. |
| `referenceSheetRequests(project, presets, entry, { views, dialect, artStyleId, outfitId })` -> `[{ view, request, waits }]` | One request per `REFERENCE_VIEWS` view; views with a strength start from the portrait and carry `lookCheck`; `meta: { role: 'reference', view, of }`. |
| `placeVariantRequest(project, presets, place, variantId, { dialect, artStyleId, strength })`, `setPlaceVariant(place, variantId, assetId \| null)`, `placePictureFor(place, variantId)` | `PLACE_VARIANTS` painted from the place's picture with its seed, `meta: { role: 'variant', variant, of }`; stored in `place.fields.variants`. |
| `pickLivingPreset(text)` -> preset id | `LIVING_HINTS` whole-word occurrences, best score wins, ties to the earlier hint, default `gentle`. |
| `seedFor(id)`, `artStyleFor(presets, project, id)`, `livingPresetFor(presets, id)`, `characterVisual(entry, { dialect })`, `locationVisual(entry)`, `ruleSceneRequest(..., { dialect })` | Builders. Art style id order: explicit, `project.settings.artStyleId`, `DEFAULT_ART_STYLE_ID`; `world.visualStyle` is appended only when neither is set. |
| `blobToDataUrl(blob)`, `dataUrlToBytes(dataUrl)`, `dataUrlMime(dataUrl)`, `sniffMime(bytes)` | Byte helpers (Node and browser). |

Routing: a local provider (`a1111`, `swarmui`, `comfyui`) with `useProxy !== false` goes straight
through `${ctx.proxyBase}/${scheme}/${host}/${path}?${query}` when `ctx.proxyBase` is set (pass
`'/api/proxy'` when the launcher's `/api/ping` answered). Everything else is fetched directly; a
fetch that fails at the network level is retried once through the proxy and that origin is then
proxied for the rest of the session (per `ctx`).

Progress and cancelling: Horde polls `/generate/check/{id}` every `pollMs` and calls
`onProgress({ wait, queue, done, processing })`; Automatic1111 polls `/sdapi/v1/progress`
(`progress` 0..1); ComfyUI polls `/history/{id}` and `/queue`; SwarmUI reports only that it is
painting. Cancelling (`signal`) stops the job on the server, not only the request: Horde `DELETE
/generate/status/{id}`, Automatic1111 `/sdapi/v1/interrupt`, SwarmUI `InterruptAll` for this
session, ComfyUI deletes a pending job or interrupts the running one, and waits until it has left
the queue. Horde's `seed` is sent as a string (the Horde API types it so).

## sim.js

| Export | Notes |
|---|---|
| `createSim(project, { seed = 1, mode = 'llm', scale, role, name, castIds, placeIds, tickMinutes, playerId })` -> `Sim` | Not attached: do `project.sim = createSim(project, ...)` (or use `createWorld`, below). Defaults: town scale, "Play god", 30-minute ticks. The 0.3.0 options are described under "Worlds at every scale". Day 1, 08:00. One agent per enabled character, placed by schedule/home for the time; needs from `NEEDS` with seeded jitter; goal = first sheet goal; `plan` = one slot per day part; relations seeded from the sheet's relation kinds/notes (lover -> high attraction, friend/ally -> positive, rival/enemy/suspect/threat -> negative, "trusts", "fears"... nudge). |
| `tickSim(ctx, project, { signal, onEvent })` -> `SimEvent[]` | One tick (SPEC 6.12). `ctx` null or `settings.mode === 'rules'` -> no model. Mode `llm`: one `sim.tick` call for up to 8 awake agents (at `settings.focusLocationId` first, then rotating), at most one `sim.talk` and one `sim.reflect`; never more than 3 calls. `onEvent` fires for each new event **after** the tick committed. |
| `SimPaused` | `code`: `call_cap` (thrown before any call when `stats.llmCalls >= settings.callCap`), `rate_limit` (`retryAfter` seconds or null), `aborted`. On `rate_limit` and `aborted` the tick is rolled back: `project.sim` is deep-equal to before. |
| `SimError` | `code`: `no_sim`, `bad_action`, `empty`. |
| `simTime(sim)` -> `{ t, day, minute, hh, mm, part, label }` | `label`: `"Day 3, 14:30 (afternoon)"`; `part` is a `DAY_PARTS` id. |
| `intervene(project, action)` -> `SimEvent` (type `user`) | `{ type: 'event', text, locationId }` (null place = everywhere; awake agents there remember at 6), `{ type: 'whisper', charId, text }` (thought, importance 8), `{ type: 'move', charId, locationId }` (wakes them), `{ type: 'need', charId, need, value }`, `{ type: 'goal', charId, goal }`. `SimError('bad_action')` for unknown type/character/place/need. |
| `worldEvent(ctx, project, { hint, signal })` -> `SimEvent` (type `world`) | `sim.event` task; place resolved tolerantly (unknown -> everywhere); counted in `stats.llmCalls` but not capped. Rate limit/abort -> `SimPaused`; other errors fall back to the hint as the event, or rethrow when there is no hint. |
| `stateDigest(project, { forIds })` -> `string` | The CHARACTERS NOW block, one paragraph per agent (<= 520 chars; ~1200 tokens for 8). Read-only. |
| `recentEvents(sim, { count = 12, locationId, charId })` | Oldest first. `charId` matches actor or target. |
| `agentView(project, charId)` (its `topMemories`, like `scoreMemories`, are `{ memory, score, recency, importance, relevance }` records: the text is `r.memory.text`) | `{ entry, agent, location, here, topMemories, relations }` or null. `relations: [{ charId, name, affinity, trust, attraction, note, words }]`, strongest first. Read-only. |
| `possess(project, charId)` -> `Session` | Adventure session as that character at their place, `castIds` = everyone there, `scenario` from the last events there, one narrator opening message; pushed to `project.play.sessions` and made active. Open the play view on it. |
| `novelise(ctx, project, { fromT, toT, focusId, words = 600, signal, onDelta })` -> `Block` | `sim.novelise` (prose, streams through `onDelta`); default range = last 40 non-system events; appended to the chapter titled "Living World" (created when missing). `SimError('empty')` when there are no events. |
| `scheduledPlace(project, charId, partId)`, `findPlaceInText(project, text)`, `recentEventLines(project, count)` | Helpers for hints and previews. |
| `tokenize`, `lexicalSimilarity`, `scoreMemories(memories, { nowT, query, top, touch = true })`, `addMemory(agent, { t, kind, text, importance, count = true })`, `pruneMemories(agent, keepMax)` | Memory stream (same semantics as SPEC 6.5; `touch: false` for read-only ranking). |

Driving the loop (UI):

```js
let timer = null, ac = null, busy = false;
async function step() {
  if (busy) return;                      // never run two ticks at once
  busy = true; ac = new AbortController();
  try {
    await tickSim(ctx, project, { signal: ac.signal, onEvent: appendToFeed });
    await saveProject(project);          // persist after every committed tick
  } catch (err) {
    if (err instanceof SimPaused) {
      stop();
      if (err.code === 'rate_limit') resumeAfter(err.retryAfter ?? 30);   // show a countdown
      if (err.code === 'call_cap') askToRaiseCapOrSwitchToRules();          // settings.callCap / settings.mode = 'rules'
    } else showError(err);
  } finally { busy = false; }
}
const start = (speed = 1) => { timer = setInterval(step, (SIM_DEFAULTS.realSecondsPerTick / speed) * 1000); };
const stop = () => { clearInterval(timer); ac?.abort(); };
```

Rules mode costs nothing and can run fast; llm mode should wait for the previous tick (the guard
above). `sim.settings.directorNote` is sent to the director every tick; `focusLocationId` puts the
characters there first in the batch (use it for the place the user is watching).

Event feed: `SimEvent.type` = `action` | `move` | `talk` (spoken lines are `Name: "text"` or
`Name to Other: "text"`) | `world` | `user` | `reflection` | `system` (plain-language notices such as
a failed model step; style them quietly). `t` is absolute sim minutes; `locationId` is null for
everywhere / system notices.

Agent extras beyond the frozen shape (preserved by `newAgent`): `activityId` (the `ACTIVITIES` id
behind `activity`, `sleep` while asleep) and `lastReflectT` (sim minute of the last reflection).

Rules-mode behaviour (no model): needs drift per `NEEDS` (sleepers do not tire, get lonely, bored or
build desire, and get hungry at half rate); characters follow their schedule's day-part places
(`"morning: ...; afternoon: ...; evening: ...; night: ..."`, place names matched case-insensitively,
longest first, then a distinctive word such as "cottage"; "home"/"work" words and the
`homeId`/`fields.ext.workId` fallbacks), walk one linked hop per tick (any place is reachable when
places are not linked), eat when hungry (supper before bed), sleep at home at night ("awake" in a
night segment keeps a character up; anyone below 4 energy dozes off where they are), seek company
when lonely, flirt only when desire is high and attraction to someone present reaches the
activity's threshold, follow goals that name a person or place, and make small talk that nudges
affinity. Routine repeats are logged only now and then, so the feed stays readable.

Model mode: characters due for bed (scheduled sleep, night, or energy below 35 at bedtime) are kept
out of the director batch and handled by the rules, so a director that never mentions sleep still
sends people home to bed. A director `moveTo` of "home", "bed" or "work" goes to that character's
own home or workplace; a named place always wins. The activity decides the needs effect, and
"watches Tobias sleep" does not put the watcher to sleep.

## Worlds at every scale (0.3.0)

The engine is split by concern; `sim.js` re-exports the pieces most callers need.

| Module | What it owns |
|---|---|
| `sim.js` | create, tick (`tickSim`, `runWorldTick`), the clock, interventions, novelise, possess |
| `sim-scale.js` | scale presets read from `SCALES` (data/simrules.js), the calendar |
| `sim-places.js` | the place tree (`fields.parentId`), routes through parents, "who is here" at any level |
| `sim-society.js` | factions, crowds, event rows with conditions and effects, items, weather, blessings |
| `sim-detail.js` | level of detail at country and world scale |
| `sim-player.js` | the roles and the player turn API |
| `sim-god.js` | the "Play god" tools, time skips, checkpoints and rewind |
| `sim-timeline.js` | the checkpoint ring |
| `sim-worlds.js` | several worlds per project |
| `sim-view.js` | read models for the World view (the UI never walks the tree or the faction state itself) |

### Scales

`sim.scale` is one of `house`, `town`, `company` (0.4.0), `city`, `country`, `world` (`SCALE_IDS`). Worlds saved before
0.3.0 are towns and run exactly as before: a town has no factions and no random event rows, so a
0.2.0 save produces the same ticks under the same seed (a regression test pins the hashes). Each
preset in `SCALES` sets the minutes a tick may cover (`ticks`, `tickDefault`), which needs drift,
whether people sleep, how far they travel per tick, whether factions and crowds act (`actors`),
level of detail (`lod`), how often the society director is asked (`societyEvery`), the chance of a
random event row per tick in rules mode (`eventChance`), crowd sizes per depth, the director's scale
note and scale-specific activity lines. A world may override any field in `sim.scaleRules`.

| Export | Notes |
|---|---|
| `scaleOf(sim)` | The preset merged with `sim.scaleRules`. |
| `tickFor(scaleId, minutes)` | A valid tick length for the scale (`tickDefault` when `minutes` is not one of its `ticks`). |
| `tickLabel(minutes)` | `"30 min"`, `"2 h"`, `"a day"`, `"a week"`, `"a season"`. |
| `calendar(day)`, `calendarLabel(scaleId, day)`, `seasonOf(day)` | 30-day months, 90-day seasons, 360-day years. Country: `"Year 1, spring, day 34"`; world: `"Year 3, autumn (month 8)"`; other scales: null (the clock label stays `"Day 3, 14:30 (afternoon)"`). `simTime(sim)` adds `calendar` at country and world scale. |
| `timeStamp(sim, t)` | A feed timestamp at the world's scale. |

### Nested places

A location's `fields.parentId` (an id, or a name that the forge links to an id) puts it inside
another: rooms in a house, districts in a city, regions in a country. Links that would make a cycle
are dropped. A world where no place has a parent is flat and behaves as in 0.2.0.

| Export | Notes |
|---|---|
| `buildTree(locs, locById)` -> `{ parent, children, depth, roots, nested }` | Built once per world view (`w.tree`). |
| `ancestors(w, id)`, `isWithin(w, id, placeId)`, `descendants(w, placeId)` | Tree questions. |
| `levelPlaces(w, levelId)` | The children of a level (null = the top level). |
| `placeAtLevel(w, id, levelId)` | The place at that level that holds `id`. |
| `breadcrumb(w, levelId)` -> `[{ id, name }]` | Top level first. |
| `peopleIn(w, sim, placeId, { awakeOnly })` | Everyone in a place or anywhere inside it; the dead are left out. |
| `route(w, from, to)`, `wanderOptions(w, from)` | Travel goes up to the common parent and down again. Moving between two places that share a parent costs `travel.cross[depth]`; a person covers `travel.perTick` per tick (more for longer ticks when `scaleWithTick`). A person on the way carries `agent.transit = { to, path, left }`. |

### Factions, crowds, events and items

At scales with `actors` (city and up) every codex entry of type `faction` becomes an actor in
`sim.factions[id] = { treasury, food, force, influence, stances: { [otherId]: { affinity, trust,
tension, war, treaty } }, goal, lastAction, leaderId, lastT }` (resources 0..100, seeded from the
entry's text, `fields.ext.start` and jitter). Each faction decides once per tick: in model mode one
`sim.society` call every `societyEvery` ticks decides for all of them (it counts toward the 3 calls
per tick), the rules decide otherwise and on any failure (`FACTION_ACTIONS` rows, scored, conditions
checked). Wars run battles. The top two levels of places carry a crowd in `sim.crowds[placeId] = {
population, mood, wealth, loyalty, traits, controllerId }` (`fields.ext.population` and
`fields.ext.controlledBy` win). Characters belong to a faction through `fields.factionId` (id or
name) and `fields.factionRole` (a role that reads as a leader makes them its leader).

Event rows (`WORLD_EVENTS` and the world's own `sim.customEvents`) have `id`, `name`, `scales`,
`subject` (`place`, `faction`, `pair`, `person`, `couple`, `world`), `weight`, `when` (conditions:
`"crowd.mood < 30"`, `"faction.food <= 20"`, `"stance.war = true"`, `"season in winter,autumn"`,
`"weather = storm"`, `"state.epidemic = true"`; paths `crowd`, `faction`, `rival`, `stance`,
`couple`, `person`, `season`, `weather`, `state`), `effects` and `lines` (`{place}`, `{faction}`,
`{rival}`, `{name}`, `{other}`, `{season}`). Effects: `"people.<need>"`, `"crowd.mood|wealth|loyalty"`,
`"crowd.population"` (percent), `"faction.<resource>"`, `"rival.<resource>"`, `"stance.<key>"`,
`"relation.<affinity|trust|attraction|note>"`, `state: { kind, ticks, severity }`, `kill` (a chance),
`controller` (the strongest other faction takes the place, or `'none'`), `leader` (a new leader),
`weather`, `memory` (importance). A user row is the same shape with its own `id` in
`sim.customEvents`; `enabled: false` switches a custom row off. Items (codex type `item`) carry
`sim.items[id] = { ownerId, locationId }`: an item follows its owner, the dead drop what they carry,
and the player can take and give items.

| Export | Notes |
|---|---|
| `RESOURCES` | `['treasury', 'food', 'force', 'influence']`. |
| `checkCondition(cond, ctx)`, `conditionsHold(row, ctx)` | The condition language above. |
| `eventRows(sim, scaleId)` | Built-in and custom rows that may fire at this scale. |
| `factionsDigest(w, sim)`, `crowdsDigest(w, sim)` | The text the society director reads. |
| `decideFaction(tc, fid)`, `stanceOf(sim, a, b)`, `factionOfChar(w, c)`, `leaderOf(w, fid)` | Helpers. |

### Level of detail and the model budget

At country and world scale (`lod`) only the place in view runs named people tick by tick: the place
the user zoomed into (`sim.focusId`, set with `setFocus`), by default the top-level place where most
people are, plus the surroundings of the main characters (`mainCharacters(sim)`: the player in
Live, and the character in `settings.followId`). Everyone else is marked `dormant` (with
`dormantSince`) and is represented by
their faction and crowd. When a dormant person's place comes into view, or a main character arrives
there, they wake up with one memory that sums up what happened while they were out of view (rules
only, no model call). This keeps a world-scale tick as cheap as a town tick.

The budget rule holds at every scale: a tick makes at most 3 model calls in total, whatever they
are for (director, conversation, reflection, the society director, a player's reply; the tick
context counts them and the rules take over once 3 are spent), the world pauses at
`settings.callCap`, and rules mode makes no model calls at all. Tools the user starts on purpose
(a world event, a newcomer written by the model, suggestions for the player, novelise) are one call
each and counted, not capped.

### Roles: Watch, Live in it, Play god

`sim.role` is `watch`, `live` or `god` (default `god`, the 0.2.0 behaviour) and can change at any
time. Watch changes nothing (novelise and possess still work); Live in it gives the user one
character (`sim.playerId`) whose moves are the player's turns; Play god allows every tool. Tools
used in the wrong role throw `SimError('not_allowed')`.

Player turn API (`sim-player.js`, what the Play package builds on):

| Export | Notes |
|---|---|
| `ROLE_IDS`, `PLAYER_KINDS` | `['watch', 'live', 'god']`; `['go', 'talk', 'do', 'wait', 'give', 'take', 'free']`. |
| `setRole(project, role, { charId })` -> `Sim` | `live` needs a living character (`charId`, else the one played before); logs a `system` line. |
| `playerView(project)` -> `{ charId, name, entry, agent, location, time, here, exits, carrying, lying, recent, sessionId }` | `here: [{ id, name, activity, asleep, feel }]` (`feel`: how they feel about the player), `exits: [{ id, name }]` (places in reach), `carrying` / `lying: [{ id, name }]`. Throws `not_allowed` outside Live, `no_player` without a living player. |
| `playerOptions(project)` -> `[{ label, kind, target, text, item? }]` | Moves without a model: talk to each person here, go to each place in reach, eat or rest when needed, take or give items, look around, wait. |
| `parsePlayerInput(project, text)` -> action | "go to the docks", "talk to Mara: hello", "tell Mara I'm leaving", `"Hello"` (to whoever is here), "take the key", "give the key to Mara", "wait"; anything else is something the player does. |
| `suggestPlayerActions(ctx, project, { signal })` | One `sim.suggest` call checked against what is possible; rules mode or any failure gives `playerOptions`. |
| `playerTurn(ctx, project, action, { signal, onEvent })` -> `{ events, reply, session }` | Applies the action, then runs one tick around the player inside the same rollback and budget. A `talk` gets a real reply (`sim.reply`, relation shifts clamped to 10 per turn; `PLAYER_REPLIES` in rules mode) and both lines are added to the player's play session (`possess` opens it; its id is kept on `sim.playerSessionId`). `reply: { charId, name, text, action }`. Rate limit and abort roll back and throw `SimPaused`. Errors: `not_allowed`, `no_player`, `bad_action`. |
| `roleName(role)` | "Watch", "Live in it", "Play god". |

A plain `tickSim` in Live keeps the player where they are (the world moves on, the player waits).

### Play god

`godAct(ctx, project, action, { signal })` -> `{ events, value }` applies one tool and logs it as a
`user` event (or the event row it starts). Only `newcomer` may call the model.

| Action | Effect |
|---|---|
| `{ type: 'weather', weather }` | A `WEATHER` id; weather has needs, crowd and faction effects. |
| `{ type: 'season', season }` | The calendar jumps to the first day of the next such season. |
| `{ type: 'bless' \| 'curse', target: { type: 'character' \| 'place' \| 'faction', id }, ticks?, power?, note? }` | A lasting modifier in `sim.modifiers` (`ticks` empty = until lifted). |
| `{ type: 'lift', modifierId }` | Ends a blessing or curse. |
| `{ type: 'disaster' \| 'plague' \| 'festival', placeId?, text? }` | Starts that event row (plague is the `epidemic` state). |
| `{ type: 'event', eventId, placeId?, factionIds?, charIds?, text? }` | Any built-in or custom row, conditions ignored. |
| `{ type: 'war' \| 'peace', factionIds: [a, b] }` | Works at any scale (the two factions become actors). |
| `{ type: 'meet', charIds: [a, b], placeId? }` | Fate brings two people together. |
| `{ type: 'feel', charIds: [a, b], feeling }` | `FEELINGS`: love, desire, hate, trust, fear (a toward b). |
| `{ type: 'kill', charId, cause? }`, `{ type: 'revive', charId }` | The dead keep `dead: true` and `diedT`; killing the player in Live switches the role to god. |
| `{ type: 'newcomer', kind: 'person' \| 'faction', hint?, placeId? }` | A model-written (`sim.newcomer`) or rules-made adult or faction, added to the codex and tagged with `fields.ext.worldId`. |
| `{ type: 'skip', ticks }` | Same as `timeSkip`. |

| Export | Notes |
|---|---|
| `GOD_TOOLS` | The action types above. |
| `timeSkip(project, { ticks, signal })` -> `{ ticks, summary, events, checkpointId }` | A checkpoint, then up to `skipMaxTicks` rules ticks, then one `world` line "Time passes (...)" with the biggest happenings and the dead. |
| `checkpoint(project, { label })` | Any role. |
| `rewind(project, checkpointId)` | God only. Restores in place (id and name kept), drops later checkpoints, logs a `system` line. |

### Checkpoints

`sim.checkpoints` is a ring of `{ id, t, tick, label, kind: 'auto' \| 'manual' \| 'skip' \| 'rewind',
bytes, state }` where `state` is the world as a JSON string without its checkpoints and with only the
last `CHECKPOINT_LOG` (200) feed lines. A tick saves one every `checkpointEvery` ticks;
`checkpointMax` and `checkpointBytes` cap the ring (oldest go first, the newest always stays). The
tick's rollback copy never copies checkpoints. `listCheckpoints(sim)` and `checkpointLimits(sim)`
(`{ every, max, bytes }`) are re-exported from `sim.js`.

### Several worlds

`project.sim` is the active world; `project.sims` holds the parked ones. Switching swaps them, so
code that reads `project.sim` keeps working. Each world has its own `id`, `name`, scale, seed,
clock, cast subset (`castIds`) and places subset (`placeIds`; a chosen place brings everything
inside it and, without a cast list, the people who live there). People and factions a god tool
added are tagged with their world (`fields.ext.worldId`) and stay out of the others; a fork adds its
id to `fields.ext.worldIds`.

| Export (`sim-worlds.js`) | Notes |
|---|---|
| `listWorlds(project)` -> `[{ id, name, scale, role, active, ticks, day, people }]` | Active first. |
| `createWorld(project, { name, activate = true, ...createSim options })` | Parks the active world. |
| `switchWorld(project, id)`, `renameWorld(project, id, name)` | |
| `duplicateWorld(project, id, { name, activate })`, `forkWorld(project, { name, activate })` | An exact copy (clock, people, memories, factions, rng states) with a new id and no checkpoints. |
| `deleteWorld(project, id)` | Deleting the active world activates the first parked one, or none. |

### Read models for the World view

| Export (`sim-view.js`) | Notes |
|---|---|
| `scaleChoices()`, `roleChoices(scale?)` | For pickers: `[{ id, name, line, ticks: [{ value, label }], tickDefault }]`, `[{ id, name, line }]`; given a scale id or a sim, the leader role is named for it (CEO, Mayor, Ruler). |
| `mapLevel(project)` -> `{ nested, levelId, focusId, crumbs, places, inner, holders, onLevel, elsewhere, dormant }` | A flat world shows every place; a nested one the children of the level the user zoomed into (a place without children shows its parent's level). `inner[placeId]`: how many places it holds; `holders[charId]`: the card at this level they appear on; `onLevel`: people standing on the level place itself. |
| `setFocus(project, placeId)` | Zoom (null = top level). At country and world scale the place in view wakes on the next tick. |
| `societyView(project)` -> `{ actors, factions, crowds, states }` | Factions with `resources`, `leader`, `holds`, `stances` (`label`: at war, peace, friendly, hostile, wary), crowds, ongoing states. |
| `worldChoices(project)` | People (with `dead`, `dormant`), places (with `depth`), factions, weather, seasons, feelings, event rows, modifiers. |
| `skipOptions(sim)` -> `[{ id, label, ticks, fast }]` | At the world's scale: an hour, until morning and a day run as fast rules ticks (`fast`); a week, a month, a season, a year (ten years at year-long ticks) are time skips with a summary. Only spans up to `skipMaxTicks` are offered. |
| `timelineView(project)` | Checkpoints newest first with `when` (the time at the world's scale). |

### Data shapes added in 0.3.0

- `Sim`: `id`, `name`, `scale`, `role`, `playerId`, `playerSessionId`, `focusId`, `castIds`,
  `placeIds`, `worldRngState` (the society, events and weather stream; people keep `rngState`),
  `factions`, `crowds`, `items`, `states` (`{ kind, placeId, severity, untilT }`), `modifiers`,
  `weather` (`{ id, sinceT }`), `scaleRules`, `customEvents`, `checkpoints`. All optional in stored
  documents; `newSim` fills them.
- `Agent`: `dead`, `diedT`, `dormant`, `dormantSince`, `transit` (all optional).
- `Project`: `sims` (parked worlds).
- Character `fields`: optional `factionId`, `factionRole`. Location `fields`: `parentId`,
  `ext.controlledBy`, `ext.population`. Faction `fields`: `goals`, `methods`, `rivalIds`,
  `ext.start` (`{ treasury, food, force, influence }`). Any entry: `ext.worldId`, `ext.worldIds`.
- Starters: optional `scale` (the scale the start screen preselects) and `art: false` (no bundled
  pictures). Starter places may name a `parent`, `controlledBy` and `population`; lore entries of
  category `faction` become faction entries; cast members may name a `faction` and `factionRole`.

## A company, and the leader (0.4.0)

A world can be a company, and at every scale the user can run it instead of watching, living in it
or playing god: the role `lead` makes them its leader, named for the scale (`LEAD_TITLES`: Head of
the house, Mayor of a town or city, CEO of a company, Ruler of a country, Sovereign of the world).
A leader gives orders (directives); people react, remember and approve or resent it. Nothing is
softened: layoffs, firing a lover, suing a rival, crushing a faction or exiling someone are ordinary
directives, and every line is data the user can edit.

| Module | What it owns |
|---|---|
| `sim-company.js` | the company block (`sim.company`): money, morale, the product, launches, offers, leaks, the dashboard read model |
| `sim-approval.js` | the leader's standing (`sim.lead`): approval, personal opinions, history, crises |
| `sim-lead.js` | the directives: what can be ordered now, applying an order, free words |
| `data/simlead.js` | `COMPANY`, `COMPANY_EVENTS`, `COMPANY_FACTION_ACTIONS`, `LEAD`, `LEAD_DIRECTIVES`, `LEAD_KEYWORDS`, `LEAD_OPTION_WORDS`, `LEAD_CRISES`, `LEAD_MEET`, `LEAD_INVESTIGATE`, `LEAD_REACTIONS` |

### The company scale

`company` sits between `town` and `city` in `SCALE_IDS`. A tick is 30 minutes to 4 hours (an hour by
default) and people keep their days: work, meals, sleep, the bar after work. Places are the offices,
floors and rooms (homes and flats stay out of the staff crowds, `noCrowd`), factions are the
departments (factions with staff) and the outside companies (a rival, investors: factions without
staff), the crowds are the staff of a floor and their mood follows the company's morale. Only the
company's own faction rows run there (`factionActions: 'own'`): budget grabs and team-ups between
departments, poaching, shipping, hype, hiring sprees, cutting corners, sabotage, price wars, lawsuits
and settlements; lawsuits and price wars run only between the company and the outside (`between`).
Each faction moves now and then (`factionChance`), a lawsuit flares up in court rarely
(`battleChance`, the `court-fight` row). The scale names faction resources Budget, Headcount, Talent
and Clout.

`sim.company` (created only at a scale with `company: true`; read from `project.world.company` over
`COMPANY.defaults`):

| Field | Notes |
|---|---|
| `name`, `productName` | `"Glasshouse"`, `"Spark 3.0"`. |
| `cash`, `revenue`, `burn`, `valuation` | Money; revenue and burn per month. Cash moves every tick by revenue minus burn. |
| `morale`, `reputation`, `product` | 0 to 100. Product is progress to the next launch; at 100 it launches by itself (a hit or a flop, by product and reputation). |
| `base`, `launches`, `raises`, `owner`, `broke`, `offer`, `leakerId`, `history` | Revenue baseline, counters, who bought the company, the broke flag, a standing offer `{ from, amount, t }` (a month), who is leaking (found by an investigation), dashboard snapshots. |

Each tick (`companyStep`): cash, product from the people at work and, in weekday office hours, the
unnamed staff (faster in a crunch), morale toward how the staff feel, the reputation and the money,
revenue toward what the reputation and launches support, valuation toward revenue times a multiple,
reputation slowly back toward 50. Company event rows (`COMPANY_EVENTS`, rules mode, `eventChance`):
deadlines, outages, bugs, new hires, resignations, poaching, promotions, office romance, exposed
affairs and secrets, leaks, lawsuits, competitor moves, investor pressure (short runway), acquisition
offers (good reputation), layoff rumours, viral moments, big clients, drinks, padded expenses, burst
pipes. Their effects use `company.<metric>` (money keys in percent of the value, the others in
points); conditions may read `company.<metric>` and `company.runway`. In model mode the director
note carries a company line, so the model colours the same numbers.

| Export (`sim-company.js`, re-exported by `sim.js`) | Notes |
|---|---|
| `companyView(sim)` -> `{ name, productName, launches, owner, broke, crunch, offer, runway, leakKnown, metrics }` | `metrics`: `[{ id, label, hint, value, text, trend: -1|0|1, good: true|false|null }]` in `COMPANY.keys` order; `trend` against the snapshot `trendSpan` ticks back; burn going up is not good. Null without a company. |
| `runwayMonths(c)` | Months of cash at the current burn; 99 when profitable. |
| `money(n)` | `"$4.2M"`, `"$940k"`. |
| `companyFacts(c)` | The metrics plus `runway`, for event conditions. |

### The leader

`setRole(project, 'lead')` or `createSim(project, { scale, role: 'lead', mode })` starts the
leader's standing; `createSim(project, { scale: 'company', role: 'lead', mode: 'rules' })` is a
ready company with its CEO in one call. `sim.lead` exists only once someone has led the world, so a
world that never had a leader draws nothing new and ticks as before.

| Field (`sim.lead`) | Notes |
|---|---|
| `approval` | 0 to 100 (starts at `LEAD.startApproval`). Each order moves it by its own amount plus 0.3 times the average shift in personal opinion; each tick it drifts toward what the opinions and the crowds' mood say. |
| `opinions` | `{ [charId]: -100..100 }`, what each person thinks of you; fades slowly. |
| `history`, `last`, `orders`, `crises`, `goal`, `council`, `treasury`, `factionId`, `since` | Approval snapshots, the latest order, counters, the goal you set, your appointees, a purse for the house and town levers, the faction you govern through (the one holding most crowds; none at the company scale). |

Below `LEAD.crisisBelow` a crisis may strike each tick (`LEAD_CRISES`, event id `lead-crisis`): the
board meets without you, a petition, a plot. Approval moves only while the role is `lead`.

| Export (`sim-lead.js`) | Notes |
|---|---|
| `leadOptions(project)` -> `[{ id, name, hint, target, choices, options, text }]` | The directives that can be given now at this scale. `target`: null, `person`, `department`, `rival`, `faction` or `place`, with `choices: [{ id, name }]`; `options`: e.g. raise or cut; `text`: null, `optional` or `required`. Rows that cannot apply are left out (peace needs a war, selling needs an offer). |
| `leadAct(ctx, project, directive, { signal, onEvent })` -> `{ events, value }` | `directive`: `{ id, targetId?, option?, text? }`, or `{ text }` / a string of free words. Applies the effects (the same `applyEffects` as event rows, plus `company.*`, `lead.approval`, `lead.treasury` and `ruler.*` for your own faction), runs the special part (hire, fire or exile, promote, launch, raise money, buy the rival, sell the company, investigate, one-on-one, appoint, guest, house meeting), logs a `user` event with `leadId`, everyone in reach remembers it, opinions shift (target, their friends and foes, a department, everyone), up to two people react out loud, approval moves. `value`: `{ id, name, option, targetId, via: 'button'|'rules'|'model', line, ok, approval, delta, extra }`. Throws `SimError('not_allowed')` outside the role. |
| `interpretDirective(project, text)` -> `{ id, targetId, option, text }` | Free words without a model: the first `LEAD_KEYWORDS` row with a word in the text, the person, faction (name or codex key) or place it names, raise or cut from `LEAD_OPTION_WORDS`. An order whose target the words do not name lands only when there is one choice (a place: the one in view); otherwise, like anything unmatched, it becomes an announcement in the user's words. |
| `leadView(project)` | `{ title, leading, approval, trend, goal, last, orders, crises, treasury, ruler, council, supporters, critics, company }` for the panel. |
| `requireLead(sim)`, `LEAD_IDS` | The gate and every directive id. |

Free words in model mode cost one `sim.directive` call (vars `world`, `time`, `title`, `scale`,
`directives`, `people`, `said`; answer `{ directive, target, option, text, line, approval, morale }`).
An unknown directive or a failed call falls back to the keyword rules; buttons never call the model.

Directives by scale (data rows; names follow the scale):

| Scale | Directives |
|---|---|
| company | hire, fire, promote, raise or cut a department's budget, crunch, a day off, launch now, raise money, cut costs, layoffs, bonuses, sue a rival, buy a rival, sell the company (with an offer), investigate the leak, announce, set a goal, one-on-one |
| town | raise or cut taxes, build, send the constables, throw a festival, appoint, banish, decree, set a goal, one-on-one |
| city | the town's, with the watch instead of constables, plus investigate, fund a faction, favour or crush a faction, negotiate, declare war, make peace (when at war) |
| country, world | the city's, with the army, exile and royal decrees |
| house | chores, raise or cut the rent, invite a guest, house meeting, kick out, house rule, set a goal, talk in private |

Fired, exiled or thrown-out people are listed in `sim.goneIds`; `buildWorld` leaves them out, their
things stay where they stood, and a rewind brings them back. The leader may skip time (`timeSkip`);
the other god tools still need `god`.

### Data shapes added in 0.4.0

- `Sim`: optional `company`, `lead`, `goneIds` (kept through checkpoints, forks and saves by the
  schema's unknown-key rule). `Agent`: optional `gone`, `goneT`. Log event: optional `leadId`.
- Scale presets: optional `company`, `factionActions: 'own'`, `noCrowd`, `resourceNames`,
  `battleEvent`, `warLines`, `factionChance`, `battleChance`. Faction rows: optional `scales`,
  `between`.
- `project.world.company`: the starting numbers of a company world.
- Starters: optional `role` (the part the World view starts you in). The `glasshouse` starter is a
  dating-app startup of eight adults in three departments, a rival, investors and a launch due in six
  weeks.
