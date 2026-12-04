# Story Forge core API (3.1-3.8)

Compact reference for `app/js/core/`. Every module is DOM-free, has no import-time side effects
and runs under `node --test`. Import from the module named in the heading; helper files
(`llm-*.js`, `json-repair.js`, `cards-*.js`, `exporters-zip.js`) are implementation details and
everything public is re-exported by the main module. Errors are `Error` subclasses with a stable
`code`.

## util.js

| Export | Notes |
|---|---|
| `uid(prefix = '')` | prefix + 12 chars `[a-z0-9]`, crypto-backed (unbiased) when available. |
| `clamp(n, min, max)` | NaN -> `min`. |
| `deepClone(value)` | Plain data, Date, Map, Set, typed arrays, cycles. Functions/class instances copied by reference (unlike `structuredClone`). |
| `createRng(seed)` | mulberry32. `{ next(), int(n), pick(arr), chance(p), shuffle(arr), state }`. `state` is a uint32 getter/setter for save/resume. String seeds are hashed. **`shuffle` returns a new array; the input is not mutated.** `pick([])` -> `undefined`. |
| `estimateTokens(text)` | `Math.ceil(length / 3.6)`; `''`/null -> 0. |
| `renderMacros(text, vars)` | `{{name}}` -> `vars[name]` (exact, then case-insensitive; `{{ name }}` trimmed; function values are called). Unknown or null/undefined values stay as written. `{{// ...}}` removed (multi-line ok). |
| `nowIso()` | `new Date().toISOString()`. |
| `sleep(ms, signal)` | Rejects with `AbortedError` (`name 'AbortError'`, `code 'aborted'`) on abort. |
| `wordCount(text)` | Whitespace words; each CJK character (Han/Kana/Hangul) counts as one word. |
| `truncateToTokens(text, maxTokens, { from = 'start' })` | Cuts on a paragraph, sentence or word edge. **`from: 'start'` keeps the beginning (cuts the end); `from: 'end'` keeps the ending (cuts the beginning; use for history).** Fits -> unchanged; `maxTokens <= 0` -> `''`. |
| `AbortedError`, `isAbortError(err)` | Cancellation error and a check that also matches DOM `AbortError`. |

## sse.js

| Export | Notes |
|---|---|
| `createSSEParser(onEvent, onComment?)` | `{ feed(chunk), end() }`; `onEvent({ event, data, id? })`. `onComment` is a function or `{ onComment }` and receives the text of each `:` comment line (one leading space removed; AI Horde sends queue status this way). `feed` takes strings **or `Uint8Array`** (streaming UTF-8 decode, safe mid-codepoint). Without `onComment`, comments are ignored. Handles CRLF/CR/LF (also split across chunks), joins multi-line data, strips BOM. `end()` dispatches a final event that lacks a trailing blank line. |
| `readSSE(response)` | Async generator of `data` strings from a fetch `Response`. Yields `'[DONE]'` too (consumer stops). Cancels the body if the consumer breaks early. |

## llm.js

| Export | Notes |
|---|---|
| `LLMError` | `code`: auth, credits, rate_limit, moderation, context, network, aborted, empty, server, bad_request, unknown. Fields: `status` (0 if none), `retryAfter` (seconds or null), `providerMessage`, `partial` (text received before a mid-stream error or abort). |
| `PROVIDER_TEMPLATES` | Frozen array: horde (default, keyless, `streaming: true`: the Horde OpenAI endpoint streams and sends queue status as SSE comments), openrouter, lmstudio, ollama, koboldcpp, llamacpp, textgen, tabby, custom, mock. Provider fields + `keyHint, keyUrl, note, defaultModel, needsKey`. Local templates have `useProxy: true`. |
| `providerFromTemplate(templateId, partial?)` | Mutable Provider copy (`id` defaults to the template id, `templateId` recorded, hint fields dropped). null for unknown ids. |
| `templateFor(provider)` | Template by `templateId`, `id`, then kind. |
| `configureLLM({ proxyBase, fetchImpl, getKey, log })` | Merges the given keys; `configureLLM()` resets. `getKey(providerId) -> string`. `log(event)` gets diagnostics only (never keys or content). `fetchImpl` defaults to `globalThis.fetch` resolved per call. |
| `chat(request)` | -> `{ text, reasoning, usage: { promptTokens, completionTokens, cost }, model, finishReason }`. See behaviour below. |
| `listModels(provider, { signal })` | -> `ModelInfo[]` `{ id, name, context, maxOutput, free, moderated (true/false/null), vision, imageOutput, pricePrompt, priceCompletion (USD per 1M; null = unknown, 0 = free), description, queue ({ workers, queued, eta } or null) }`. |
| `stripThinking(text)` | -> `{ text, thinking }`. Handles `<think>`/`<thinking>` blocks, an unclosed opening tag (rest is thinking) and an orphan closing tag (everything before it is thinking). Unchanged input (no trim) when nothing is removed. |
| `createThinkSplitter({ onText, onThink })` | Streaming version used by `chat`: `{ push(chunk), end() }`. |
| `classifyHttpError(status, bodyText, headers)` | -> `LLMError`. `headers` may be `Headers` or a plain object. |
| `parseRetryAfter(value, now?)`, `providerMessageFrom(bodyText)` | Helpers behind classification. |
| `buildChatBody(request, stream)` | The exact JSON body `chat` sends (for a "show request" view). |
| `parseHordeStatus(text)` | Horde queue comment text -> `{ queuePosition, waitTime }` (numbers or null), or null when the text is not a status line. |
| `buildHeaders(provider, key, { json, stream })` | Request headers per provider kind. |
| `proxyUrl(url, proxyBase)`, `joinUrl(base, path)`, `isLocalProvider(provider)` | URL helpers. |
| `mapModel(raw, provider)`, `defaultMockHandler()` | Model-entry mapping; the mock's canned paragraph. |

`chat` behaviour
- Streams unless `request.stream === false` or `provider.streaming === false`.
- **`onDelta` receives the answer text exactly once in total** on every path (SSE, JSON body
  fallback, non-stream retry, non-streaming providers, mock). Think-tag content goes to
  `onReasoning` instead, as do `delta.reasoning`, `delta.reasoning_content` and
  `delta.reasoning_details[].text|summary`.
- **The returned `text` is authoritative**: replace the streamed preview with it at the end
  (an orphan `</think>` can only be detected after the fact).
- An empty stream (no text, no reasoning, no error) is retried once with `stream: false`.
- Only reasoning and no answer -> `LLMError('empty')` with a hint to raise max tokens.
- Body: `model` (omitted when empty), `messages`, `stream`, defined params only
  (`temperature, top_p, top_k, min_p, repetition_penalty, frequency_penalty, presence_penalty,
  max_tokens, stop, seed`), `response_format` from `responseFormat`. OpenRouter also gets
  `reasoning` (from `request.reasoning`) and `usage: { include: true }`. `request.extra` is merged
  last (use it for provider-specific fields such as `stream_options`).
- Keys come from `getKey(provider.id)`, falling back to `provider.apiKey` (runtime only; never
  stored). Horde sends `Bearer 0000000000` without a key.
- `request.models` (non-empty array of model ids) is sent as `body.models` instead of `model`
  (AI Horde picks any of them). The returned `model` falls back to `request.models[0]`.
- `request.onStatus({ queuePosition, waitTime })` is called for each SSE comment that
  `parseHordeStatus` recognises (Horde queue updates); other comments are ignored.
- `request.meta` is passed to `log` events only; it is never sent.
- Mock provider: `provider.handler(request) -> string | Promise<string>`; optional
  `provider.delayMs` between the ~5 chunks; usage is estimated.

`listModels` failures: a **local** provider resolves to `[]` when the server is down - a fetch
rejection, or HTTP 502/503/504 from the launcher proxy when `useProxy` is on. Everything else
rejects with `LLMError`.

## json.js

| Export | Notes |
|---|---|
| `extractJson(text)` | -> `{ ok, value, repaired, error, truncated }`. Never throws. Strict parse, fenced blocks (also unclosed), first top-level balanced span, then a lenient parse: comments, trailing/missing commas, single/smart/backtick quotes, unquoted keys, bare-word values, Python `True/False/None`, raw newlines, unescaped inner quotes, truncation (open strings are closed and kept; a dangling key or half-written literal is dropped). Only objects/arrays count as found. |
| `coerceShape(value, shape)` | -> `{ value, problems: string[] }`. Shapes: `'string' 'number' 'boolean' 'any'`, `[shape]`, `{ key: shape }`. Fills missing, converts, wraps singles into arrays, unwraps a one-element array where an object is expected, matches keys case/underscore-insensitively when the exact key is missing; keeps every original key. |
| `looksLikeRefusal(text)` | Short (<= 1200 chars) apology/decline with no JSON answer. |
| `JsonError` | `code 'json'`, fields `raw` (last output), `attempts`, `problem`. |
| `generateJson({ run, shape, retries = 1, validate })` | -> `{ value, attempts, raw, repaired }`. `run(correction)` gets `null`, then `correctionFor(problem)`. Errors thrown by `run` propagate unchanged. Value is coerced when `shape` is given. |
| `correctionFor(problem)` | The corrective instruction text (show it in the prompt inspector). |

## schema.js

| Export | Notes |
|---|---|
| `SCHEMA_VERSION` | 1. |
| `SchemaError` | `code`: `not_object`, `too_new`. |
| `ENTRY_TYPES` | `['character', 'location', 'faction', 'item', 'lore']`. |
| `newProject(partial)` `newEntry(type, partial)` `newChapter(partial)` `newBlock(kind, text, partial)` `newBeat(partial)` `newSession(partial)` `newMsg(role, text, partial)` `newVNScene(partial)` `newVNLine(type, partial)` `newMangaPage(partial)` `newSim(partial)` `newAgent(charId, partial)` `newAppSettings(partial)` | Constructors **double as normalisers**: pass a stored document and get it back complete (missing/null fields filled, wrong-typed containers replaced, nested items normalised, unknown fields kept, ids generated when missing). Id prefixes: `prj_ ent_ chp_ blk_ beat_ ses_ msg_ vns_ vnl_ pg_ pnl_ bub_ mem_ ev_ pin_ gal_ prv_`. Default project title: `'Untitled story'`. |
| `migrateProject(any)` | Deep-copies and normalises (schema-less input is treated as schema 1; future upgrade steps slot in here). Never mutates the input. |
| `migrateSettings(any)` | null/undefined -> defaults. Strips `apiKey`/`key` from providers. |
| `indexProject(project)` | `{ chapters, words, characters, entries, sessions, pages, simDay }`; words = chapter prose + non-system play messages. |
| `blockText(block)`, `msgText(msg)` | Active version text, `''` if none (out-of-range `active` clamps to the last version). |
| `chapterText(chapter, { includeDirections = false })` | Prose blocks joined by blank lines; directions as `[Direction: ...]` only when asked; notes/images never. |
| `storyText(project)` | `# Title` per chapter (`Chapter N` when untitled). |
| `getEntry(project, id)` | Entry or null. |
| `entriesOfType(project, type)`, `findEntryByName(project, name)` | Name/alias match is case-insensitive and trimmed; null when none. |
| `touch(project)` | Sets `updatedAt` and `index`; mutates and returns the project. |

`AppSettings.roles`: `writer` is `{ providerId, model }` (default: first provider, i.e. `horde`).
**`utility`, `vision` and `image` default to `null`, meaning "same as writer"**; an object with
`providerId: null` is accepted and means the same. Default `providers` is the Horde template.

SPEC 6.15 additions: `project.settings` defaults come from `data/` (`ratingId 'unbound'`,
`styleId`, `stackId`, `samplerId`, `artStyleId 'anime'`) plus `livingPresetId: null`.
`AppSettings.ui` gains `soundscape: false` and `immersive: false`; `AppSettings.imageProviders`
is merged per provider over `IMAGE_PROVIDER_DEFAULTS` (`a1111`, `swarmui`, `comfyui` with `baseUrl`
and `useProxy: true`, ComfyUI also `workflow`/`workflowImg2img`; `openrouter: { providerId }`), see
API-WORLD.md `images.js` and IMAGES.md; write it through `setImageProvider` / `setImageOption`
(`core/settings.js`). `AppSettings.defaults` is `{ ratingId, styleId, artStyleId }` (used for new
projects).

## store.js

Interface: `{ kind, list(coll), get(coll, id), put(coll, id, doc), del(coll, id) }`.

| Export | Notes |
|---|---|
| `MemoryStore` | `kind 'memory'`. Stores JSON text, so reads never alias writes. |
| `IdbStore(dbName = 'storyforge', idb = globalThis.indexedDB)` | `kind 'idb'`. Opens lazily on first call. A `meta` object store holds summaries so `list()` never loads full docs (assets). `put` stores a JSON copy. |
| `HttpStore(base = '/api/store', fetchImpl)` | `kind 'http'`. `GET {base}/{coll}`, `GET|PUT|DELETE {base}/{coll}/{id}`. |
| `detectStore({ fetchImpl, base = '/api', idb, timeoutMs = 2500, log })` | HttpStore when `GET {base}/ping` answers `{ app: 'storyforge' }` (and not `store: false`); else IdbStore if IndexedDB actually opens; else MemoryStore. |
| `StoreError` | `code`: `bad_id`, `bad_collection`, `bad_doc`, `unavailable`, `http` (+`status`), `network`. |
| `COLLECTIONS`, `summarize(id, doc)` | Allowed collections; the listing summary builder. |

Shared contract: collections `projects | presets | assets | settings`; ids `^[A-Za-z0-9_-]{1,64}$`
(checked before any I/O); **`get` of a missing doc resolves to `null`**; **`del` of a missing doc
is not an error**; **`put` resolves to `undefined`**; docs must be plain JSON objects;
**`list()` -> `[{ id, title, updatedAt, kind, index }]` sorted by `updatedAt`, newest first**
(`title = doc.title || doc.name || id`; `kind`/`index`/`updatedAt` null when absent).

## cards.js

| Export | Notes |
|---|---|
| `crc32(bytes, start?, end?)` | IEEE CRC-32 (PNG/ZIP). |
| `readPngText(bytes)` | `{ keyword: text }` from tEXt and uncompressed iTXt. Throws `CardError('bad_png')` for non-PNG. |
| `writePngText(bytes, keyword, text)` | Replaces same-keyword tEXt/iTXt, inserts before IEND. Latin-1 -> tEXt, otherwise iTXt (UTF-8). |
| `pngChunk(type, data)` | Build one chunk with CRC. |
| `cardFromPng(bytes)` | Prefers `ccv3`, then `chara`; base64 -> UTF-8 JSON (raw JSON tolerated). null when no readable card. |
| `cardToPng(bytes, entry, loreEntries = [])` | Writes `chara` (V2) and `ccv3` (V3). |
| `parseCard(json)` | Object or JSON text; V1 flat (also legacy `char_name`/`char_persona`/...), V2, V3 -> `{ character, lore }`. Throws `CardError('bad_card')`. |
| `toCardV2(entry, lore = [])`, `toCardV3(entry, lore = [])` | Card objects; lore becomes `character_book`. |
| `importWorldInfo(json)` | SillyTavern world info, `lorebook_v3`, `character_book`, or a card carrying one -> lore Entries. |
| `exportWorldInfo(entries, name)` | SillyTavern world info JSON (`{ name?, entries: { "0": {...} } }`). |
| `toCharacterBook(entries, name)` | Lore as an embedded `character_book`. |
| `importSTPreset(json)` | -> `{ stack, sampler }` (see below). Throws `CardError('bad_preset')`. |
| `bytesToBase64`, `base64ToBytes` (tolerates whitespace, URL-safe, no padding, `data:` URLs), `utf8Encode`, `utf8Decode` | Byte helpers. |
| `CardError` | `code`: `bad_png`, `bad_card`, `bad_preset`. |

Card mapping: `description` -> `fields.appearance` (whole text); `personality`, `scenario`,
`first_mes` -> `fields.firstMessage`, `alternate_greetings` -> `fields.alternateGreetings`,
`mes_example` -> `fields.speechSamples` (split on `<START>`); `creator_notes` -> `body`;
`tags` -> `tags`; V3 `nickname` -> also an alias. **`fields.ext = { extensions, data, spec? }`**:
`extensions` = the card's extensions, `data` = every other unmapped data key (`system_prompt`,
`post_history_instructions`, `creator`, `character_version`, `group_only_greetings`, unknown
keys...). Both are written back on export. Export also writes
`extensions.storyforge = { version, fields, summary, aliases, keys, always, priority }` (all
structured fields except `ext`, `expressions`, `homeId`); on import that block restores the
fields exactly, and the card `description` becomes a readable composite (`Age: ...` lines) so
other apps see everything. A character with only an appearance exports it unchanged.

World info entries: `comment`/`name` -> name, `key`/`keys` -> keys, `content` -> body,
`constant` -> always, `disable`/`enabled` -> enabled, `order`/`insertion_order` -> priority;
every other entry field (secondary keys, position, depth, selective, extensions...) is kept in
`fields.ext` and written back. Non-lore entries export with name + aliases as keys and
body (or summary) as content.

`importSTPreset`: PromptStack `{ id, name, summary, blocks }`, Block `{ id, name, kind: 'text' |
'slot', slot, role, position: 'system' | 'post_history' | 'depth', depth, enabled, content }`.
Active order = `prompt_order` entry with `character_id` 100001, else the longest. Before
`chatHistory` -> `system`, after -> `post_history`; `injection_position: 1` -> `depth` at
`injection_depth`. `worldInfoBefore/After` -> one `lore` slot, `charDescription/charPersonality/
scenario` -> one `cast` slot, `personaDescription` -> `persona` slot (slot enabled if any source
is); `dialogueExamples` dropped; other markers dropped; text prompts keep name, role, content,
enabled; macros untouched. Prompts with content that are missing from the order are appended
disabled. `sampler` has only the keys present: `temperature, top_p, top_k, min_p,
repetition_penalty, frequency_penalty, presence_penalty, max_tokens` (from `openai_max_tokens`).
SillyTavern preset files usually carry no name (the name is the filename): set `stack.name` from
the file name in the UI. ST writes `top_k: 0` / `min_p: 0` / `repetition_penalty: 1` to mean
"off"; they are imported as written.

Proxy note: with `useProxy` on, the launcher forwards only its allow-listed headers
(`Authorization, Content-Type, Accept, apikey, Client-Agent, HTTP-Referer, X-Title`), so custom
`provider.headers` outside that list are dropped on proxied requests.

## exporters.js

| Export | Notes |
|---|---|
| `storyToMarkdown(project, { includeCodex = false })` | `# Title`, `*logline*`, `## Chapter` sections; codex appendix grouped by type. Notes/directions never exported. |
| `storyToText(project)` | Underlined title and chapter headings. |
| `storyToHtml(project, { theme = 'oled', assets = {} })` | Standalone page, inline CSS, no external requests. Themes `oled` (#000), `dark`, `light`, `sepia`. `assets`: `{ [assetId]: Asset | dataUrl }` (or a Map); missing assets are skipped. `*italic*`/`**bold**` rendered. |
| `projectToJson(project, { assets = [] })` | `{ format: 'storyforge', version, exportedAt, project, assets }`, pretty-printed. |
| `projectFromJson(textOrObject)` | Bundle or bare project -> `{ project (migrated), assets }`. `ExportError` `bad_json`/`not_project`; `SchemaError` `too_new` passes through. |
| `zipStore(files, { date } = {})` | `[{ name, bytes: Uint8Array | string }]` -> store-only zip, order kept, UTF-8 names, no data descriptors/extra fields. Duplicate names throw. |
| `makeEpub(project, { assets = {}, date })` | EPUB 3: `mimetype` first/stored, `container.xml`, OPF (`dcterms:modified` without ms), `nav.xhtml` (`properties="nav"`), `toc.ncx`, title page, one XHTML per chapter, images and cover from `assets`. |
| `makeCbz(pages, { date } = {})` | Zip of `[{ name, bytes }]`, order kept. |
| `escapeHtml(s)`, `languageCode(name)` | XML/HTML escaping (drops XML-invalid control chars); `'English'` -> `'en'` (codes pass through, unknown -> `'en'`). |
| `ExportError` | `code`: `bad_json`, `not_project`. |

## settings.js

| Export | Notes |
|---|---|
| `SETTINGS_COLLECTION`, `SETTINGS_DOC_ID` | `'settings'`, `'app'`: where AppSettings live in the store. |
| `FIRST_RUN_PROVIDERS` | `['horde', 'openrouter', 'lmstudio', 'ollama', 'koboldcpp', 'mock']`. |
| `firstRunSettings()` | AppSettings with those templates; writer = horde, model `''` (automatic). |
| `loadSettings(store)` | Migrated settings; no store or no doc -> `firstRunSettings()`. **Store errors propagate** (never silently replaced by defaults). |
| `sanitizeSettings(settings)` | Copy without provider `apiKey`/`key` and without function values (a mock `handler`). |
| `saveSettings(store, settings)` | Sanitizes, puts, resolves to the stored doc. |
| `getKey(id, storage?)`, `setKey(id, key, storage?)`, `clearKey(id, storage?)` | API keys in `localStorage` under `storyforge.key.<providerId>` (pass `storage` to override). `getKey` -> `''` when storage is missing or throws; `setKey`/`clearKey` -> `true`, or `false` without storage; `setKey` with an empty key clears. |
| `resolveRole(settings, role = 'writer')` | -> `{ provider, model, providerId, role }`. utility/vision fall back to the writer (also when their provider was deleted); the writer falls back to the first provider. `'image'` never throws: `providerId` is the image provider id (default `'pollinations'`), `provider` the chat provider with that id or null. |
| `SettingsError` | `code`: `no_provider` (no chat provider at all). |

## presets.js

| Export | Notes |
|---|---|
| `PRESET_KINDS` | `rating, style, genre, stack, sampler, artStyle, livingPreset, task, tool`. |
| `createPresets(userDocs = [])` | Registry over built-ins + user docs `{ id, kind: 'preset', presetKind, data, updatedAt }`. Methods below. |
| `.list(kind)` | Built-ins in order (overrides applied), then user-only presets. |
| `.get(kind, id)` | Deep copy; unknown id -> the kind's default (tools -> an empty placeholder tool). Never undefined. |
| `.has(kind, id)`, `.isBuiltIn(kind, id)`, `.isOverridden(kind, id)` | Lookups. |
| `.upsert(kind, preset)` | Adds/replaces (an override when the id is a built-in's, merged `{ ...builtin, ...override }`). Missing id -> generated. Returns the doc to `store.put('presets', doc.id, doc)`. |
| `.remove(kind, id)` | Returns the doc id to delete, or null. Removing an override restores the built-in. |
| `.task(id)` | TASKS entry merged with an override; unknown -> `PresetError('unknown_task')`. |
| `.docs()` | All user docs. |
| `presetDocId(kind, id)` | `kind--id` with characters outside `[A-Za-z0-9_-]` replaced by `_`, max 64 (`task--write_continue`). The real id stays in `doc.data.id`. |
| `loadPresets(store)` | Registry from `store.list('presets')` + `get`. |
| `PresetError` | `code`: `bad_kind`, `unknown_task`, `bad_preset`. |

## prompt.js

Builders are pure (no model calls). Matching helpers from `prompt-render.js` are re-exported.

| Export | Notes |
|---|---|
| `buildProse(opts)` | `{ project, presets?, taskId, vars?, history?, stackId?, castIds?, session?, chapterId?, contextTokens = 8192, maxOutputTokens = 512, extraSystem? }` -> `{ messages, report }`. Stack: `stackId`, else project stack; play tasks use the roleplay stack unless the project picked a non-default stack. Slots filled (wrapped in `SLOT_HEADINGS`), macros rendered once. Depth blocks are inserted counted from the end of history, with their own `role`. Budget cuts: history to a 30% floor, lore, cast, memory, world; then history below the floor and finally the latest turn (`report.cuts` lists what happened). |
| `buildUtility(opts)` | `{ project?, presets?, taskId, vars?, images?, tail?, session?, chapterId?, ratingId?, contextTokens? }` -> `{ messages, task, report }`: one system message (JSON/TEXT/VISION system + rating when `rated` + `STORY BIBLE` digest for `digest`/`scene` + `LATEST STORY TEXT` for `scene`) and one user message (instruction + `Reply with JSON in exactly this form:` + format for json tasks; images as `image_url` parts). |
| `activateLore(project, scanText, { max = 12 })` | Enabled non-character entries (lore, faction, item, location) whose keys (or name/aliases) appear as whole words (Unicode-aware; no word boundary needed next to CJK/Thai) plus `always` entries; priority desc, then latest mention. |
| `castInPlay(project, { ids, scanText, max = 6, exclude })` | Explicit ids, then `always` characters, then characters named in `scanText` (latest mention first). |
| `storyHistory(project, { chapterId, uptoBlockId })` | Prose -> assistant, directions -> user `[Direction: ...]`; notes/images skipped. |
| `sessionHistory(project, session, { uptoMsgId })` | Messages after `summarizedUpTo`; player turns formatted by input mode; chat-mode character lines prefixed `Name: `; system -> user `[...]`. |
| `contentText(content)` | Text of a string or content-part array. |
| `renderEntry(entry, { detail = 'full' \| 'summary', project })`, `entrySummaryLine(entry)` | Codex entry as prompt text (`### Name (also called ...)` + labelled rows; empty fields omitted). |
| `buildDigest(project, { maxTokens = 600 })` | Story bible: title, premise, logline, world, rules, characters, places, outline; shrinks to fit. |
| `playerName(project, session)` | Played character, else persona name, else `'You'`; `'the reader'` without a session. |
| `formatInput(input, mode = 'do', name)` | do: name + action (`'I open the door'` -> `Ines open the door`: a leading "I" is replaced, verbs are not conjugated; input already starting with the name is kept); say: `Name says: "..."`; story: unchanged. |
| `normalizeForMatch`, `lastWordMatch`, `findTerms(text, terms)`, `characterTerms(entry)`, `entryTerms(entry)` | Matching primitives (`findTerms` -> last match index or -1). |

`report`: `{ tokens: { system, history, post, total }, budget, contextTokens, maxOutputTokens,
lore: [names], cast: [names], castDetail, historyTurns, droppedTurns, cuts: string[],
kind, taskId, stackId, sections }`. `ctx.run` adds `provider`, `model`, `messages`, `calls`.

## context.js

| Export | Notes |
|---|---|
| `createContext({ store, settings, presets, fetchImpl, keyStorage, log })` | The app context (members below). `settings` defaults to `firstRunSettings()`, `presets` to `createPresets()`. `ctx.settings`/`ctx.presets` are live: replace or mutate them and the next run uses them. |
| `ctx.run(taskId, opts)` | SPEC 6.4. opts: `project, session, vars, history, castIds, images, words, params, tail, stackId, chapterId, signal, onDelta, onReasoning, onStatus` + `validate(value) -> problem \| null` (json), `retries` (json, default 1), `extraSystem` (prose). -> `{ text, value, usage, model, report, attempts, finishReason }`. Prose: up to 3 automatic continuations on `finishReason 'length'` (streamed through `onDelta`), preface/echo lines cleaned; text still cut off after that is trimmed back to its last whole sentence (`trimIncomplete: false` keeps the fragment), so the final `text` can be shorter than what was streamed: replace the stream with it. Json: `generateJson` with one corrective retry (an `empty` answer counts as a retry). Usage is added to `project.stats`; when the provider reports none (AI Horde, some local servers) it is estimated and `usage.estimated` is true. |
| `ctx.on('call', fn)` | `{ phase: 'start' \| 'end' \| 'error', taskId, kind, role, providerId, model, models?, usage?, attempts?, calls?, ms?, error?, report? }`. Returns an unsubscribe function. |
| `ctx.models(providerId, { refresh, signal })` | Cached `listModels`; failures are not cached. A mock with a `models` array returns it. |
| `ctx.resolve(role)` | -> `{ role, provider, model, models, info, contextTokens }`. Empty model id: horde -> top 3 of `pickHordeModels` sent as `models`; openrouter -> `'openrouter/free'`; others -> first listed model; nothing -> `LLMError('bad_request')`. |
| `ctx.modelInfo(role)`, `ctx.contextLength(role)`, `ctx.contextLengthFor(info)` | ModelInfo (merged min context/maxOutput across Horde picks) or null; context tokens: `settings.contextBudget` wins (bounded by the model), else the model's (or 8192 when unknown) capped at 32000. `contextLength` never rejects. |
| `ctx.lastReport` | Report of the latest run (context meter). |
| `pickHordeModels(list, { count = 3 })` | Drops debug/embedding models and sizes under 3B; prefers context >= 4096 (falls back to the rest); sorts by workers (most first), then queue (shortest). -> top `count` ModelInfo. |
| `modelSizeB(id)` | Parameter count in billions from a model id (`'L3-70B'` -> 70), else null. |
| `cleanProse(text, instruction)`, `cleanText(text)`, `joinContinuation(a, b)` | Output cleanup used by `run`. |
| `completeProse(text, { maxLoss })`, `stripOverlap(prev, next)` | Trim a dangling last sentence (never more than `maxLoss`, default 0.4, of the text); drop a restated ending of `prev` from the start of `next` (used by `continueStory` and `writeBeat`). |

`projectMeta(project)` (the `meta.project` summary handed to mock handlers) is exported from
`context-text.js` only.

`max_tokens`: `words * 1.5 + 64` when a length is known (`opts.words`, `vars.words` or the project
length), else the task's `params.max_tokens`, else 600; clamped to the model's max output and to
half the context. Image input to a model that reports `vision: false` (OpenRouter, Horde, a mock
with `models`) rejects with `LLMError('bad_request')` before any call. A bare mock provider (no
`handler`) runs the offline demo. Keys are attached to a runtime copy of the provider only.

## memory.js

| Export | Notes |
|---|---|
| `tokenize(text)`, `lexicalSimilarity(a, b)` | Unicode word tokens without stop words; cosine of term counts (0..1). |
| `scoreMemories(memories, { nowT, query, top })` | Recency (`MEMORY.recencyDecayPerHour ^ hours`) + importance + relevance, each min-max normalised; sets `lastAccess = nowT` on the returned top. -> `[{ memory, score, recency, importance, relevance }]`. |
| `addMemory(agent, { t, kind, text, importance })` | Importance clamped 1..10; non-reflections add to `agent.importanceSince`. |
| `pruneMemories(agent, keepMax)` | Drops the least important, oldest first (reflections count +5). Returns the number dropped. |
| `summarizeChapter(ctx, project, chapter, { signal })` | memory.chapter; sets `summary`, and `title` when it is empty or `Chapter N`. -> `{ title, summary }`. |
| `updateSessionSummary(ctx, project, session, { signal, keepTurns = 12, force, contextTokens })` | Folds everything but the last `keepTurns` messages into `session.summary` when the unsummarised transcript exceeds half the writer's context (or `force`). -> `{ updated, summary, summarizedUpTo }`. |
| `updateContinuity(ctx, project, target, recentText, { signal })` | memory.continuity; writes `target.continuity`, returns it. |
| `transcript(project, session, from, to)` | Plain text of a message slice: player lines through `formatInput`, character lines prefixed `Name: `, narrator lines as written; blank lines between. |

## forge.js

| Export | Notes |
|---|---|
| `forgeProject(ctx, opts)` | `{ premise, images, genreIds, ratingId, styleId, castCount = 4, placeCount = 4, withLore, withOutline, withOpening, beats = 8, signal, onStage, onDelta }` -> Project. Stages: `vision` (when images), `concept`, `characters` and `places` (**one call per item**), `lore`, `outline`, `opening`. `onStage({ project, stage, status, detail, skip, entry?, error? })`, status `start \| progress \| done \| failed \| skipped`; call `skip()` to cancel the running stage. A failed concept falls back to a title from the premise (characters/places `skipped`); a failed item becomes a sketch entry; a failed stage never stops the rest. Abort rejects with `LLMError('aborted')`. |
| `projectFromStarter(starter)` | Complete project from a `STARTERS` item: linked relations, `fields.homeId`/`fields.ext.workId`, two-way place links, lore, outline, one prose block (the opening), rating `'unbound'`, `project.starterId`. No model calls. |
| `sparkIdeas(ctx, { genreIds, count = 4, hint, signal, seed })` | idea.spark; any non-abort failure -> `seedIdeas`. -> `[{ title, premise }]`. |
| `seedIdeas(genreIds, count, seed)` | Deterministic picks from genre seeds. |
| `genCharacter`, `genLocation`, `genLore`, `genOutline` | One task each; return entries/beats without adding them. |
| `describeImage(ctx, dataUrl, { mode = 'story' \| 'character', signal, project })` | vision.describe, or vision.character for `'character'`. -> text. |
| `applyConcept(project, concept)`, `addEntry(project, entry)`, `titleFromPremise(premise, words = 5)`, `findCharacter(project, name)` | Helpers. |
| `resolveName(project, name, { types, excludeId })` | Exact name/alias, then a unique token-cover match ("Mira" -> "Mira Lark", "The ferryman Charon Vey" -> "Charon Vey"); ambiguous -> null. |
| `linkRelations(project)`, `linkLocations(project)` | Idempotent. Relation `targetName` -> `targetId`; place `links` names -> ids, made two-way, unresolved names kept in `fields.unlinked`; character `fields.ext.home`/`work` names -> `fields.homeId`/`fields.ext.workId`. |
| `characterFromSheet`, `locationFromData`, `loreFromData`, `beatsFromData`, `normalizeName` | Model JSON -> entries. |

## write.js

All model-backed functions take `(ctx, project, opts)`. A failed call adds or changes no block,
version or beat; the only possible side effect is `ensureChapter` creating an empty "Chapter 1"
(and setting `activeChapterId`) when the story had no chapter yet. An unknown `chapterId` throws
`WriteError('not_found')`.

| Export | Notes |
|---|---|
| `continueStory(ctx, project, { chapterId, direction, words, signal, onDelta, onStatus })` | Adds a `direction` block (when given) and the new prose block **after** the call succeeds. -> Block. |
| `writeBeat(ctx, project, { beatId, chapterId, words, ... })` | Marks the beat `done` and assigns its chapter. |
| `regenerateBlock(ctx, project, { blockId, chapterId, ... })` | New active version; the direction right before steers it; the first block of chapter 1 re-runs forge.opening. |
| `rewriteSelection({ text, modeId, how })`, `expandSelection`, `shortenSelection`, `feedback` | -> string. `modeId` from `REWRITE_MODES`; `how` overrides. `feedback` without text reviews the chapter. |
| `describeSelection` | -> `{ sight, sound, smell, taste, touch, metaphor }` (string arrays). |
| `brainstorm({ topic, count })`, `suggestNext`, `twists` | -> `string[]`, `string[]`, `[{ twist, setup, fallout }]`. |
| `runTool(ctx, project, { tool, text })` | `tool` is a tool preset or its id; without text the chapter's latest text is used. |
| `finishChapter(ctx, project, chapterId)` | memory.chapter title + summary. |
| `newChapter(project, { title, beatId })`, `ensureChapter(project)` | Sync; both set `activeChapterId`. |
| `WriteError` | `code`: `not_found`, `bad_block`. |

## play.js

| Export | Notes |
|---|---|
| `startSession(ctx, project, { mode, castIds, playerId, persona, locationId, scenario, useFirstMessage = true, title, signal, onDelta, onStatus })` | Session is added and made active first. Chat with one character that has a `firstMessage`: used verbatim (`{{user}}`/`{{char}}` filled), no call. Otherwise play.open. On failure the error carries `err.session` (empty). |
| `playTurn(ctx, project, session, { input, inputMode = 'do', ... })` | Stores the raw input with `inputMode`; history excludes it; chat replies are `character` messages with a leading `Name:` label stripped. On failure the player message is removed. -> `{ player, reply, summary }`; `summary` is the background roll-up promise (never rejects; resolves `{ updated, summary, summarizedUpTo }` or `{ updated: false, error }`). |
| `continueScene(ctx, project, session, opts)` | play.continue; -> Msg. Roll-up runs in the background. |
| `regenerateReply(ctx, project, session, { msgId })` | Default: last narrator/character message. New active version; refuses player messages (`bad_message`). |
| `suggestActions(ctx, project, session)` | -> `string[]`. |
| `pickSpeakers(project, session, input)`, `sceneCast(project, session)` | Rule-based; never the player's own character. |
| `PlayError` | `code`: `not_found`, `bad_message`, `empty_input`. |

## demo.js

| Export | Notes |
|---|---|
| `demoHandler(request)` | Mock handler: deterministic per request. Json tasks -> valid JSON in the task's shape (names from `meta.project`, valid manga layout ids with matching panel counts, valid VN step types and expressions, sim numbers in range); prose/text -> templated story text naming the cast. |
| `createDemoProvider()` | `{ id: 'mock', kind: 'mock', name: 'Offline demo', handler: demoHandler, ... }`. |
| `DEMO_JSON_TASKS`, `fillShape(shape, env)`, `hashString(s)`, `demoEnv(request)` | Builder list and helpers. |

`request.meta` (built by `ctx.run`, never sent): `{ task, kind, role, shape, vars, attempt,
project: { title, premise, genreIds, ratingId, world, cast: [{ id, name, role }], places: [names] } }`.
