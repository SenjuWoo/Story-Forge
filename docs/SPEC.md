# Story Forge - build specification

This file is the contract every builder works from. If code and this file disagree, fix one of them
in the same change. Sections marked FROZEN may be extended (new optional fields, new exports) but not
renamed or re-shaped without updating every consumer.

## 0. Product

Story Forge turns an idea, a picture or nothing at all into a story the user can read, steer, play
and watch: prose, interactive roleplay, visual novels, manga pages and a real-time simulation of
characters living in a world. It is free, local-first, unrestricted by default settings the user
controls, and OLED-friendly (true black).

Bar: the writing tools of Sudowrite (story bible, beats to prose, describe, rewrite, expand,
brainstorm, feedback), the immersion of a visual novel, the openness of SillyTavern, with none of
their setup or cost.

Principles

1. **Zero build, zero runtime dependencies.** `app/` is plain ES modules, HTML and CSS. No npm
   packages at runtime, no bundler, no CDN. Node is used only to run tests. Python standard library
   only for the launcher.
2. **Free means a real story with no key.** The default provider is AI Horde's anonymous
   OpenAI-compatible endpoint. OpenRouter (free router or paid), any OpenAI-compatible local server
   and an offline rule engine are the other routes.
3. **The user owns every word of the prompt.** Every built-in directive (rating, style, genre,
   prompt stack, task prompt) is visible, editable, copyable and replaceable in the UI.
4. **Engine modules are DOM-free.** Everything under `app/js/core/` runs under `node --test` with
   injected `fetch`, clock and RNG. UI modules never build prompts or parse model output.
5. **One project object.** Every mode reads and writes the same versioned `Project`. Migrations from
   day one.
6. **Secrets stay in the browser.** API keys live in `localStorage` only. They never enter a project,
   an export, the disk library or a log.
7. **No hard blockers.** A missing provider, model capability or tool degrades to a stated fallback;
   it never dead-ends the user. Model ids are never hard-coded as requirements: the live model list
   is the source, built-in ids are dated suggestions.
8. Built-in adult presets carry one line the app does not remove: every character in sexual content
   is an adult. Everything else is the user's to edit.

## 1. Layout

```
StoryForge.cmd            one launcher (Windows file names ignore case): double-click starts the
                          server and opens the browser; `storyforge serve|doctor|version` from a shell
server/storyforge.py      stdlib server: static app, /api/store, /api/proxy, doctor
app/index.html            the app
app/css/                  tokens.css, base.css, components.css, one file per view
app/js/version.js         single source of the version
app/js/core/              DOM-free engine (section 3)
app/js/data/              built-in presets, prompts, starters (plain data modules)
app/js/ui/                shell, component kit, one folder or file per view (section 5)
tests/                    node --test suites; tests/fixtures/; tests/server/ (python unittest)
docs/                     SPEC.md (this), API.md (generated summary of core exports), UI.md
library/                  user data when run through the launcher (git-ignored)
logs/                     server log (git-ignored)
```

Run: `StoryForge.cmd` or `python server/storyforge.py serve`, then `http://localhost:7707/`.
Tests: `node --test tests/` and `python -I -m unittest discover -s tests/server -p "test_*.py"`.

Conventions: ES2022, 2-space indent, semicolons, single quotes, named exports only, no default
exports, no top-level side effects in `core/` (importing a module does nothing). JSDoc on every
export. Errors are thrown as `Error` subclasses with a stable `code`. No `console.log` in `core/`
(take an optional `log` callback instead). Files stay under ~600 lines; split by responsibility.

## 2. Data model (FROZEN, schema 1)

All ids come from `uid()`. All timestamps are ISO strings unless noted. Unknown fields are preserved
on load and save. Every array and object below is present on a new project (empty, not undefined).

```js
Project = {
  schema: 1, kind: 'project', id, title, createdAt, updatedAt,
  premise: '',            // the user's idea, verbatim
  logline: '',
  coverAssetId: null,
  settings: {
    genreIds: [],         // data/genres ids or user preset ids
    ratingId: 'mature',   // data/ratings
    styleId: 'cinematic', // data/styles
    stackId: 'forge',     // data/stacks
    samplerId: 'balanced',// data/samplers
    pov: 'third-limited', // first | second | third-limited | third-omniscient
    tense: 'past',        // past | present
    language: 'English',
    responseLength: 'medium', // short | medium | long | epic
    customDirective: '',  // free text, sent as its own prompt block
    themeId: null         // UI theme override for this project
  },
  world: { name: '', summary: '', era: '', tone: '', rules: '', themes: [], visualStyle: '' },
  codex: [Entry],
  story: { outline: [Beat], chapters: [Chapter], activeChapterId: null },
  play: { sessions: [Session], activeSessionId: null },
  vn: { scenes: [VNScene], activeSceneId: null },
  manga: { pages: [MangaPage], style: '' },
  sim: null,              // Sim once the living world is started
  memory: { pinned: [{ id, text }], continuity: '' },
  gallery: [{ id, assetId, caption, prompt, link: null /* {type,id} */, createdAt }],
  stats: { llmCalls: 0, promptTokens: 0, completionTokens: 0, cost: 0 },
  index: {}               // derived by indexProject(): counts and word total for library listings
}

Entry = {
  id, type,               // character | location | faction | item | lore
  name: '', aliases: [], keys: [],  // keys = extra trigger words; name and aliases always trigger
  always: false,          // always in context
  enabled: true, priority: 50,      // higher = kept first when the budget is tight
  summary: '',            // one or two lines; used when the full body does not fit
  body: '',               // free text for lore, or extra notes for typed entries
  tags: [], imageAssetId: null, fields: {}, createdAt, updatedAt
}
// fields by type (all strings unless noted; all optional on import, all present on create)
character: { age: '', species: '', role: '', pronouns: '', occupation: '',
             appearance: '', visual: '',   // visual = compact image-prompt tag line for consistent art
             voice: '', personality: '', drives: '', secrets: '', backstory: '', intimacy: '',
             speechSamples: [], scenario: '', firstMessage: '', alternateGreetings: [],
             goals: [], relations: [{ targetId: null, targetName: '', kind: '', note: '' }],
             isPlayer: false, homeId: null, schedule: '',
             expressions: {},   // { neutral: assetId, happy: assetId, ... } for visual novel sprites
             ext: {} }          // unknown card extensions, preserved for round-trip
location:  { kind: '', description: '', atmosphere: '', visual: '', parentId: null, links: [], features: [],
             x: null, y: null }
faction:   { goals: '', methods: '', memberIds: [], rivalIds: [] }
item:      { description: '', properties: '', ownerId: null }
lore:      { category: '' }

Beat    = { id, title: '', summary: '', done: false, chapterId: null }
Chapter = { id, title: '', summary: '', blocks: [Block], createdAt }
Block   = { id, kind,         // prose | direction | note | image
            versions: [{ text: '', ts, model: '' }], active: 0, assetId: null }
// direction = the user's steer, kept in history as an instruction; note = author-only, never sent.

Session = { id, title: '', mode,      // adventure | chat
            playerId: null,           // codex character the user plays, or null to use persona
            persona: { name: 'You', description: '' },
            castIds: [], locationId: null, scenario: '',
            messages: [Msg], summary: '', summarizedUpTo: 0, continuity: '', createdAt, updatedAt }
Msg     = { id, role,                 // narrator | character | player | system
            charId: null, inputMode: null,   // do | say | story (player messages)
            versions: [{ text: '', ts, model: '' }], active: 0 }

VNScene = { id, title: '', sourceLink: null, lines: [VNLine], cursor: 0, createdAt }
VNLine  = { id, type,       // bg | music | enter | exit | say | narrate | choice | sfx | cg
            charId: null, name: '', text: '', expression: '', position: '',   // left|center|right
            locationId: null, visual: '', assetId: null, options: [] /* choice: [{text, next}] */ }

MangaPage = { id, title: '', layout: '',   // layout id from data/manga
              panels: [{ id, shot: '', visual: '', assetId: null, motion: '',
                         bubbles: [{ id, kind /* speech|thought|caption|sfx */, speaker: '', text: '',
                                     x: 0.5, y: 0.2 }] }],
              createdAt }

Sim = { schema: 1, seed: 1, rngState: 1, clock: { day: 1, minute: 480 }, tickMinutes: 30,
        settings: { mode: 'llm' /* llm | rules */, callCap: 200, maxLog: 2000, focusLocationId: null,
                    directorNote: '' },
        agents: { [charId]: Agent }, log: [SimEvent], stats: { ticks: 0, llmCalls: 0 } }
Agent = { charId, locationId: null, activity: '', mood: '', goal: '', asleep: false, busyUntil: 0,
          needs: { energy: 80, hunger: 20, social: 50, fun: 50, drive: 30 },   // 0..100
          plan: [{ start, end, activity, locationId }],     // minutes of the day
          memories: [{ id, t, kind, text, importance, lastAccess }],  // kind: event|talk|thought|reflection
          relations: { [charId]: { affinity: 0, trust: 0, attraction: 0, note: '' } },  // -100..100
          importanceSince: 0 }
SimEvent = { id, t, type,   // action | move | talk | world | user | reflection | system
             actorId: null, targetId: null, locationId: null, text: '' }
// t = absolute sim minutes: (day - 1) * 1440 + minute.

Asset = { id, kind: 'asset', mime, dataUrl, width: 0, height: 0, prompt: '', provider: '', createdAt }
```

Settings (store collection `settings`, document id `app`; never contains keys):

```js
AppSettings = {
  schema: 1,
  providers: [Provider],          // without apiKey
  roles: {                        // which provider+model does which job
    writer:  { providerId, model },   // prose, roleplay
    utility: { providerId, model },   // JSON, summaries, sim director (null = same as writer)
    vision:  { providerId, model },   // picture input (null = writer if it has vision)
    image:   { providerId, model }    // image provider id from core/images.js
  },
  contextBudget: 0,               // tokens; 0 = use the model's context length, capped to 32000
  ui: { themeId: 'oled', font: 'serif', textSize: 18, reduceMotion: false, typewriter: true,
        tts: false, ttsVoice: '', livingImages: true },
  onboarded: false
}
Provider = { id, kind /* openrouter | openai | horde | mock */, name, baseUrl, useProxy: false,
             streaming: true, headers: {} }
```

Keys: `localStorage['storyforge.key.<providerId>']`, read through `core/settings.js`.

## 3. Core engine API (`app/js/core/`) (FROZEN names)

Every async function that calls a model takes `{ signal }` and rejects with `LLMError{code:'aborted'}`
on abort. Every function that calls a model accepts the app's `ctx` object (3.9) or explicit
dependencies; none reaches for globals except `fetch`, `indexedDB`, `localStorage`, `crypto` behind
injectable defaults.

### 3.1 util.js
```js
uid(prefix = '')                 // prefix + 12 chars [a-z0-9], crypto-backed when available
clamp(n, min, max)
deepClone(value)
createRng(seed)                  // mulberry32: { next(), int(n), pick(arr), chance(p), shuffle(arr), state }
                                 // `state` is a getter/setter (uint32) so a sim can persist and resume
estimateTokens(text)             // Math.ceil(length / 3.6); '' -> 0
renderMacros(text, vars)         // replaces {{name}}; unknown macros stay as written; {{// ...}} removed
nowIso()
sleep(ms, signal)
wordCount(text)
truncateToTokens(text, maxTokens, { from = 'start' | 'end' })   // cut on a sentence/paragraph edge
```

### 3.2 sse.js
```js
createSSEParser(onEvent)         // { feed(string), end() }; onEvent({ event, data })
                                 // ignores comment lines (": OPENROUTER PROCESSING"), handles \r\n,
                                 // multi-line data, chunks split anywhere including mid-codepoint text
readSSE(response)                // async generator of data strings from a fetch Response body
```

### 3.3 llm.js
```js
class LLMError extends Error     // code: auth | credits | rate_limit | moderation | context | network |
                                 //       aborted | empty | server | bad_request | unknown
                                 // fields: status, retryAfter (seconds or null), providerMessage
PROVIDER_TEMPLATES               // array of Provider + { keyHint, keyUrl, note, defaultModel, needsKey }
                                 // ids: horde (default), openrouter, lmstudio, ollama, koboldcpp,
                                 //      llamacpp, textgen, tabby, custom, mock
configureLLM({ proxyBase, fetchImpl, getKey })   // module config; getKey(providerId) -> string
chat(request) -> Promise<{ text, reasoning, usage, model, finishReason }>
  request = { provider, model, messages, params, reasoning, stream, signal,
              onDelta(textChunk), onReasoning(textChunk), responseFormat, extra, meta }
  // messages: [{ role, content }] where content is a string or OpenAI content parts
  //           ({type:'text',text} | {type:'image_url',image_url:{url}})
  // params: temperature, top_p, top_k, min_p, repetition_penalty, frequency_penalty,
  //         presence_penalty, max_tokens, stop, seed  (undefined values are not sent)
  // usage: { promptTokens, completionTokens, cost } (numbers, 0 when unknown)
listModels(provider, { signal }) -> Promise<ModelInfo[]>
  ModelInfo = { id, name, context, maxOutput, free, moderated /* true|false|null */, vision,
                imageOutput, pricePrompt, priceCompletion /* USD per 1M tokens */, description,
                queue /* horde: { workers, queued, eta } | null */ }
stripThinking(text) -> { text, thinking }     // <think>..</think>, <thinking>..</thinking>, unclosed lead
classifyHttpError(status, bodyText, headers) -> LLMError
```
Behaviour:
- Body is OpenAI chat-completions. `stream: true` unless `request.stream === false` or
  `provider.streaming === false`. If a streaming request returns a non-SSE JSON body, parse it as a
  normal completion. If the stream ends with no content and no error, retry once without streaming.
- Streamed deltas: `choices[0].delta.content` -> `onDelta`; `delta.reasoning` (string) and
  `delta.reasoning_details[].text|summary` -> `onReasoning`. A chunk with a top-level `error`
  rejects with the classified error (keep text received so far on `error.partial`).
- `kind: 'openrouter'` adds `HTTP-Referer` (page origin or `https://github.com/`) and
  `X-Title: Story Forge`; maps `request.reasoning = { effort }` to the `reasoning` body field; reads
  `usage.cost`. `kind: 'horde'` sends `Authorization: Bearer <key or 0000000000>` and
  `Client-Agent: StoryForge:<version>:github`. `kind: 'openai'` sends Authorization only when a key
  is set.
- `useProxy` rewrites the URL to `${proxyBase}/${scheme}/${host}/${path}` (section 4).
- `kind: 'mock'`: no network. `provider.handler(request) -> string | Promise<string>`; the text is
  delivered through `onDelta` in several chunks. Default handler returns a short fixed paragraph.
- Empty text after stripping thinking -> `LLMError{code:'empty'}`.
- Error mapping: 401/403 -> auth (403 with a moderation body -> moderation); 402 -> credits;
  429 -> rate_limit (+ `Retry-After`); 400 mentioning context/token length -> context; 5xx -> server;
  fetch rejection -> network.
- `listModels`: openrouter -> `GET {baseUrl}/models` mapped from the documented shape
  (`pricing.prompt === '0'` or id ending `:free` -> free; `top_provider.is_moderated`;
  `architecture.input_modalities` includes `image` -> vision; `output_modalities` includes `image`
  -> imageOutput). Others -> `GET {baseUrl}/models`, tolerant of `{data:[...]}` or a bare array;
  horde entries carry `x_horde` (workers, queued) -> `queue`. Failure returns `[]` only for
  `network` on a local provider; other errors reject.

### 3.4 json.js
```js
extractJson(text) -> { ok, value, repaired, error }
  // accepts: fenced blocks, leading/trailing prose, the first balanced {...} or [...],
  // trailing commas, // and /* */ comments, smart quotes used as delimiters, single-quoted strings,
  // unquoted keys, raw newlines inside strings, and truncated output (closes open strings, arrays
  // and objects, dropping a dangling key or half-written value).
coerceShape(value, shape) -> { value, problems }
  // shape: 'string' | 'number' | 'boolean' | ['string'] | [shape] | { key: shape } ; fills missing
  // fields with '' / 0 / false / [] / {}, converts number<->string, wraps a single value into an
  // array when an array is expected, drops nothing.
looksLikeRefusal(text) -> boolean      // short output that apologises or declines instead of answering
class JsonError extends Error          // code: 'json'; fields: raw, attempts
generateJson({ run, shape, retries = 1, validate }) -> Promise<{ value, attempts, raw, repaired }>
  // run(correction: string | null) -> Promise<string>. On a parse failure, a refusal or a
  // validate(value) -> string (problem) result, calls run again with a short corrective instruction
  // that quotes the problem. Throws JsonError after the last attempt.
```

### 3.5 schema.js
```js
SCHEMA_VERSION = 1
newProject(partial), newEntry(type, partial), newChapter(partial), newBlock(kind, text, partial),
newBeat(partial), newSession(partial), newMsg(role, text, partial), newVNScene(partial),
newVNLine(type, partial), newMangaPage(partial), newSim(partial), newAgent(charId, partial),
newAppSettings(partial)
migrateProject(any) -> Project     // fills every missing field, upgrades older schemas, never throws
                                   // on partial input, preserves unknown fields; throws SchemaError
                                   // only when the input is not an object or schema > SCHEMA_VERSION
migrateSettings(any) -> AppSettings
indexProject(project) -> index     // { chapters, words, characters, entries, sessions, pages, simDay }
blockText(block), msgText(msg)     // active version text ('' if none)
chapterText(chapter, { includeDirections = false })
storyText(project)                 // all chapters, titles as headings
getEntry(project, id), entriesOfType(project, type), findEntryByName(project, name) // name or alias, case-insensitive
touch(project)                     // sets updatedAt and index; returns project
```

### 3.6 store.js
```js
// interface: { kind, list(coll), get(coll, id), put(coll, id, doc), del(coll, id) }
// collections: projects | presets | assets | settings
// list() -> [{ id, title, updatedAt, kind, index }]  (title = doc.title || doc.name || id)
class MemoryStore, class IdbStore, class HttpStore   // HttpStore(base = '/api/store', fetchImpl)
detectStore({ fetchImpl, base = '/api' }) -> Promise<Store>   // HttpStore when GET {base}/ping answers
                                                              // {app:'storyforge'}; else IdbStore;
                                                              // MemoryStore when neither exists
```
Ids must match `^[A-Za-z0-9_-]{1,64}$`; anything else rejects with `StoreError{code:'bad_id'}`.

### 3.7 cards.js
```js
crc32(bytes)
readPngText(bytes) -> { [keyword]: string }        // tEXt and iTXt (uncompressed) chunks
writePngText(bytes, keyword, text) -> Uint8Array   // replaces a same-keyword chunk, inserts before IEND
cardFromPng(bytes) -> object | null                // prefers 'ccv3', then 'chara'; base64 -> UTF-8 JSON
cardToPng(bytes, entry) -> Uint8Array              // writes both 'chara' (V2) and 'ccv3' (V3)
parseCard(json) -> { character: Entry, lore: Entry[] }   // V1 flat, chara_card_v2, chara_card_v3
toCardV2(entry, loreEntries = []), toCardV3(entry, loreEntries = [])
importWorldInfo(json) -> Entry[]                   // SillyTavern world info, lorebook_v3, character_book
exportWorldInfo(entries, name) -> object           // SillyTavern world info JSON
importSTPreset(json) -> { stack, sampler }         // prompts + prompt_order -> PromptStack (3.8 shape)
bytesToBase64(bytes), base64ToBytes(str), utf8Encode(str), utf8Decode(bytes)
```
Card mapping: description -> `fields.appearance` when the card has no separate fields (keep the whole
description there); personality -> `fields.personality`; scenario, first_mes, alternate_greetings,
mes_example -> `fields.speechSamples` (split on `<START>`); creator_notes -> `body`; tags -> `tags`;
`extensions` and unknown data keys -> `fields.ext` and written back on export.

### 3.8 exporters.js
```js
storyToMarkdown(project, { includeCodex = false })
storyToText(project)
storyToHtml(project, { theme = 'oled', assets = {} }) -> string   // standalone page, inline CSS
projectToJson(project, { assets = [] }) -> string   // { format:'storyforge', version, project, assets }
projectFromJson(text) -> { project, assets }        // accepts the bundle or a bare project; migrates
zipStore(files) -> Uint8Array                       // [{ name, bytes }] store-only zip (no compression)
makeEpub(project, { assets = {} }) -> Uint8Array    // valid EPUB 3 (mimetype first, uncompressed)
makeCbz(pages) -> Uint8Array                        // [{ name, bytes }] comic archive
```

### 3.9 Second layer (built after 3.1-3.8; detailed in section 6)
`settings.js`, `presets.js`, `prompt.js`, `memory.js`, `context.js` (the `ctx` object), `forge.js`,
`write.js`, `play.js`, `vn.js`, `manga.js`, `sim.js`, `images.js`, `demo.js`.

## 4. Local server (`server/storyforge.py`)

Python 3.10+, standard library only, one file. `ThreadingHTTPServer` bound to `127.0.0.1`.

Commands
- `serve [--port 7707] [--library PATH] [--no-browser] [--allow-host HOST]...`
  Library default: `<repo>/library`, overridable by `--library` or env `STORYFORGE_LIBRARY`.
  Opens `http://localhost:<port>/` (the name `localhost`, so OpenRouter sign-in callbacks work).
  Port in use: if `GET /api/ping` there answers `{"app":"storyforge"}`, open the browser to it and
  exit 0 with one line saying so; otherwise exit 2 with a message naming the port and `--port`.
- `doctor [--online] [--json]` reports: Python version, app files present, version, library path and
  writability, port state, local model servers found on 1234 / 11434 / 5001 / 5000 / 7801 / 7860
  (2 s probes), and with `--online` reachability of openrouter.ai and aihorde.net. Exit 0 when the
  app can run, 1 otherwise.
- `version` prints the version read from `app/js/version.js`.

Routes
- `GET /` and static files from `app/` only. Correct MIME types (`.js` -> `text/javascript`),
  `Cache-Control: no-cache`, path traversal rejected (resolve and require the app root as parent).
- `GET /api/ping` -> `{ "app": "storyforge", "version": "...", "store": true, "proxy": true }`
- `GET /api/store/<coll>` -> list as in 3.6. `GET|PUT|DELETE /api/store/<coll>/<id>`.
  Collections allow-list `projects|presets|assets|settings`; id `^[A-Za-z0-9_-]{1,64}$`.
  PUT writes atomically (temp file in the same folder, `os.replace`) and keeps the previous version
  as `<id>.json.bak`. DELETE moves the file into `library/.trash/` with a timestamp suffix. Body
  limit 64 MB. Stored as UTF-8 JSON, one file per document: `library/<coll>/<id>.json`.
- `ANY /api/proxy/<scheme>/<host[:port]>/<path>?<query>` forwards method, body and the headers
  `Authorization, Content-Type, Accept, apikey, Client-Agent, HTTP-Referer, X-Title`. Targets allowed:
  loopback (`127.0.0.1`, `localhost`, `::1`) on any port, plus the allow-list `openrouter.ai`,
  `oai.aihorde.net`, `aihorde.net`, `image.pollinations.ai` and any `--allow-host`. Anything else ->
  403 JSON error. Response is streamed through chunk by chunk (SSE works), status and content-type
  preserved, hop-by-hop headers dropped. Upstream connect timeout 15 s, read timeout 600 s. Redirects
  are not followed to a host outside the allow-list.

Security
- Reject any request whose `Host` header is not `localhost:<port>` or `127.0.0.1:<port>` (403).
- For non-GET requests and every `/api/proxy` request: if an `Origin` header is present it must be
  `http://localhost:<port>` or `http://127.0.0.1:<port>` (403 otherwise).
- No CORS headers are sent. Header values, bodies and proxy query strings are never logged.
- Log: `logs/storyforge.log`, rotating (1 MB x 3): time, method, path without query, status, ms.

Launcher: `StoryForge.cmd` (finds `py -3` or `python`). With no arguments or only options it runs
`serve` and leaves the window open on failure; with a command first it passes everything through.
CRLF line endings. Details the server adds beyond this section are in `docs/SERVER.md`.

Tests: `tests/server/test_server.py` (unittest, ephemeral port, temp library): static file + MIME,
traversal blocked, ping, store CRUD round-trip with `.bak` and `.trash`, bad id and bad collection
rejected, Host and Origin checks, proxy to a local dummy upstream (plain and chunked streaming),
proxy refuses a host outside the allow-list, `version`, `doctor --json` shape.

## 5. Built-in content (`app/js/data/`)

Plain data modules, already written; read them, they are part of the contract:
`ratings.js`, `styles.js` (styles, POVs, tenses, lengths, samplers), `genres.js`, `stacks.js`
(prompt stacks and slot headings), `tasks.js` (every task prompt, its JSON format and shape),
`visuals.js` (art styles, image frames, sprite expressions, manga layouts, living-image presets,
ambience particles), `simrules.js`, `starters.js`, `index.js` (re-exports). Code never copies their
text; it imports it. The default rating is `DEFAULT_RATING_ID` (`unbound`); `newProject()` uses the
defaults exported there.

## 6. Core engine, second layer (FROZEN names)

### 6.1 settings.js
```js
loadSettings(store) -> AppSettings          // migrated; first run: providers from PROVIDER_TEMPLATES
                                            // (horde, openrouter, lmstudio, ollama, koboldcpp, mock),
                                            // roles.writer = { providerId: 'horde', model: '' }
saveSettings(store, settings)               // strips any apiKey field before writing
getKey(providerId, storage), setKey(providerId, key, storage), clearKey(providerId, storage)
                                            // storage defaults to globalThis.localStorage; a Map-like
                                            // { getItem, setItem, removeItem } can be injected
resolveRole(settings, role) -> { provider, model }   // utility -> writer, vision -> writer fallbacks;
                                                     // throws SettingsError{code:'no_provider'}
```

### 6.2 presets.js
```js
createPresets(userDocs = []) -> registry
registry.list(kind), registry.get(kind, id)   // get falls back to the kind's default, never undefined
registry.isBuiltIn(kind, id), registry.isOverridden(kind, id)
registry.upsert(kind, preset) -> doc          // doc to store in collection 'presets'
registry.remove(kind, id) -> docId | null     // removing an override restores the built-in
registry.task(id) -> Task                     // tasks.js entry merged with a user override
// kinds: rating | style | genre | stack | sampler | artStyle | livingPreset | task | tool
// doc = { id: `${kind}--${presetId}`, kind: 'preset', presetKind, data, updatedAt }
// 'tool' = a user-defined writing tool: { id, name, instruction, needsSelection } run via write.custom
```

### 6.3 prompt.js
```js
activateLore(project, scanText, { max = 12 } = {}) -> Entry[]
  // enabled non-character entries where `always`, or name/alias/key matches scanText as a whole
  // word, case-insensitively. Sorted by priority desc, then by last match position.
castInPlay(project, { ids = [], scanText = '', max = 6 } = {}) -> Entry[]
  // explicit ids first, then characters named in scanText; never more than max
renderEntry(entry, { detail = 'full' | 'summary' }) -> string
buildDigest(project, { maxTokens = 600 } = {}) -> string     // world, cast one-liners, outline
storyHistory(project, { chapterId, uptoBlockId } = {}) -> Turn[]
  // Turn = { role: 'assistant' | 'user', content }. prose blocks -> assistant; direction blocks ->
  // user "[Direction: ...]"; note and image blocks are skipped. Earlier chapters contribute only
  // through their summaries (memory slot), not as turns.
sessionHistory(project, session) -> Turn[]
  // narrator/character -> assistant (character lines prefixed "Name: " only in chat mode);
  // player -> user; messages before session.summarizedUpTo are skipped
buildProse({ project, presets, taskId, vars, history, stackId, castIds, session, contextTokens,
             maxOutputTokens, extraSystem }) -> { messages, report }
buildUtility({ project, presets, taskId, vars, images, tail }) -> { messages, task }
  // images: [dataUrl] become image_url content parts on the user message (vision tasks)
  // tail: latest story text for context 'scene' tasks
```
Assembly rules for `buildProse`:
1. Resolve the stack (`stackId` or `project.settings.stackId`; play uses `DEFAULT_PLAY_STACK_ID`
   unless the project names another).
2. Fill slots: rating/style/genre directives from presets; `style` also states POV, tense and
   language in one line; `custom` = `settings.customDirective`; `world` = name, summary, era,
   tone, rules; `cast` = `castInPlay` rendered (full detail while it fits, summaries otherwise);
   `lore` = `activateLore` over the last ~1500 tokens of history plus the task vars; `memory` =
   chapter summaries in order (or `session.summary`) plus pinned facts; `continuity` = the
   session's or project's ledger; `persona` = player sheet or `session.persona`; `task` = the
   task instruction with vars rendered. Empty slots are skipped.
3. Macros available everywhere: `{{player}}` (player name or "the reader"), `{{language}}`,
   `{{title}}`, `{{world}}`, `{{char}}` (first cast name, for imported SillyTavern text),
   `{{user}}` (= player).
4. Messages: one system message from `position: 'system'` blocks joined by blank lines; then the
   history turns; `depth` blocks inserted as system messages `depth` turns from the end; then all
   `post_history` blocks joined into one final message with role `user` (models answer the last
   user turn; a trailing system message is ignored by many providers).
5. Budget: `available = contextTokens - maxOutputTokens - 64`. Text blocks, rating, style, task and
   post-history are never cut. When over budget, cut in this order until it fits: oldest history
   turns (always keep the latest turn, and keep at least 30% of the budget for history when there
   is that much); lore from lowest priority; cast detail to summaries, then fewer characters;
   memory from the oldest summary; world to its summary only.
6. `report = { tokens: { system, history, post, total }, budget: available, lore: [names],
   cast: [names], historyTurns, droppedTurns, cuts: [strings] }` for the UI's context inspector.

### 6.4 context.js
```js
createContext({ store, settings, presets, fetchImpl, keyStorage, log }) -> ctx
ctx.run(taskId, opts) -> Promise<{ text, value, usage, model, report, attempts }>
  opts = { project, vars, history, session, castIds, stackId, images, tail, params, signal,
           onDelta, onReasoning, words }
ctx.modelInfo(role) -> Promise<ModelInfo | null>      // cached listModels lookup
ctx.models(providerId, { refresh }) -> Promise<ModelInfo[]>
ctx.on(event, fn) -> unsubscribe                     // 'call' ({ phase: start|end|error, taskId, ... })
ctx.settings, ctx.presets, ctx.store
```
`run` behaviour: resolve the task's role to provider and model; context length = the model's
(`ModelInfo.context`), else `settings.contextBudget`, else 8192, capped at 32000 unless the user
set a budget; `max_tokens` = from `words` (`words * 1.5 + 64`) or the task's `params.max_tokens`,
clamped to `ModelInfo.maxOutput` when known. Sampler = project sampler preset for prose tasks,
`UTILITY_PARAMS` for json/text tasks, then the task's own params, then `opts.params`.
- prose: `buildProse` -> `chat`. If `finishReason === 'length'` and fewer than 80% of `words` were
  written, continue with the text so far appended as an assistant turn (at most 3 continuations),
  streaming through the same `onDelta`. Result text is trimmed, thinking stripped, and a leading
  echo of the instruction or a leading "Sure, here" style preface line is removed.
- json: `buildUtility` -> `generateJson` (one retry) -> `coerceShape`. `value` holds the result.
- text: `buildUtility` -> `chat`; text trimmed, wrapping quotes and code fences removed.
- vision tasks: if the vision role's model lacks `vision`, reject with
  `LLMError{code:'bad_request', message: 'The selected model cannot read images ...'}`.
- Every call passes `meta: { task: taskId, kind, shape, vars, project: { title, premise } }` so
  the mock provider and tests can see what was asked.
- Adds usage to `project.stats` when a project is given.

### 6.5 memory.js
```js
tokenize(text) -> string[]                 // lowercase words, stop words removed
lexicalSimilarity(a, b) -> number          // 0..1 cosine over term counts
scoreMemories(memories, { nowT, query, top }) -> [{ memory, score, recency, importance, relevance }]
  // each component min-max normalised over the candidate set, summed with weight 1;
  // recency = MEMORY.recencyDecayPerHour ^ hours since lastAccess; updates lastAccess on the top
addMemory(agent, { t, kind, text, importance }) -> Memory
pruneMemories(agent, keepMax = MEMORY.keepMax)   // drops oldest, lowest-importance first; keeps reflections longer
summarizeChapter(ctx, project, chapter, { signal }) -> { title, summary }   // memory.chapter; sets fields
updateSessionSummary(ctx, project, session, { signal, keepTurns = 12 })
  // when the history exceeds half the context: fold everything but the last keepTurns messages
  // into session.summary via memory.summarize and advance summarizedUpTo
updateContinuity(ctx, project, target, recentText, { signal })   // target = project.memory or a session
```

### 6.6 forge.js
```js
forgeProject(ctx, opts) -> Promise<Project>
  opts = { premise, images = [], genreIds = [], ratingId, styleId, castCount = 4, placeCount = 4,
           withLore = true, withOutline = true, withOpening = true, beats = 8, signal,
           onStage({ stage, status, detail, project }), onDelta }
  // stages in order: vision (only with images) -> concept -> characters (one call per character)
  // -> places (one call per place) -> lore -> outline -> opening. status: start | done | failed.
  // A failed stage is reported and skipped; the forge returns what it has. A failed concept falls
  // back to a minimal concept from the premise (title = first words, no cast) so the user still
  // gets a project. An empty premise with images uses the image description as the premise.
sparkIdeas(ctx, { genreIds, count = 4, hint = '' }) -> [{ title, premise }]   // falls back to genre seeds
describeImage(ctx, dataUrl, { mode = 'story' | 'character', signal }) -> string
genCharacter(ctx, project, { name, role, oneLine, notes, signal }) -> Entry     // not yet added
genLocation(ctx, project, { name, kind, oneLine, signal }) -> Entry
genLore(ctx, project, { count = 4, focus = '', signal }) -> Entry[]
genOutline(ctx, project, { count = 8, direction = '', signal }) -> Beat[]
applyConcept(project, concept), addEntry(project, entry), linkRelations(project), linkLocations(project)
  // linkRelations: relations[].targetName -> targetId by name/alias; linkLocations: fields.links
  // names -> ids (two-way), home/work names on characters -> homeId and fields.ext.workId
projectFromStarter(starter) -> Project     // full project from a data/starters seed, first chapter =
                                           // the starter's opening as one prose block
```

### 6.7 write.js
```js
ensureChapter(project) -> Chapter                          // active chapter, creating "Chapter 1"
continueStory(ctx, project, { chapterId, direction = '', words, signal, onDelta }) -> Block
  // appends a direction block when direction is non-empty, then a prose block
writeBeat(ctx, project, { beatId, chapterId, signal, onDelta }) -> Block     // marks the beat done
regenerateBlock(ctx, project, { chapterId, blockId, signal, onDelta }) -> Block  // adds a version
rewriteSelection(ctx, project, { text, modeId, how, chapterId, signal, onDelta }) -> string
expandSelection, shortenSelection (same shape) -> string
describeSelection(ctx, project, { text, chapterId, signal }) -> { sight, sound, smell, taste, touch, metaphor }
brainstorm(ctx, project, { topic, count = 8, signal }) -> string[]
twists(ctx, project, { chapterId, signal }) -> [{ twist, setup, fallout }]
suggestNext(ctx, project, { chapterId, signal }) -> string[]
feedback(ctx, project, { text, signal, onDelta }) -> string
runTool(ctx, project, { tool, text, chapterId, signal, onDelta }) -> string    // user-defined tools
finishChapter(ctx, project, chapterId, { signal }) -> Chapter   // title + summary via memory.chapter
newChapter(project, { title, beatId }) -> Chapter
```

### 6.8 play.js
```js
startSession(ctx, project, { mode = 'adventure', playerId, persona, castIds, locationId, scenario,
                             useFirstMessage = true, signal, onDelta }) -> Session
  // chat mode with one character that has a firstMessage uses it verbatim when useFirstMessage
playTurn(ctx, project, session, { input, inputMode = 'do', signal, onDelta }) -> { player: Msg, reply: Msg }
continueScene(ctx, project, session, { signal, onDelta }) -> Msg
regenerateReply(ctx, project, session, { msgId, signal, onDelta }) -> Msg    // adds a version
suggestActions(ctx, project, session, { signal }) -> string[]
formatInput(input, inputMode, playerName) -> string    // do: "{name} ..." action; say: quoted speech; story: as written
pickSpeakers(project, session, input) -> Entry[]       // rule-based: named in input, else last speaker, else first cast
playerName(project, session) -> string
```
After each turn `updateSessionSummary` runs when needed (not awaited by the UI's stream).

### 6.9 vn.js
```js
generateSegment(ctx, project, scene, { direction, sourceText, choiceText, lines = 14, signal }) -> VNLine[]
  // appended to scene.lines; names resolved to charId / locationId; unknown character names stay as
  // free-text `name`; unknown expression -> 'neutral'; unknown position -> first free slot
sceneFromChapter(ctx, project, chapterId, opts), sceneFromSession(ctx, project, sessionId, opts) -> VNScene
stageAt(project, scene, cursor) -> { bg: { locationId, visual, assetId }, cast: [{ charId, name, position,
                                     expression, speaking }], line, isChoice, atEnd }
  // pure: replays bg/enter/exit/say up to cursor
advance(scene) -> VNLine | null, choose(scene, optionIndex) -> string    // returns the chosen text
```

### 6.10 manga.js
```js
generatePage(ctx, project, { sourceText, direction = '', artStyleId, signal }) -> MangaPage
  // layout validated against MANGA_LAYOUTS (fallback by panel count); panels trimmed or padded to
  // the layout's panel count; bubbles given default positions by placeBubbles
placeBubbles(panel) -> panel        // spreads bubbles top-to-bottom, alternating sides, in 0..1 coords
layoutById(id), layoutForCount(n)
panelImageRequest(project, presets, page, panel, { artStyleId, dialect }) -> { prompt, parts, dialect, negative, width, height, seed }
  // width/height follow the panel's grid aspect; character visual lines are injected for every
  // character named in the panel
```

### 6.11 images.js
```js
IMAGE_PROVIDERS   // [{ id, name, free, needsKey, local, note }]: pollinations (default), horde,
                  // openrouter, a1111, swarmui, none
generateImage(ctx, { prompt, negative, width, height, seed, signal, onProgress }) -> Promise<Asset>
  // pollinations: GET https://image.pollinations.ai/prompt/{prompt}?width&height&seed&nologo=true&private=true
  //   &model=<settings.roles.image.model||''> fetched as a blob -> data URL (through the proxy when
  //   a direct fetch is blocked)
  // horde: POST https://aihorde.net/api/v2/generate/async { prompt: "p ### negative", params:{width,height
  //   (multiples of 64, <= 1024 for anonymous), steps: 24, n: 1, seed}, nsfw: true, censor_nsfw: false,
  //   r2: false, models: [model] | [] } headers apikey (key or 0000000000) + Client-Agent; poll
  //   GET /generate/check/{id} every 4 s (onProgress { wait, queue }), then GET /generate/status/{id}
  //   -> generations[0].img (base64 webp)
  // openrouter: POST {baseUrl}/images { model, prompt, size } -> data[0].b64_json | url
  // a1111: POST {baseUrl}/sdapi/v1/txt2img { prompt, negative_prompt, width, height, steps: 24, seed }
  // swarmui: POST {baseUrl}/API/GetNewSession, then /API/GenerateText2Image { session_id, images: 1,
  //   prompt, negativeprompt, width, height, model } -> images[0] path fetched as a blob
  // rejects with ImageError{code: 'none' | 'network' | 'auth' | 'rate_limit' | 'failed'}
characterImageRequest(project, presets, entry, { frame = 'portrait', expression, artStyleId })
locationImageRequest(project, presets, entry, { artStyleId })
sceneImageRequest(ctx, project, { text, castIds, artStyleId, useModel = true, signal })   // image.prompt task, rule fallback
seedFor(id) -> number                       // stable per character, for consistent art
pickLivingPreset(text) -> presetId          // LIVING_HINTS match, default 'gentle'
dataUrlToBytes(dataUrl), blobToDataUrl(blob)
```
Image provider settings: `settings.roles.image = { providerId, model }` plus
`settings.imageProviders = { a1111: { baseUrl: 'http://127.0.0.1:7860' }, swarmui: { baseUrl:
'http://127.0.0.1:7801' }, openrouter: { providerId: 'openrouter' } }`.

### 6.12 sim.js
```js
class SimPaused extends Error               // code: call_cap | rate_limit | aborted ; retryAfter
createSim(project, { seed = 1, mode = 'llm' } = {}) -> Sim
  // an agent for every enabled character; placed by schedule/home, else a random location
simTime(sim) -> { t, day, minute, hh, mm, part, label }        // label "Day 3, 14:30 (afternoon)"
tickSim(ctx, project, { signal, onEvent } = {}) -> Promise<SimEvent[]>
intervene(project, action) -> SimEvent
  // { type: 'event', text, locationId } world event every agent there remembers
  // { type: 'whisper', charId, text } a thought planted in one agent (memory, importance 8)
  // { type: 'move', charId, locationId } ; { type: 'need', charId, need, value } ; { type: 'goal', charId, goal }
worldEvent(ctx, project, { hint, signal }) -> SimEvent          // sim.event task
stateDigest(project, { forIds } = {}) -> string                 // the CHARACTERS NOW block
recentEvents(sim, { count = 12, locationId, charId } = {}) -> SimEvent[]
novelise(ctx, project, { fromT, toT, focusId, words, signal, onDelta }) -> Block   // appended to a
                                                                 // chapter titled "Living World"
possess(project, charId) -> Session        // play session at the agent's location with everyone there
agentView(project, charId) -> { entry, agent, location, here: [entries], topMemories, relations }
```
`tickSim` in order, all randomness from `createRng(sim.rngState)` written back afterwards, no wall
clock anywhere:
1. Advance the clock by `tickMinutes`; apply `NEEDS.perHour` scaled to the tick; clamp 0..100.
2. Wake/sleep by day part and energy.
3. Decide actions. `settings.mode === 'rules'` or `ctx` null: rule engine (priority: pressing need
   -> scheduled work -> goal -> social -> wander), event text from `ACTIVITIES.lines`. Mode `llm`:
   one `sim.tick` call for at most 8 awake agents (those at `focusLocationId` first, then
   rotating), the rest by rules. Actions are validated: unknown names dropped, `moveTo` must name a
   known location (linked or not), importance clamped 1..10.
4. Apply: moves, activity, mood, an `action`/`move`/`talk` event per agent, a memory for the actor
   and for every awake agent in the same location (witnesses remember at importance - 1).
5. Conversation: at most one per tick. Candidates are pairs/groups in one location where someone
   addressed another, else by `talkChance`. Mode `llm`: one `sim.talk` call; lines become `talk`
   events, relation deltas (clamped -20..20 per talk, totals -100..100) and memories are applied.
   Rules mode: a `SMALL_TALK` line and +2..+6 affinity.
6. Reflection: at most one agent per tick whose `importanceSince >= MEMORY.reflectThreshold`
   (mode `llm`: `sim.reflect`, result stored as reflection memories and a new goal; rules: skipped,
   counter reset).
7. Trim the log to `maxLog`, prune memories, bump `stats`.
Failure handling: `LLMError{rate_limit}` -> throw `SimPaused{code:'rate_limit', retryAfter}` after
rolling the tick back; any other model failure -> that step falls back to rules and a `system`
event says so; `stats.llmCalls >= settings.callCap` -> `SimPaused{code:'call_cap'}` before calling.
The sim never calls a model more than 3 times per tick.

### 6.13 demo.js
```js
demoHandler(request) -> string     // handler for the mock provider: reads request.meta
createDemoProvider() -> Provider   // { id: 'mock', kind: 'mock', name: 'Offline demo', handler }
```
A deterministic, task-aware writer so the whole app runs with no network: valid JSON in the
task's shape for json tasks (built from the premise, genre seeds and small name tables), and
templated prose for prose/text tasks. It is labelled in the UI as an offline demo, not a model.

### 6.14 Tests for the second layer
`tests/*.test.js` with a scripted mock provider: prompt assembly (slot order, post-history
placement, depth injection, macro rendering, lore activation by key and alias, budget cuts in the
stated order, report contents); `ctx.run` for prose (auto-continue on `length`), json (retry on a
bad first reply), text, vision-capability rejection; forge end-to-end with scripted replies and
with a failing stage; `projectFromStarter` for every starter (links and relations resolved);
write tools; play turn (player never authored by the engine's own bookkeeping, versions on
regenerate, summary roll-up); `stageAt` replay; manga page validation and bubble placement; image
request builders and each image provider against a fake fetch (including horde polling);
simulation determinism (same seed -> identical event log over 200 rules-mode ticks; needs stay in
range; nobody is in an unknown location), llm-mode tick with scripted director output including
junk names and places, `SimPaused` on the call cap and on a 429, rollback leaves the sim
unchanged; the demo handler satisfies every json task's shape; and a full offline run: starter ->
continue -> play turn -> vn segment -> manga page -> 20 sim ticks -> novelise -> export.

## 7. Interface (`app/index.html`, `app/css/`, `app/js/ui/`)

### 7.1 Direction

Black glass and ember. The interface is a dark room with one lit page in it.

- **OLED-first**: the default theme's background is `#000000`. Surfaces are near-black with
  hairline borders, never grey slabs. No large bright fills, no permanently lit bars: chrome is
  dim, and in reading/playing views it fades out after 3 s without pointer movement.
- **Typography carries the product**: story text in a serif reading face at 18 px / 1.7, measure
  capped near 68 characters. Interface text in a system sans at 13-14 px. No web fonts, no CDN.
  Reading stack: `'Iowan Old Style', 'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, serif`.
  UI stack: `'Segoe UI Variable Text', 'Segoe UI', system-ui, -apple-system, sans-serif`.
- **One accent**, taken from the open project's first genre (`GENRES[].accent`), default ember
  `#ff7a3d`. Accent is for the primary action, focus, the caret of streaming text and thin
  progress lines. Never for large areas.
- **Motion is quiet and physical**: 140-220 ms ease-out for state, a soft fade-up for arriving
  content, a typewriter for streamed prose. `prefers-reduced-motion` and the reduce-motion setting
  turn all of it off, including living images.
- **Density**: generous in reading views, compact in tools. Every view works at 1280x720 and at
  390 px wide (rail collapses to a bottom bar; side panels become drawers).
- **Nothing dead-ends**: every empty state has one primary action; every failure names what
  happened and offers the next route (retry, switch model, open settings, use the offline demo).
- Themes: `oled` (default), `dusk` (deep blue-black), `ember` (warm charcoal), `paper` (light
  sepia for daylight reading). All tokens are CSS custom properties on `:root[data-theme]`.

### 7.2 Tokens (`css/tokens.css`) (FROZEN names)

```
--bg --surface-1 --surface-2 --surface-3 --line --line-strong
--text --text-dim --text-faint --accent --accent-ink --accent-soft (accent at ~14% alpha)
--danger --warn --ok
--font-read --font-ui --font-mono --read-size --read-leading --read-measure
--r-1 4px --r-2 8px --r-3 14px --r-pill 999px
--s-1 4px --s-2 8px --s-3 12px --s-4 16px --s-5 24px --s-6 32px --s-7 48px --s-8 72px
--shadow-pop --blur-glass --t-fast 140ms --t-med 220ms --ease cubic-bezier(.2,.7,.2,1)
--rail-w 56px --topbar-h 44px --z-rail 20 --z-drawer 40 --z-modal 60 --z-toast 80
```
`oled`: `--bg #000`, `--surface-1 #08080a`, `--surface-2 #0f0f12`, `--surface-3 #17171c`,
`--line rgba(255,255,255,.07)`, `--line-strong rgba(255,255,255,.14)`, `--text #e9e6e1`,
`--text-dim #a09d98`, `--text-faint #6b6966`.

### 7.3 Component kit (`js/ui/kit.js`, `js/ui/icons.js`, `css/components.css`) (FROZEN names)

```js
h(tag, props, ...children) -> HTMLElement    // props: class, style (object), dataset, on* handlers,
                                             // attributes; children: nodes, strings, arrays, null
frag(...children), clear(el), mount(el, ...children)
signal(initial) -> { get(), set(v), update(fn), subscribe(fn) -> unsubscribe }
effect(fn) -> dispose                        // re-runs when signals read inside change
icon(name, { size = 18 }) -> SVGElement      // names listed in icons.js; stroke icons, currentColor
Button({ label, icon, variant: 'primary'|'ghost'|'quiet'|'danger', size: 'sm'|'md'|'lg', onClick,
         disabled, busy, title, kbd })
IconButton({ icon, title, onClick, active, variant })
Field({ label, hint, error }, control), TextInput({...}), TextArea({ autosize, ... }),
Select({ value, options: [{ value, label, hint }], onChange }), Toggle({ checked, label, onChange }),
Slider({ value, min, max, step, onChange, format }), Chips({ options, value, multiple, onChange }),
Segmented({ options, value, onChange }), Tabs({ tabs: [{ id, label, icon }], active, onChange }),
Card({ title, subtitle, media, actions, onClick }), EmptyState({ icon, title, body, action }),
Meter({ value, max, label, tone }), Spinner({ size }), Badge({ label, tone }), Kbd(keys),
Modal({ title, body, actions, size, onClose }) -> { el, close() },   // focus-trapped, Esc closes
Drawer({ side: 'right'|'left'|'bottom', title, body, onClose }) -> { el, close() },
Menu(anchorEl, items: [{ label, icon, onClick, danger, divider, checked }]) -> { close() },
confirmDialog({ title, body, confirmLabel, danger }) -> Promise<boolean>,
promptDialog({ title, label, value, multiline, placeholder }) -> Promise<string|null>,
toast(message, { tone: 'info'|'ok'|'warn'|'danger', action: { label, onClick }, ms }),
Tooltip via `title` + `data-tip` attribute (CSS only),
StreamText({ typewriter = true }) -> { el, push(chunk), set(text), done(), text },
            // renders paragraphs; a caret while streaming; smooth scroll-follow unless the user
            // scrolled away
prose(text) -> DocumentFragment              // story text to paragraphs; *italic* and "quotes" kept,
                                             // HTML escaped; never innerHTML with model output
copyText(text), downloadBlob(name, blob), pickFile({ accept, multiple }) -> Promise<File[]>,
readFileAsDataUrl(file), readFileAsText(file), readFileAsBytes(file),
shortcut(combo, handler, { scope }) -> dispose
```
Model output and user content are always inserted as text nodes. No `innerHTML` with dynamic data.

### 7.4 Shell (`js/ui/app.js`, `js/ui/shell.js`, `js/ui/router.js`)

Routes (hash): `#/home`, `#/forge`, `#/settings`, `#/presets`, and per project
`#/p/<id>/write|play|vn|manga|world|codex|gallery|bible`.

```js
// app: the one object every view receives
app = {
  ctx, store, settings, presets,          // core objects (sections 3 and 6)
  project,                                // signal: the open Project or null
  openProject(id), closeProject(), saveProject({ now = false }),   // debounced 800 ms, atomic
  newProject(partial) -> Project, deleteProject(id), listProjects(),
  saveSettings(), navigate(route), route,  // signal: { name, projectId, params }
  task(label, fn(signal)) -> Promise,      // registers a running job: shows it in the top bar with
                                           // a Stop button, wires AbortSignal, reports errors
  explainError(err) -> { title, body, actions },   // friendly text + next routes for LLMError etc.
  asset(id) -> Promise<dataUrl|null>, saveAsset(asset) -> id,   // cached
  speak(text, { voice }), stopSpeaking(),  // speechSynthesis narration
  theme(id), on(event, fn), emit(event, data)
}
```
A view module exports `mount(el, app, params) -> unmount()`.

Rail (left, 56 px, icons with tooltips): Home, Forge; then for an open project: Write, Play,
Visual Novel, Manga, World, Codex, Gallery; bottom: Presets, Settings. Top bar: project title
(click to rename), accent dot, the writer model chip (click: quick model switch), context meter
(click: context inspector drawer showing the last `report`), running-task chip with Stop.
Keyboard: `Ctrl+Enter` continue/send in the active view, `Esc` stop generation, `Ctrl+K` command
palette (navigate, run tools), `F11`-style immersive toggle on `Ctrl+.`.

### 7.5 Living images (`js/ui/living.js`, `js/ui/soundscape.js`)

```js
createLivingImage(container, { src, preset, interactive = true, fit = 'cover', reduceMotion = false })
  -> { el, setSource(src), setPreset(presetOrId), pause(), resume(), destroy(), snapshot() }
createSoundscape() -> { play(ambienceId, { volume }), stop(), setVolume(v), destroy() }
```
A still picture is made to move: fake-depth parallax that follows the pointer and drifts when
idle, breathing swell, sway in hair/cloth/foliage regions, slow push-in, light flicker, colour
grade, vignette, fine grain, and a particle layer (`AMBIENCE`). WebGL2 fragment shader with a 2D
canvas/CSS fallback. The depth map is estimated in the browser from the image itself (no model, no
download). Pauses off-screen and in hidden tabs. Soundscapes are synthesised with Web Audio
(filtered noise for rain, wind and fire; sparse tones for night and cosmic); no audio files.

### 7.6 Views

- **Home**: library grid (cover, title, genre accents, counts, last opened), New story, Import
  (project JSON, character card PNG/JSON as a new project), starter worlds row, first-run
  onboarding (pick a route: Instant free / OpenRouter / Local server / Offline demo; pick a rating
  and style; done in three clicks).
- **Forge**: one big prompt box ("What's the story?"), drop or paste pictures onto it, genre
  chips, Surprise me, an options row (rating, style, cast size, length), Forge. Then a live
  forging screen: stage list with streaming detail, the world assembling itself as cards, cancel
  and "continue without this stage". Ends in the story bible with the opening streaming in.
- **Write**: manuscript centred, chapters list left (collapsible), tools right (collapsible):
  Continue with optional direction, three suggested directions, Beats (outline, write this beat),
  selection toolbar (Rewrite modes, Describe, Expand, Shorten, custom tools), Brainstorm, Twist,
  Feedback, Illustrate scene. Every generated block has versions (swipe left/right), regenerate,
  edit in place, delete. Immersive reader mode with living illustration backdrop, narration (TTS)
  and soundscape.
- **Bible**: premise, logline, world, style settings, outline editor; regenerate any part.
- **Play**: chat/adventure with Do / Say / Story input modes, suggested actions, swipes,
  edit any message, cast and location bar, persona or play-as character, scene illustration,
  continuity ledger drawer.
- **Visual Novel**: stage (living background, character busts with expressions, name plate,
  typewriter text box, choices), auto/skip/backlog, generate next segment, build from a chapter or
  a play session, generate missing backgrounds and sprites, export as a standalone HTML player.
- **Manga**: page view with panel grid and lettered balloons (draggable), page script editor,
  generate page from the current chapter or a direction, generate panel art, living panels on
  hover, reading direction toggle, export PNG per page and CBZ per book.
- **World**: the living simulation. Map of locations (auto-laid-out graph, characters as tokens),
  clock and speed controls, event feed, character inspector (needs, mood, goal, relations,
  memories, why they did the last thing), god tools (world event, whisper, move, set need),
  possess a character (opens Play there), novelise a time range into the manuscript, call counter
  and cap, rules/model mode switch.
- **Codex**: entries by type with search, sheet editor, generate from a line or a picture,
  portraits and expression sprites, relations, card and world-info import/export.
- **Gallery**: every image with its prompt, living preview, set as cover, regenerate, delete.
- **Presets**: ratings, styles, genres, stacks (block editor: reorder, toggle, position, edit),
  samplers, task prompts, custom tools; duplicate, edit, reset to built-in, import SillyTavern
  preset, export.
- **Settings**: providers (add from template, key, test), model picker with filters (free,
  unmoderated, vision, search) and live queue info for AI Horde, roles (writer, utility, vision,
  image), image provider, context budget, interface (theme, text size, font, typewriter,
  reduce motion, narration voice, living images, soundscape), data (export all, import, library
  path shown when run through the launcher).

### 7.7 Self-test (`?selftest=1`)

`js/ui/selftest.js` runs the real interface against the offline demo provider and a memory store,
executes every `steps` array exported by `js/ui/selftest/*.js` (one file per view package) and
writes `<pre id="selftest-result">` with JSON `{ ok, passed, failed: [{ step, error }], ms }`.
`tests/e2e/smoke.py` starts the server on a free port with a temp library, opens the self-test
URL in headless Edge or Chrome (`--headless=new --dump-dom --virtual-time-budget`), and exits
non-zero unless `ok` is true. Step helpers: `click(sel)`, `type(sel, text)`, `waitFor(sel | fn,
ms)`, `expect(cond, message)`, `text(sel)`.

### 6.15 Amendments after the first build (binding)

- `schema.js`: project defaults come from `app/js/data/index.js` (`DEFAULT_RATING_ID`,
  `DEFAULT_STYLE_ID`, `DEFAULT_STACK_ID`, `DEFAULT_SAMPLER_ID`); `project.settings` gains
  `artStyleId` (`DEFAULT_ART_STYLE_ID`) and `livingPresetId` (`null` = pick automatically);
  `AppSettings` gains `imageProviders` (6.11), `ui.soundscape: false`, `ui.immersive: false` and
  `defaults: { ratingId, styleId, artStyleId }` applied by the UI to new projects.
- AI Horde (probed 2026-12-04): a chat request must name `model` or `models`; `stream: true` is
  accepted and sends SSE comment lines `: horde queue_position=<n> wait_time=<seconds>` until the
  text arrives. So: the horde template sets `streaming: true`; `createSSEParser` takes an optional
  `onComment(text)`; `chat` accepts `request.models` (array, sent as `models` and `model` omitted
  when set) and `request.onStatus({ queuePosition, waitTime })` fed from those comments.
- `ctx.run` model resolution when the role's model is empty: horde -> `pickHordeModels(list)`
  (exported from `context.js`): prefer models with a context of 4096 or more, drop ids matching
  `debug`, sub-3B sizes and embedding models, sort by workers descending then queue ascending, send
  the top three as `models`; openrouter -> `openrouter/free`; other providers -> the first model
  from `listModels`; nothing found -> `LLMError{code:'bad_request'}` telling the user to pick a
  model in Settings. `ctx.run` accepts and forwards `onStatus`.

#### Found by the first real-model run (AI Horde, community model)

- **Forge top-up.** When a successful concept sketches fewer characters or places than `castCount` /
  `placeCount`, `forgeProject` invents the missing ones one call at a time (`genCharacter` /
  `genLocation` with an empty `name`). An invented entry without a name, or with a name already in
  the codex, is dropped and reported through `onStage` progress; it is never stored as a stub.
  After a failed concept nothing is topped up.
- **No fragments.** Prose still cut off at the length limit after the automatic continuations is
  trimmed to its last whole sentence (`completeProse`); `continueStory` and `writeBeat` drop an
  echo of the previous text from the start of new prose (`stripOverlap`).
- **Usage.** When a provider reports no token usage, `ctx.run` estimates it and sets
  `usage.estimated`.
- **Room for JSON.** `forge.concept`, `forge.lore` and `forge.outline` ask for 1500 / 1300 / 1500
  output tokens: 900 cut the concept off before its cast and places on a verbose model.

#### Found by the first real-model run in the browser

- **Drafts.** The Forge view saves the story being built after every finished stage, so closing
  the page mid-forge loses at most the running stage. Discard deletes the draft.
- **Wrapped lists.** `coerceShape` with a list shape takes the list out of a wrapping object
  (`{ "title": "...", "beats": [...] }`, two levels deep at most): the list whose items fit the
  item shape best. An object that fits the shape at least as well as its lists' items is one item
  (a character with a nested list of allies stays a character).
- **Thin outlines.** `genOutline` asks once more when fewer than half the beats asked for came
  back with both a title and a summary, and keeps the fuller answer. One object holding a list
  of beats (a story overview with its own title and summary around the outline) is read as
  that list.
- **Cut-off prose, unreported.** `ctx.run` trims prose to its last whole sentence when the
  provider says `length`, and also when the text reads as punctuated prose that stops
  mid-sentence (`looksCutOff`). Left alone: verse, lists, headings, a last line ending on a closing
  quote, scene breaks and all-capitals markers, short closing lines. A cut never lands after an
  abbreviation (`Dr.`) or on a dash.
- **Adults-only line in the registry.** `createPresets` re-appends `ADULTS_ONLY` to any override
  of a built-in adult rating when it is read, so a preset file or a library import cannot remove
  it. A user's own duplicate rating is not touched.
- **Exports embed pictures only.** `storyToHtml` and `makeEpub` take `data:image/...` assets and
  nothing else.
- **Unnamed player.** A persona with no name (or the default "You") is sent as `UNNAMED_PLAYER`
  from `app/js/data/stacks.js`: the reader, addressed in the second person.
- **Stand-in names.** `NEW_CHARACTER` / `NEW_PLACE` live in `app/js/data/tasks.js`; the offline
  writer treats them as no name given. `ADULTS_ONLY` is exported from `app/js/data/ratings.js`.

### 6.16 Amendments in 0.2.0 (binding)

- **6.11 images**: the provider list is pollinations (default), horde, openrouter, a1111, swarmui,
  comfyui, none, each with capabilities `{ listModels, img2img, negative, params, needsModel,
  cutout }`. `docs/API-WORLD.md` and `docs/IMAGES.md` are the reference for request shapes; the
  6.11 block above describes 0.1.0. Requests carry `parts` and `dialect` so the provider's image
  profile can recompose them; `init: { assetId | dataUrl, strength }` paints from a picture;
  `cutout: true` asks for a transparent background where the provider can. Every asset keeps a
  `meta` record that is enough to paint it again.
- **Image profiles** (`IMAGE_PROFILES` in `data/visuals.js`): dialect, quality prefix, negative and
  sampling numbers per model family. `auto` resolves to the profile whose `detect` words the local
  model's name or architecture contains.
- **Look reference**: a character's portrait is the starting picture of every expression sprite and
  bust (same seed, verbatim visual tags, `LOOK_REFERENCE.strength`).
- **`panelImageRequest`** returns `{ prompt, parts, dialect, negative, width, height, seed }`, adds
  the look of the place the panel or its page names, and its negative rules out grids and lettering.
- **Starter art**: `data/starter-art.js` maps each starter to the pictures in
  `app/assets/starters/<id>/`; `ui/starter-art.js` copies them into the library when a starter is
  opened (portrait, cut-out sprite as the neutral expression, places, cover).
- **Version**: the single source is the `VERSION` file; `tools/bump.py` writes the mirrors
  (`app/js/version.js`, `package.json`, the top `CHANGELOG.md` heading) and a test compares them.
- **Launcher CLI**: `serve`, `doctor`, `capabilities`, `route`, `verify`, `version`; every command
  takes `--json` (`docs/SERVER.md`).
