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
| `createSSEParser(onEvent)` | `{ feed(chunk), end() }`; `onEvent({ event, data, id? })`. `feed` takes strings **or `Uint8Array`** (streaming UTF-8 decode, safe mid-codepoint). Ignores `:` comments, handles CRLF/CR/LF (also split across chunks), joins multi-line data, strips BOM. `end()` dispatches a final event that lacks a trailing blank line. |
| `readSSE(response)` | Async generator of `data` strings from a fetch `Response`. Yields `'[DONE]'` too (consumer stops). Cancels the body if the consumer breaks early. |

## llm.js

| Export | Notes |
|---|---|
| `LLMError` | `code`: auth, credits, rate_limit, moderation, context, network, aborted, empty, server, bad_request, unknown. Fields: `status` (0 if none), `retryAfter` (seconds or null), `providerMessage`, `partial` (text received before a mid-stream error or abort). |
| `PROVIDER_TEMPLATES` | Frozen array: horde (default, keyless, `streaming: false`), openrouter, lmstudio, ollama, koboldcpp, llamacpp, textgen, tabby, custom, mock. Provider fields + `keyHint, keyUrl, note, defaultModel, needsKey`. Local templates have `useProxy: true`. |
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
