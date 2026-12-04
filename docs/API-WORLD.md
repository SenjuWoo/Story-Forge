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
| `panelImageRequest(project, presets, page, panel, { artStyleId })` -> `{ prompt, negative, width, height, seed }` | Panel visual + visual line of every character named in the visual or bubbles + art style + panel frame. Size follows the panel's grid cell (long side 1024, multiples of 64). Seed stable per page + panel. |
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

| Export | Notes |
|---|---|
| `generateImage(ctx, { prompt, negative, width, height, seed, signal, onProgress, pollMs = 4000 })` -> `Asset` | Provider = `ctx.settings.roles.image.providerId` (null -> `pollinations`), model = `roles.image.model`. Options = `ctx.settings.imageProviders` over `IMAGE_PROVIDER_DEFAULTS`. Key = `ctx.getKey(providerId)` (OpenRouter: `getKey(imageProviders.openrouter.providerId)`). Size is fitted per provider (`fitImageSize`). Asset: `{ id, kind: 'asset', mime, dataUrl, width, height, prompt, provider, createdAt, seed }`; store it in the `assets` collection and reference its id. |
| `ImageError` | `code`: `none` (turned off / unknown provider), `network`, `auth`, `rate_limit` (`retryAfter` seconds), `failed` (`status` when HTTP), `aborted` (`name 'AbortError'`, so `isAbortError` matches). |
| `IMAGE_PROVIDERS` | `[{ id, name, free, needsKey, local, note }]`: pollinations, horde, openrouter, a1111, swarmui, none. |
| `IMAGE_PROVIDER_DEFAULTS` | `{ a1111: { baseUrl }, swarmui: { baseUrl }, openrouter: { providerId: 'openrouter' } }`. |
| `fitImageSize(providerId, w, h, { keyed })` | Horde anonymous: multiples of 64, <= 1024 a side, <= 1024x1024 area (proportional). Horde keyed: 2048 a side, 1536x1536 area. Others: multiples of 8, 64..2048. |
| `characterImageRequest(project, presets, entry, { frame = 'portrait', expression, artStyleId })` | Pure. `fields.visual` (else a line built from age/species/pronouns/appearance) + expression tags + frame + art style; frame size from `IMAGE_FRAMES`; `seed = seedFor(entry.id)` so every expression of a character shares a seed. |
| `locationImageRequest(project, presets, entry, { artStyleId })` | Pure. Background frame (1280x720). |
| `sceneImageRequest(ctx, project, { text, castIds, artStyleId, useModel = true, signal })` | `image.prompt` task with rule fallback. Returns the request plus `source: 'model' \| 'rules'`, `livingPresetId`, and `error` when it fell back. Abort is rethrown. |
| `pickLivingPreset(text)` -> preset id | `LIVING_HINTS` whole-word occurrences, best score wins, ties to the earlier hint, default `gentle`. |
| `seedFor(id)`, `artStyleFor(presets, project, id)`, `livingPresetFor(presets, id)`, `characterVisual(entry)`, `locationVisual(entry)`, `ruleSceneRequest(...)` | Builders. Art style id order: explicit, `project.settings.artStyleId`, `DEFAULT_ART_STYLE_ID`; `world.visualStyle` is appended only when neither is set. |
| `blobToDataUrl(blob)`, `dataUrlToBytes(dataUrl)`, `dataUrlMime(dataUrl)`, `sniffMime(bytes)` | Byte helpers (Node and browser). |

Provider notes: Horde polls `/generate/check/{id}` every `pollMs` and calls
`onProgress({ wait, queue, done, processing })` after each check; cancelling (`signal`) stops polling
and fires `DELETE /generate/status/{id}` best-effort. A direct fetch that fails at the network level
(CORS, local server not reachable from the page) is retried once through
`${ctx.proxyBase}/${scheme}/${host}/${path}?${query}` when `ctx.proxyBase` is set (pass `'/api/proxy'`
when the launcher's `/api/ping` answered). Horde's `seed` is sent as a string (the Horde API types it
so).

## sim.js

| Export | Notes |
|---|---|
| `createSim(project, { seed = 1, mode = 'llm' })` -> `Sim` | Not attached: do `project.sim = createSim(project, ...)`. Day 1, 08:00. One agent per enabled character, placed by schedule/home for the time; needs from `NEEDS` with seeded jitter; goal = first sheet goal; `plan` = one slot per day part; relations seeded from the sheet's relation kinds/notes (lover -> high attraction, friend/ally -> positive, rival/enemy/suspect/threat -> negative, "trusts", "fears"... nudge). |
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
