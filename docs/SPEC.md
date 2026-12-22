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
  contextBudget: 0,               // tokens; 0 = use the model's context length, up to 131072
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
(`ModelInfo.context`), else `settings.contextBudget`, else 8192, up to 131072 unless the user
set a budget; `max_tokens` = from `words` (`words * 1.5 + 64`) or the task's `params.max_tokens`,
clamped to `ModelInfo.maxOutput` when known. Sampler = project sampler preset for prose tasks,
`UTILITY_PARAMS` for json/text tasks, then the task's own params, then `opts.params`.
- prose: `buildProse` -> `chat`. If `finishReason === 'length'` and fewer than 80% of `words` were
  written, continue with the text so far appended as an assistant turn (at most 3 continuations),
  streaming through the same `onDelta`. Result text is trimmed, thinking stripped, and a leading
  echo of the instruction or a leading "Sure, here" style preface line is removed.
- json: `buildUtility` -> `generateJson` (one retry) -> `coerceShape`. `value` holds the result.
- json and text replies that end on `length` are asked for once more at four times the ceiling (a
  model that cannot give more keeps its first reply).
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
  // into session.summary via memory.summarize (all of them, one call per 60% of the helper's
  // context) and advance summarizedUpTo; the summary is 250 to 1500 words by the writer's context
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
  // 0.4.0 picture fidelity (forge-picture.js): the vision stage runs vision.read (facts as JSON:
  // subjects left to right, setting, objects, writing, mood, art style, genre, situation, anchors)
  // and falls back to vision.describe; never a made-up description. opts.pictureRoute sends it to
  // ctx.pictureReader() (a model that can see: the vision role, else a local or OpenRouter vision
  // model); the UI asks first when none exists. castCount rises to the pictured people (max 8);
  // the concept is asked again once when anchorCoverage(anchors, concept) < 0.5; pictured people
  // become cast members (look and visual tags, fields.ext.pictured), the pictured place the first
  // place, and an always-on lore entry "The picture(s)" keeps the facts in every later prompt.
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
- **Version**: `app/js/version.js` owns it; `VERSION`, `package.json` and the top released
  `CHANGELOG.md` heading are mirrors. `tools/bump.py` writes them all and a test compares them.
- **Launcher CLI**: `serve`, `doctor`, `capabilities`, `route`, `verify`, `version`; every command
  takes `--json` (`docs/SERVER.md`).

### 6.17 Amendments in 0.3.0: lore, macros, recall (binding)

Story Forge covers what SillyTavern 1.19's World Info, character-card prompt fields and macro
engine do, behind plain-word controls. References: `docs/API.md` (lore.js, macros.js, recall.js,
cards.js), `docs/MACROS.md`.

- **Entry lore settings** (`entry.lore`, optional, stored sparse; `lore-settings.js` fills the
  defaults): `{ matchName: true, secondary: [], logic: 'any' | 'not_all' | 'none' | 'all',
  selective: true, caseSensitive: null, wholeWords: null, probability: 100, useProbability: true,
  scanDepth: null, excludeRecursion: false, preventRecursion: false, delayUntilRecursion: 0
  (a level, or true = 1), sticky: null, cooldown: null, delay: null, group: '', groupOverride:
  false, groupWeight: 100, useGroupScoring: null, position: 'lore' | 'before_cast' | 'after_cast' |
  'note_top' | 'note_bottom' | 'depth' | 'examples_top' | 'examples_bottom' | 'outlet', depth: 4,
  role: 'system' | 'user' | 'assistant', outletName: '', ignoreBudget: false, vectorized: false,
  scope: 'project' | 'character' | 'session' | 'persona', ownerId: null }`. `null` means "the
  project setting". Defaults reproduce 0.2.0: name and aliases are keys, whole words, any script.
- **Project lore settings** (`project.settings.lore`, optional): `{ scanDepth: null (the last 1500
  tokens) | messages, budgetPercent: 100, budgetCap: 0, maxEntries: 12, recursive: false,
  recursionSteps: 0, minActivations: 0, minActivationsDepthMax: 0, caseSensitive: false,
  wholeWords: true, useGroupScoring: false }`.
- **Activation** (`core/lore.js`, SillyTavern semantics): keys, `/regex/` keys, secondary keys and
  logic, inclusion groups (sticky holder, scoring, override, weighted roll), chance, entry cap,
  token budget, recursion with prevent / exclude / delay levels, min activations, timed effects
  keyed on chat length (sticky, cooldown, delay; a protected cooldown after a sticky), scopes
  (character lore only while its owner is in the scene; session lore only in that chat; persona
  lore only in play). The prompt reports every candidate with its reason in plain words.
- **Placement**: `lore` -> the lore slot (else after the cast); before/after the cast and the
  example-dialogue positions -> around the cast slot (else the lore slot); author-note positions
  -> around your own directive (else the lore slot); `depth` -> into the history at that depth
  with its role, grouped by depth and role; `outlet` -> only where `{{outlet::name}}` is written,
  outside the budget. An entry with no place on the stack is reported (`no-place`), not sent.
- **Timed state and variables**: `session.loreState` / `project.memory.loreState` = `{ sticky: {
  [entryId]: { start, end } }, cooldown: { [entryId]: { start, end, protected? } } }`;
  `session.vars` / `project.story.vars` (local) and `project.memory.vars` (global) hold
  `{{setvar}}` variables. Written only after a successful turn, and only when there is something
  to keep or the key exists.
- **Card prompt fields** stay where card import keeps them (`fields.ext.data.system_prompt`,
  `post_history_instructions`, `fields.ext.extensions.depth_prompt`). The lead character's system
  prompt replaces the stack's first system text block and its post-history instructions replace
  the post-history text blocks; `{{original}}` stands for what they replace. Every cast member's
  character note goes in at its depth. `project.settings.cardPrompts` (default true, "Use the
  card's own instructions") turns all three off. Example dialogue (multi-line speech samples) is
  sent as dialogue. `greetingsFor(entry)` gives the first message and alternate greetings with
  macros expanded.
- **SillyTavern fidelity**: world info and `character_book` map every activation field both ways
  and keep the source entry; unchanged settings are written back in their original form, so files
  round-trip exactly. A card's lorebook imports as character lore owned by the character, and the
  character's own lore always travels with its card.
- **Macros**: one expander (`core/macros.js`) for every prompt text: names and card fields, text,
  chance, time, variables, `{{if}}` blocks, `{{banned}}`, `{{original}}`, `{{outlet}}`. Task
  variables win over built-ins of the same name; substituted values are never re-scanned;
  stateful macros run once per request.
- **Recall** (`project.settings.recall`, optional): `{ mode: 'off' | 'keywords' (default) |
  'meaning', budgetPercent: 10, maxChunks: 6, model: '' }`. Sources: messages already folded into
  the session summary, chapters before the active one, and the data bank
  (`project.memory.documents = [{ id, name, scope: 'project' | 'character' | 'session', ownerId,
  text, createdAt }]`). Keywords: BM25; meaning: embeddings from the text provider's embeddings
  endpoint, cached on `project.memory.embeddings`, falling back to keywords on any failure. A
  `recall` slot places it; stacks without one get it at the end of the system message. Recall is
  cut before lore.
- **Codex**: every lore-like entry has "When this is used" (also-needs words, where it goes,
  chance, who it belongs to, advanced switches folded away with their SillyTavern names); a
  character has "Card instructions"; the codex menu opens Lore rules and the Data bank.

### 6.18 Amendments in 0.3.0: worlds at every scale (binding)

The living world (6.12) runs a house, a town, a city, a country or the whole world, with the user
watching, living in it as one character, or playing god, and several worlds per project. Nothing is
filtered or softened at any scale; every rule, event row, line and preset is data in
`app/js/data/simrules.js` and stays user-editable. Reference: `docs/API-WORLD.md` ("Worlds at every
scale"); the World view is `docs/SHELL.md` section 10.

- **Scales** (`SCALES`): `house`, `town`, `city`, `country`, `world`, each a preset of tick lengths,
  needs, sleep, travel, factions, level of detail, event chance, crowd sizes and director note.
  `sim.scale` defaults to `town`; worlds saved before 0.3.0 are towns and tick exactly as before
  under the same seed. Country and world clocks show a calendar (30-day months, 360-day years).
- **Randomness**: people use `sim.rngState`; society, events and weather use `sim.worldRngState`.
  Everything stays deterministic under a seed; nothing reads the wall clock.
- **Nested places**: `fields.parentId` on a location puts it inside another. Travel goes through the
  parents, "who is here" works at any level, the map zooms with a breadcrumb. A world without any
  parent is flat and behaves as in 0.2.0.
- **Factions and crowds** act at city scale and up: resources (treasury, food, force, influence),
  stances, one decision per faction per tick (model or rules), wars and battles; crowds carry
  population, mood, wealth, loyalty and a ruler. Characters join through optional
  `fields.factionId` / `fields.factionRole`. Event rows have conditions and effects; users add their
  own in `sim.customEvents`. Items keep an owner and a place.
- **Level of detail** at country and world scale: only the place in view (and around the main
  characters) runs named people; the rest are dormant and catch up with one memory when they wake.
- **Budget**: at most 3 model calls per tick at every scale, the call cap pauses the world, rules
  mode is free. User-started tools are one call each, counted, not capped.
- **Roles** (`sim.role`): `watch`, `live`, `god`, switchable at any time. Live in it offers the
  player turn API (`sim-player.js`: `setRole`, `playerView`, `playerOptions`, `parsePlayerInput`,
  `suggestPlayerActions`, `playerTurn`); a conversation is mirrored into a play session. God tools
  (`sim-god.js`): weather, season, bless, curse, disaster, plague, festival, any event row, war,
  peace, make two people meet, make someone fall for, want, hate, trust or fear someone, kill,
  revive, newcomers (always adults, age 18 or more), time skip with a summary, rewind to a
  checkpoint, fork. Tools used outside god throw `SimError('not_allowed')`.
- **Checkpoints**: a capped ring on `sim.checkpoints` (automatic every `checkpointEvery` ticks,
  `checkpointMax` entries, `checkpointBytes` characters; each keeps the last 200 feed lines).
- **Several worlds**: `project.sim` is the active world, `project.sims` the parked ones (create,
  switch, rename, fork, delete). Entries a god tool adds are tagged with their world
  (`fields.ext.worldId`).
- **Starters** may carry `scale` (preselected on the start screen) and `art: false` (no bundled
  pictures). Two such starters ship: a shared house (house scale) and a kingdom of four factions
  (country scale).
- **Tasks** added to `data/tasks.js`: `sim.society`, `sim.reply`, `sim.suggest`, `sim.newcomer`.

### 6.19 Amendments in 0.3.0: look lock (binding)

Independent systems that keep a character, an outfit and a place recognisable on local image
models. Each works on its own, is on by default where the route supports it and steps aside
silently where it cannot run; none blocks a picture and none filters content (a negative only ever
holds look tags and the profile's quality negative). References: `docs/API-WORLD.md` (images.js,
images-look.js, images-check.js, images-sets.js), `docs/IMAGES.md` (Look lock). Every vocabulary
and number is in `app/js/data/visuals.js` and user-editable: `LOOK_WORDS`, `LOOK_OPPOSITES`,
`LOOK_NONE_OUTFIT`, `LOOK_SETTINGS`, `LOOK_REFERENCE`, `LOOK_CHECK`, `FACE_PASS`,
`REFERENCE_VIEWS`, `LIVING_FRAMES`, `PLACE_VARIANTS`, `VIDEO_FAMILIES`, `VIDEO_DEFAULTS`; the
vision prompt is the `look.check` task in `data/tasks.js`.

- **Schema** (all optional, stored sparse, filled by the constructors and migrations):
  - character `fields.look = { identity: 'tags', outfits: [{ id, name, tags, note }],
    defaultOutfitId, negative: 'tags', loras: [{ name, weight }], triggerWords: 'tags',
    references: { front?, threeQuarter?, profile?, fullBody?, back?: assetId }, composed }`.
    `composed` is the visual line the editor wrote; the saved look counts while
    `fields.visual === composed`, otherwise identity and the default outfit are split from
    `fields.visual` (hand edits keep working). Saving composes `fields.visual` = identity + the
    default outfit. Outfit id `'none'` is the built-in "Nothing on".
  - location `fields.variants = { [variantId]: assetId }` (`PLACE_VARIANTS` ids).
  - session `outfits = { [charId]: outfitId }`; VN scene `outfits = { [charId]: outfitId }`
    (data only in 0.3.0: sprites are shared per character).
  - `project.assetLinks = { [baseAssetId]: { blink?, talk?, video?: assetId } }`.
  - `AppSettings.imageLook = { pressure: true, weight: 1.15, faceFix: 'auto' | 'on' | 'off',
    lookCheck: 'off' | 'colours' | 'model', repaints: 2, writerSees: false, references: true }`
    (missing keys take `LOOK_SETTINGS`); `imageProviders.comfyui.workflowVideo: ''`;
    `imageProviders.<id>.features = { faceFix: true }` once "Test face sharpening" came back.
- **Capabilities** (`IMAGE_PROVIDERS[].caps`, new keys): `lora` (a1111, swarmui, comfyui),
  `faceFix` (a1111, swarmui), `video` (swarmui, comfyui). Cloud routes have none of them.
  `probeImageFeatures` reports what the running server proves.
- **Shaping** (`shapeRequest`, inside `generateImage` unless `raw`): identity tags weighted
  `(tag:weight)` on profiles that read weights (`parts.emphasis` weighted too); negative = request
  negative + opposites of the identity shared by every character in the picture + each
  character's own negative (minus what another character shows) + the single-character tags only
  when exactly one character is in it + the profile negative; LoRAs of the characters (or
  `request.loras`) where `caps.lora`; a face pass for one character, not on backgrounds, when the
  setting is `on` or `auto` with the server proven; `init.strengthPlain` for profiles without
  weights; a starting picture marked `initFrom: 'reference'` is dropped when "Paint from
  references" is off.
- **Routes**: SwarmUI gets `<lora:path:weight>` and `<segment:face,creativity,threshold> face
  prompt` in the prompt text; Automatic1111 `<lora:name:weight>` and an ADetailer
  `alwayson_scripts` entry when its script list has ADetailer; ComfyUI a LoraLoader chain on the
  built-in graph (LoRAs its LoraLoader does not list are left out), a pasted workflow only through
  `%loras%`.
- **References**: portrait and bust frames start from the portrait; sprite, scene, panel and cover
  frames from the full-body reference (a sprite falls back to the portrait). Strengths
  `LOOK_REFERENCE.frames`; another outfit raises it to `outfitChange` (0.85) and puts the default
  outfit's leftover tags in the negative. A scene with no characters and a place with a picture
  starts from the place picture.
- **Look check**: a request carrying `lookCheck: { referenceAssetId, identity }` is painted
  through `lockLook`: scored against the reference (colour signature of `LOOK_CHECK.region`, and
  with mode `model` the `look.check` vision task), repainted on a miss up to `repaints` times with
  `repaintSeed(seed, n)` and a starting strength `repaintStep` lower each time (floor
  `repaintFloor`), the best kept. A stop or a failed repaint keeps the best. The kept asset has
  `meta.look = { score, passed, colours, model, traits, note, tries: [{ n, seed, strength, score,
  passed }] }`.
- **Asset roles** (`asset.meta.role`, with `meta.of` = the picture it was made from):
  `'reference'` (+ `view`), `'frame'` (+ `frame: 'blink' | 'talk'`, `expression`), `'variant'`
  (+ `variant`), `'video'` (+ `frames`, `fps`). Frames and videos stay out of the gallery and are
  found through `project.assetLinks`; `livingFramesFor(project, assetId)` -> `{ base, blink, talk }`.
  Every generated picture's meta also records `charId`, `outfitId`, `loras` and `face`.
- **Picture to video**: `videoSupport(ctx)` -> `{ ok, providerId, models, reason }`;
  `generateVideo(ctx, { init, prompt, ... })` -> a video asset (`meta.role 'video'`). SwarmUI uses a
  listed image-to-video model (`VIDEO_FAMILIES`), ComfyUI the video workflow, which must load
  `%image%`. The UI offers the button only when `videoSupport` is ok.
- **UI**: Settings > Pictures > "Keeping characters consistent" (the `imageLook` switches, what the
  server supports after Test, "Test face sharpening" on SwarmUI, the ComfyUI video workflow);
  Codex character "Keeping the look" (identity, outfits with a default, negative, LoRAs with
  "From the server", trigger words, the reference sheet) and "Make it able to blink and talk";
  Codex location "Times and weather"; a look score badge and repaint button per sprite; the
  gallery viewer's "Made with" rows (Outfit, LoRAs, Face, Look check) and its picture / frames /
  video switch with a talk toggle; Play's cast bar outfit menu.

### 6.20 Amendments in 0.3.0: chat and group chat (binding)

SillyTavern chat parity with plain words. References: `docs/CHAT.md` (the guide and the "Coming
from SillyTavern" table), `docs/API.md` (play.js and its modules, chat-io.js). Every default, word
list and command is in `app/js/data/play.js` and user-editable: `TURN_ORDERS`, `GROUP_DEFAULTS`,
`DEFAULT_TALKATIVENESS`, `NOTE_DEFAULTS`, `LIVE_DEFAULTS`, `QUICK_REPLIES`, `EXPRESSION_CUES`,
`SLASH_COMMANDS`; prompts are the `play.reply`, `play.impersonate`, `play.extend`, `play.director`
and `play.expression` tasks in `data/tasks.js`. Nothing is filtered; the adults-only line stays in
the adult presets.

- **Schema** (all optional and sparse; a 0.2.0 session loads unchanged):
  - session `group = { order: 'natural'|'list'|'random'|'manual'|'director', selfReply, autoPlay,
    autoDelay (s), autoCap, sheets: 'all'|'speaker', narrator, talk: { [charId]: 0-100 },
    muted: [id], greeting }`; `note = { text, position: 'depth'|'instructions', depth, interval,
    role: 'system'|'user'|'assistant' }`; `live = { layout: 'messages'|'stage', followPlace,
    autoIllustrate: 'off'|'every'|'scene', illustrateEvery, readAloud, askExpression }`;
    `checkpoints = [{ id, name, msgId, createdAt, gone? }]`; `parentId`, `branchMsgId` (a branch);
    `pinned`; `temp` (a temporary chat, never in `play.sessions` until kept); `personaId`;
    `time = 'HH:MM'`; `outfits` as in 6.19.
  - message `hidden` (not sent: history, summary roll-up and recall skip it), `stale` (written
    before an earlier message changed), `expression`, `name` (a speaker who is not in the codex);
    version `edited`, `greeting`, `manual`.
  - `project.play.personas = [{ id, name, description, assetId, loreId }]`,
    `personaLocks = { [charId]: personaId }`, `charNotes = { [charId]: note }`,
    `quickReplies = { chat?: [...], adventure?: [...] }`. They travel with the project export.
- **Group turn**: a chat with more than one member answers member by member, each in its own
  message (`play.reply`, the speaker leads `castIds`; with `sheets: 'speaker'` the others go in
  `session.castExclude` for that call only). Natural: members addressed or named answer, else each
  unmuted member by chance of their talkativeness, at least one; without the player in between a
  member never answers itself unless `selfReply`. In turn: everyone after the player, else the
  next in the list. Muted members only answer when tapped (`speakNow`). Stop strings `"\nName:"` for the player and the others (at most four, merged with the
  sampler's); a reply that opens as another speaker is trimmed to the speaker's own words. A failed
  member is listed in `failed` and the others go on; a stop ends the round; with no reply at all the
  player message is removed and the abort rethrown. A single-member chat and an adventure keep
  `play.turn` / `play.continue`.
- **Messages**: edits are new versions; a new version, swipe or edit of a middle message marks the
  later ones stale; a branch copies the messages up to the cut with new ids; jumping to a
  checkpoint makes a branch; each reply keeps its context report in memory (last 40, never saved)
  for "Why this reply".
- **Greetings**: a chat opens with the group's own opening (narration) when set, else the first
  member with greetings, all of them as swipes, with no model call.
- **Notes**: placed per reply by `notePlacement`: "with the instructions" through `extraSystem`,
  "near the end" spliced into the history at `depth` with its role; `{{authorsNote}}` and
  `{{charAuthorsNote}}` always read them.
- **Commands and quick replies**: `runCommand` parses `/name args`; an unknown command fails and
  sends nothing; the view acts on `action` (`continue`, `regenerate`, `imagine`, `open`).
- **Alive**: `scoreExpression` by rule, `chooseExpression` with the optional `play.expression` call;
  `followPlace` moves `locationId` to a codex place named in the turn (undo in the view);
  `illustrateDue` for pictures on their own. In the UI, every face in Play goes through
  `speakerPortrait(app, entry, { expression, speaking, size })` (`ui/play-portrait.js`), and a
  face speaks while its reply streams or is read aloud (`voiceFor(app, entry)`).
- **Files**: `core/chat-io.js` reads and writes SillyTavern chat JSONL (single and group: header
  with `chat_metadata` note keys, swipes, `is_system` for hidden, `extra.type: 'narrator'`) with
  Story Forge's fields under `extra.storyforge` and `chat_metadata.storyforge`, and writes readable
  text and Markdown.
- **UI**: Chats panel grouped by member (search, pin, rename, duplicate, delete, import, export,
  branches under their parent, checkpoints); member bar (tap to speak, drag to order, right-click
  menu); Chat settings drawer; Notes dialog; Personas dialog; quick replies row and editor; slash
  autocomplete; Write for me; Messages / Stage layouts; moved-to, failed-speaker, auto-play and
  temporary-chat lines. `?chatWith=<charId>` starts a chat; the Codex sheet and Home offer
  "New chat with ...".

### 6.21 Amendments in 0.3.0: setup and SillyTavern import (binding)

Getting from a fresh download to a working story in one screen, and bringing a SillyTavern library
over in one go. References: `docs/SETUP.md` (users), `docs/SERVER.md` (endpoints and checks),
`docs/SHELL.md` (`setupStatus`, the screens and selectors), `SECURITY.md`. No prompt-modifying
step is added anywhere; keys are never read, written or moved by any of it.

- **Launcher endpoints** (GET and HEAD only; a present `Origin` must be ours and `Sec-Fetch-Site`
  must be `same-origin` or `none`, else 403 `bad_origin`):
  - `GET /api/detect` -> `{ app, ok, ms, servers: [{ id, kind: text|image|voice, name, url, port,
    provider, source, ok, models, loadedModel, version, context, needsKey?, diffusionModels?,
    note }] }`. One probe table (`SERVER_TABLE` in `server/storyforge.py`) is shared by detect,
    `doctor` (whose `local` items stay `{ name, url, up }`) and `capabilities.local_servers`.
    A server counts only when its identifying call answers. Probes run in parallel and the answer
    comes within about 6 s. Loopback addresses saved in the settings are probed too (at most 8).
  - `GET /api/st/find` -> `{ found: [{ path, users, characters }] }`; `GET /api/st/scan?path=`
    -> `{ root, users: [{ name, settings, kinds }], limits }`; `GET /api/st/file?path=&rel=` ->
    the bytes of one file in a known SillyTavern folder, or for `<user>/settings.json` only the
    persona projection `{ personas, persona_descriptions, default_persona, world_info:
    { globalSelect, charLore } }`. Absolute local paths only; realpath confinement; extension
    allow-list (`415 bad_type`); 40 MB per file (`413 too_large`); `404 not_sillytavern`; symlinks
    and junctions skipped; `secrets.json` never read; nothing ever written to the folder.
  - `capabilities` gains `endpoints` and `sillytavern.found`; `local_servers` rows gain `id,
    provider, source, source_note`. `route` answers setup ("set up pictures", "is it working",
    "first run") and SillyTavern import requests.
- **core/setup.js** (DOM-free): `detectServers({ fetchImpl, base, signal, timeoutMs })` ->
  detect answer or `null`; `pickTextModel(models, { hints })`; `makePlan(detect, settings,
  { hasKey })` -> `{ launcher, text, textCandidates, picture, voice, problems, sentences, found }`
  (words: a local server with a loaded model, then LM Studio / Ollama with a listed model, then
  OpenRouter with a saved key, then AI Horde, the offline demo last; pictures: SwarmUI, ComfyUI
  with a checkpoint, Stable Diffusion WebUI, else Pollinations; voice: a speech server, else the
  browser); `applyPlan(settings, plan, { text, picture, voice })` returns new settings (the input
  is not changed; the context budget is set only while it is on Automatic); `proveText(ctx)` and
  `provePicture(ctx)` never throw and answer `{ ok, cause? }` in plain words; `statusFrom(settings,
  last, { launcher, hasKey })`; `textCause(err, provider)`. Model-name hints and the screen words
  are data: `MODEL_HINTS`, `SETUP_WORDS` in `app/js/data/setup.js`.
- **First run** (`ui/views/onboarding.js`, `ui/setup.js`): one screen. Detect runs at once and a
  live checklist shows Words, Pictures and Voice, each with Change (the four route cards with
  OpenRouter sign-in and key; the picture settings; the voice choice). "Stories and look" keeps the
  rating (default unchanged), prose style, theme and reading options. One Start. Without the
  launcher one sentence says so and the free route is used. The plan is applied only on a real
  first run (no `settings.setup` yet, the writer still the shipped AI Horde default, not demo or
  self-test); otherwise the screen only checks. Start or Skip during the check stops it: nothing
  more is applied, nothing is recorded as failed, a candidate already in place stays; a route the
  user picks wins. "Check again" looks once more. Plans are merged into the live settings in place.
- **Settings > Models > Setup**: the same lines from `setupStatus(app)` (exported by
  `ui/setup.js`), "Check everything again" (detect, one test line, one small test picture; never
  changes choices), one fix per problem, "Use it" when another program works, and "Bring my
  SillyTavern". The rest of the tab is in plain words with the technical term in brackets.
- **Settings addition**: `settings.setup = { at, text: { ok, cause? }, picture?: { ok, cause? },
  plan: { problems: [{ area, server?, message, fix }] } }` (optional; no key, no prompt).
- **core/st-import.js** (DOM-free): sources `launcherSource({ fetchImpl, path, user })` and
  `filesSource(await scanStFiles(files))` share one scan shape; `runStImport({ source, scan,
  selection, shape: 'world'|'per-character', sink, ledger, defaults, title, onProgress, signal,
  loadChatIo })` -> `{ shape, projects: [{ id, title, isNew }], counts: { <kind>: { imported,
  already, failed, skipped, notYet } }, items: [{ kind, file, status, reason? }],
  chatsNotImported, cancelled, ledger }`. One file is read at a time and a cancel stops between
  files, keeping what came over. Cards, world info and chat presets go through `parseCard` /
  `cardFromPng`, `importWorldInfo` and `importSTPreset`; text-completion settings become sampler
  presets (`ST_IMPORT.textgenSampler`); chats go through `core/chat-io.js`
  (`fromSillyTavernJsonl`), loaded by a feature-detected dynamic import, and are listed as "not
  imported yet" when it is missing. A card's linked world (`extensions.world`, plus the extra
  books of `settings.json`) becomes lore scoped to that character; global books
  (`world_info.globalSelect`) go into every project; personas become player characters tagged
  `persona` with their avatars; backgrounds become places with a gallery picture only when ticked;
  instruct, context, system prompt templates and Quick Replies are listed as not needed, with the
  reason (`ST_IMPORT.notNeeded`).
- **Schema additions** (optional, kept by the constructors as unknown keys): `sillytavern: { kind,
  file, hash }` on imported codex entries, sessions and groups (the hash is cyrb53 of the source
  bytes); `project.ext.sillytavern.groups: [{ id, name, memberIds, order, selfReply, muted, chats,
  sillytavern }]`; a group chat's `session.group` uses `GROUP_DEFAULTS` with the group's turn
  order (`ST_IMPORT.groupOrder`), self replies and muted members. Store document
  `settings/sillytavern-imports`: `{ id, items, projects: { world, chars, groups }, updatedAt }`.
- **Idempotent re-import**: the same file with the same content is "already here" (entries,
  sessions and groups by their `sillytavern` marker, presets by the ledger while they still exist);
  a changed card comes in again next to the earlier copy.
- **UI**: the "Bring my SillyTavern" sheet (where / what / result) on Home, on the first-run
  screen and in Settings > Models > Setup; `#/home?import=sillytavern` opens it.

### 6.22 Amendments in 0.3.0: living people and voices (binding)

Any still picture of a person blinks, breathes and talks, every character has a voice, and the mouth
follows it. References: `docs/LIVING.md` ("Talking portraits", "Sharper depth", "Bring this picture
to life"), `docs/VOICE.md`, `docs/API.md` (face.js, voice.js, images-depth.js), `docs/SHELL.md`
(`app.speak`, events, self-test). No model is downloaded and no dependency is added. Reduced motion
and the "Living images" switch are honoured. Nothing is filtered.

- **Talking portrait** (`ui/talking.js`): `talkingPortrait(app, entry, { assetId, expression, size,
  fit, align, cutout, frames, marks, living, label, class, onInfo })` -> `{ el, ready, setExpression,
  setAsset, setSpeaking, setLevel, pulse, blink, step, info, tier, destroy }`. Tier A: painted blink
  and talk frames shown only where they differ from the base (difference mask limited to the eyes or
  mouth). Tier B: the face from marks, else FaceDetector, else the built-in finder at confidence 0.68
  or more; eyelids and an opening mouth are drawn from the picture's own colours. Tier C: breathing,
  bob, tilt and a speaking swell. One 2D canvas per picture. 30 fps while moving, 15 idle. Paused
  off-screen, in a hidden tab, and when nothing moves.
- **Mark the face** (`ui/living-marks.js` `markFace`): three markers and an eye size with a live
  preview; offered in the gallery viewer and the Codex look panel. Marks beat detection.
- **Voice follow**: `setLevel` (AnalyserNode RMS of server audio, word boundaries of browser
  voices), `pulse(text)` for streaming text, `setSpeaking` for a rhythm with no audio.
- **Visual novel**: busts are talking portraits. The framed-or-cut-out check is cached per picture
  (no flash), expression changes cross-fade, the speaker's mouth moves while its line types, and
  with Read aloud on each line is read in the speaker's voice (`split: 'one'`).
- **Bring this picture to life** (gallery viewer, `ui/living-panel.js`): breathe and move (with
  Sharper depth), blink and talk (tier in words, Talk, Mark the face, paint frames), a short film.
  `FramePlayer` in `ui/media.js` is a thin wrapper over the talking portrait with the same export.
- **Sharper depth** (`core/images-depth.js`): with a ComfyUI depth node (`DEPTH_NODES`, unverified),
  a depth map is stored as a linked asset (`project.assetLinks[baseId].depth`) and used by the
  living image (`createLivingImage({ depthSrc })`, `setDepth(src)`, `setSource(src, { depth })`).
- **Voices** (`core/voice.js` DOM-free, `ui/voice.js`): per-character and narrator voices with
  automatic assignment (stable, distinct, fitting the pronouns, the story's language first);
  `voiceFor(app, entry)` -> `{ engine, voiceId, rate, pitch, style, auto }`; a sentence queue; a
  narration / dialogue splitter with the setting "Who reads a reply"; speech servers with an
  OpenAI-compatible endpoint or xtts-api-server through the launcher proxy (Kokoro 8880, AllTalk
  7851, XTTS 8020 known by port, all unverified). `app.speak(text, { voice, rate, entry, split,
  onLevel, onStart, onEnd, signal })` stays compatible with its older callers.
- **Speech input**: `micButton(app, { onText, onPartial, lang, label, class })` -> `{ el, start,
  stop, listening, destroy }` (tap or hold; hidden without SpeechRecognition); a "try it" box in
  Settings.
- **Settings > Interface > Voices**: Read aloud, Voices from, the server (address, kind, model, key,
  Find, Test), narrator voice, Who reads a reply, speed, character voices, speech input.
- **Schema additions** (optional; a 0.2.0 project loads unchanged):
  - `project.assetMarks = { [assetId]: { eyes: [[x, y], [x, y]], mouth: [x, y], size } }`
    (fractions of the picture; normalised on load).
  - `project.assetLinks[baseId].depth = assetId`.
  - `entry.fields.speechVoice = { engine: ''|'browser'|'server', voiceId, rate, pitch, style }`
    (`fields.voice` keeps its meaning: prose about how a character sounds).
  - `settings.speech = { engine: 'browser'|'server', split: 'narrator'|'one', rate, narrator:
    { engine, voiceId, rate, pitch, style }, mic: 'toggle'|'hold' }`.
  - `settings.speechProviders = { server: { kind: 'openai'|'xtts', baseUrl, model, format,
    useProxy } }`. The key lives in the key store under `speech-server`, never in settings,
    projects, exports or logs.
- **Data**: `FACE_MOTION`, `STARTER_FACE_MARKS`, `DEPTH_NODES` in `data/visuals.js`; `VOICE_SERVERS`,
  `OPENAI_VOICES`, `VOICE_GENDER_WORDS`, `SPEECH_DEFAULTS`, `SPEECH_SERVER_DEFAULTS`,
  `LANGUAGE_CODES`, `VOICE_LINES` in `data/voices.js`. Starter pictures get their marks when a
  starter opens.
- **Events**: `marks:changed { assetId, marks }`, `voices:changed { engine }`.

### 6.23 Amendments: RPG mode (binding)

Play gains an RPG mode for up to six players on one screen. It offers free-form story play (AI
Dungeon style) or a game master with real rules (fables.gg style): sheets, d20 checks, HP, XP,
levels, gear, gold, conditions and quests. Guide: `docs/RPG.md`. It adds no dependency and needs
no new route, so it works on every text route, AI Horde included. Nothing is filtered, and
built-in scenarios carry their rating.

- **Data** (`data/rpg.js`, re-exported by `data/index.js`):
  - `RPG_RULES` (story, rpg), `RPG_COOP` (turns, rounds) and `RPG_MAX_PLAYERS` = 6.
  - `RPG_STATS` (might, agility, toughness, wits, insight, presence), `RPG_STAT_ALIASES`,
    `RPG_LEVEL_XP`, `RPG_DC`, `RPG_OUTCOMES` and `RPG_DOWN`.
  - `RPG_ARCHETYPES` (10, each with stats, hp, hpGrowth, gold, gear and an ability).
  - `RPG_SCENARIOS` (6, each with id, title, genreIds, ratingId, tagline, premise, world, opening,
    quest, NPCs with stated ages, places and lore).
  - `RPG_GM` (role, narration, checks, coop, stateBlock, storyNumbers) and `RPG_WAIT_ACTION`.
- **Tasks** (`data/tasks.js`, all user-editable):
  - `rpg.open`: the opening scene.
  - `rpg.turn`: vars actions, outcome, actors, others, sheet and words; it ends with the state-line
    instruction.
  - `rpg.story`: no dice and no numbers.
  - `rpg.adjudicate`: json, utility role, context none, unrated; returns
    `{ roll, stat, dc, advantage, why }`.
- **Engine** (`core/rpg.js`, DOM-free):
  - `newRpgProject(scenarioId, opts)` returns a project doc (codex, quest,
    `project.ext.rpg.scenarioId`) that does not need saving first.
  - `startRpg(ctx, project, { scenarioId | 'this', players, rules, coop, ... })` returns a Session
    (mode 'adventure', `session.rpg`), pushed and made active before the first await.
  - Turns and replies: `rpgTurn`, `resolveRound`, `rpgContinue`, `regenerateRpgReply` and
    `syncRpgVersion`. A failed or stopped turn or round leaves nothing behind: the message, the
    roll counter and the turn are restored.
  - `adjudicate` makes one call with no retry. Any unreadable or failed answer means "no roll"; a
    stop rethrows.
  - `rollCheck(session, playerId, stat, dc, { advantage, why })` rolls d20 + floor((score-10)/2)
    against DC 5..25; a natural 20 is a crit and a natural 1 a fumble. The dice come from
    `createRng(`${seed}:${n}`)` with the session's roll counter, so a retry rolls the same number.
  - `parseStateBlock` / `applyStateBlock(session, text, { actorIds })` read a tolerant
    `[[hp:Name -4; xp:+20; gold:+15; item:+X; cond:+Y; quest:done Z]]` and never throw. Unknown
    names are dropped. HP 0 sets "Down"; the game never ends by itself.
  - Helpers: `activePlayer`, `nextTurn`, `setTurn`, `setPending`, `sheetSummary`, `addPlayer`,
    `removePlayer`, `updateSheet`, `addQuest`, `setQuest`, `setRpgMode` and `rpgTranscript`.
- **Schema additions** (optional; older projects load unchanged):
  - `session.rpg = { rules, coop, party: [sheet], quests, turn: { order, index, round }, pending,
    seed, rolls, log, scenarioId }`.
  - Player messages: `msg.name`, `msg.rpgPlayerId` and `msg.rolls`.
  - GM replies: `version.rpg = { changes, after }` and `msg.rpgBefore`; the snapshots are kept on
    the newest reply only.
  - `project.ext.rpg.scenarioId`.
  - Prompt history, transcripts, exports and the speaker name use `msg.name` for a player message
    when it is set.
- **Interface** (`ui/play-rpg.js`, `css/rpg.css`):
  - New adventure dialog (`.rpg-new-modal`: scenario cards, rules, players, co-op). It opens from
    the empty state, the chats head, the command `play.rpg` and
    `#/p/<id>/play?new=rpg[&scenario=<id|this>][&rules=story|rpg]` (the query only prefills).
  - Party panel (`.rpg-panel`): a side column at 1200 px and wider, a drawer below that. It holds
    cards editable by hand, quests, the mode menu and Add player.
  - Turn banner (`.rpg-turn`) and rounds inputs (`.rpg-round-input`, `.rpg-resolve`).
  - Dice chips (`.rpg-roll`) under player lines and change chips (`.rpg-change`) under GM replies.
- **Self-test**: step file `selftest/rpg.js`, run after `play`. It covers a `?new=rpg` start with
  two players, a Do turn with a roll, a sheet change and the turn passing, and a resolved round.

### 6.24 Amendments in 0.4.0: a company, and the leader (binding)

The living world (6.12, 6.18) runs a company as well as a house, a town, a city, a country or the
world, and at every scale the user may lead it. Nothing is filtered or softened: office affairs,
layoffs, firing, lawsuits, crushing a faction or exiling a person are ordinary rows, and every rule,
row, line and preset is data in `app/js/data/simrules.js` and `app/js/data/simlead.js`, editable by
the user. Reference: `docs/API-WORLD.md` ("A company, and the leader").

- **Company scale** (`SCALES`, id `company`, between `town` and `city`): 30-minute to 4-hour ticks
  (an hour by default), people keep their days, departments, rivals and investors are factions,
  the staff of a floor are crowds (homes are not), resources read Budget, Headcount, Talent, Clout.
  Only rows that name the scale run there (`factionActions: 'own'`); lawsuits and price wars run
  between the company and the outside only. The rules alone run 300 ticks well under a second.
- **The company** (`sim.company`, created only at a company scale, seeded from
  `project.world.company`): cash, revenue and burn per month, morale, reputation, product progress,
  valuation; launches at 100 (hit or flop), offers, a leaker, a dashboard history. Company event
  rows: deadlines, outages, bugs, hires and quits, poaching, promotions, office romance, exposed
  affairs and secrets, leaks, lawsuits, competitor moves, investor pressure, acquisition offers,
  layoff rumours, viral moments, big clients, drinks, padded expenses, burst pipes. Effects may use
  `company.<metric>`; conditions may read `company.<metric>` and `company.runway`.
- **Leader role** (`sim.role = 'lead'`, `SIM_ROLES`): named for the scale (`LEAD_TITLES`: Head of the
  house, Mayor, CEO, Ruler, Sovereign). `setRole(project, 'lead')` and `createSim(project,
  { scale, role: 'lead' })` start the standing (`sim.lead`: approval 0-100, personal opinions,
  history, goal, council, purse, counters). Approval moves with every order and drifts toward what
  people and crowds feel; below 20 a crisis may strike. It moves only in the role.
- **Directives** (`LEAD_DIRECTIVES`, `core/sim-lead.js`): `leadOptions(project)` lists what can be
  ordered now at this scale (a target, an option, words); `leadAct(ctx, project, directive)`
  applies the effects through the shared event machinery, logs a `user` event, people in reach
  remember, opinions shift (target, friends, foes, a department, everyone), two at most react out
  loud, approval moves. Company: hire, fire, promote, budget, crunch, day off, launch, raise money,
  cut costs, layoffs, bonuses, sue, buy a rival, sell the company, investigate, announce, goal,
  one-on-one. Towns, cities, countries, the world: taxes, build, police or army, festival, appoint,
  banish or exile, decree, goal, one-on-one, and at city scale and up investigate, fund or crush a
  faction, negotiate, war, peace. House: chores, rent, guest, house meeting, kick out, house rule,
  goal, one-on-one. Orders outside the role throw `SimError('not_allowed')`; the leader may skip
  time, the other god tools stay in `god`.
- **Free words**: in model mode one `sim.directive` call maps them to a directive, target and option
  and writes the line; without a model, or when the answer is unusable, `LEAD_KEYWORDS` maps them,
  and anything unmatched is announced in the user's words. Buttons never call the model.
- **People who leave** (fired, exiled, thrown out) are listed in `sim.goneIds` and drop out of the
  world; a rewind brings them back. Hires and guests are adults (22 or older), tagged to the world.
- **World view**: the role switch shows the leader by title; a leader tab (the title as its label)
  holds the approval meter with its trend, supporters and critics, the company dashboard (seven
  tiles with trend arrows, runway, a standing offer), the goal and last order, a directive grid with
  hints (a small form for a target, an option or words) and a free-order box. The company scale
  card uses the folder icon.
- **Starter** `glasshouse` (`scale: 'company'`, `role: 'lead'`, `art: false`): a dating-app startup,
  eight adult employees in three departments with relationships and secrets, a rival, investors,
  seven months of cash and a launch due in six weeks. Starters may carry `role`.
- **Schema additions** (optional; a 0.3.0 project loads and ticks unchanged): `sim.company`,
  `sim.lead`, `sim.goneIds`, `agent.gone`, `agent.goneT`, `event.leadId`, `project.world.company`.
- **Tasks** added to `data/tasks.js`: `sim.directive`.

### 6.25 Amendments: generated sound and animated scenes (binding)

Play can score a scene, voice the sounds a reply writes and let a fresh scene picture move, all on
the local GPU through ComfyUI, AssetForge or SwarmUI. Off by default; nothing is filtered or
softened and nothing is downloaded. Reference: `docs/AUDIO.md`.

- **Settings** (`settings.sound`, `core/sound-settings.js`, defaults in `data/sound.js`): `music`
  (off), `musicSeconds` 30 (15-120), `musicLoop` (off), `musicVariant` auto, `musicVolume`,
  `comfyUrl`; `sfx` (off), `sfxSeconds` 3 (1-10), `sfxTakes` 1 (1-4), `sfxPerReply` 2 (1-4),
  `sfxRoute` auto | assetforge | comfyui, `sfxVolume`; `animate` living | video | off (living;
  `true` from an earlier build reads as video). Settings > Interface > Sound.
- **Music** (`core/audio-gen.js`): `buildAceGraph(variant, p)` builds the ACE-Step 1.5 graph in API
  format, node for node and value for value the graph comfy-forge `TOOLS/music.py build` writes
  (tested against its output for aio, turbo and xl-sft); instrumental unless lyrics are given.
  `detectAce(env)` reads the nodes, save node, model files, keys, time signatures and languages
  from `/object_info`; aio first. `generateMusic(ctx, req)` runs it through the picture engine's
  ComfyUI client (`runGraph`, the launcher proxy, cancel of its own job) and returns an asset with
  `meta.role` music.
- **Sound effects**: `sfxRoute(ctx)` picks AssetForge through the launcher (`POST /api/sound/sfx`)
  when it is found and ready, else Stable Audio Open in ComfyUI (`buildStableAudioGraph`,
  `detectStableAudio`). `generateSfx(ctx, req)` returns an asset with `meta.role` sfx.
- **Cues** (`core/sound-cues.js`, `extractCues(text, { narrator, max })`): an em-dash sound inside
  narration (any case) and CAPS onomatopoeia inside narration; dialogue stutters, em-dash asides
  in prose and shouted dialogue are not cues.
- **Cache** (`project.sound = { cues: { [key]: { assetId, kind, text, prompt, seconds, createdAt } },
  scenes: { [signature]: key } }`): `ensureCueSound` keys an effect on its cue text and length
  (`sfxKey`), `ensureSceneMusic` a theme on its scene signature (place, ambience, genre, length,
  loop) and its prompt hash (`musicKey`). The cache is read before any model call; concurrent
  requests for one key share one job; a missing asset is made again.
- **GPU queue** (`core/gpu-queue.js`, `gpuQueue(ctx)`): pictures and videos from a local picture
  server, music and effects run one at a time per app; higher priority first; a stop while waiting
  removes the job. `generateImage` / `generateVideo` accept `gpuPriority`; animated scenes use -1.
- **Play** (`ui/play-sound.js`, `ui/scene-motion.js`): a theme per scene, cross-faded; the cues of
  each new reply (cached ones play as the message shows, a new one when ready if its message is
  still the latest); "Sound for this" on replies while effects are on; with Animate scenes set to
  video and `videoSupport` ok, every fresh "Illustrate this moment" picture gets a clip linked as
  `assetLinks[still].video` that loops muted over the still (hidden under reduce motion).
- **Launcher** (`server/storyforge.py`): `GET /api/sound`, `POST /api/sound/sfx`,
  `POST /api/sound/cancel`; AssetForge found by probe (`ASSETFORGE`, else PATH), run as an
  argument list with the prompt in a file, one job at a time, recorded by PID and stopped with its
  children by that PID on cancel, timeout (600 s) or shutdown. `doctor` and `capabilities` report
  sound as optional information. Errors in `docs/SERVER.md`.
- **Tasks** added to `data/tasks.js`: `audio.music` (scene to ACE-Step tags, bpm, key) and
  `audio.sfx` (cue to a caption-style effect prompt), both with demo builders.
- **Schema additions** (optional): `settings.sound`, `project.sound`.

### 6.26 Amendments in 0.4.0: Home modes and the WooJuice presets (binding)

- **Home** opens on five modes (`START_MODES` in `ui/home-start.js`): chat, group, adventure,
  write, simulate. Each opens a sheet; `#/?start=<mode>` opens one directly. Characters come from
  `characterSources(app)` (library worlds and starters); `worldForPicks` uses one world as is,
  builds a starter in place, or copies mixed picks into a new project with new ids. A world reopens
  on its last view (`localStorage sf.lastView.<projectId>`).
- **Stacks per mode** (`resolveStack` in `core/prompt.js`): the caller's stack, else for writing
  the project's (`forge` or `novelist`, both carrying the Story preset); in play the session's
  `stackId`, else a chat on a voice call (`session.call`) -> `speech` (WooJuice V12.1 SPEECH), a
  chat -> `settings.chatStackId` or `chat` (WooJuice V12.1 main and Format Lock), an adventure or
  RPG -> `settings.playStackId`, a non-writing project stack, or `roleplay` (the game master built
  from WooJuice and a game table; its lock lets an RPG state line through).
- **Ratings** Explicit and Unbound carry the explicit craft of WooJuice and Story, so JSON and text
  tasks get it too. **Sampler** default `woojuice` (temperature 1, top-p 0.95).
- **Chat tools** (`core/play.js`): `formatRules`, `fixMessage` (play.fix, a new version),
  `rewriteMessage` (play.rewrite), `checkContinuity` (play.check, changes nothing), `askOoc`
  (play.ooc); slash commands `/fix`, `/rewrite`, `/check`, `/ooc`, `/call [on|off]`.
- **The chat format on screen** (`kit-stream.js`): a paragraph of `>` lines renders as
  `p.sf-written` (markers removed), a whole paragraph in parentheses as `p.sf-thought`, a `VC:`
  line as `p.sf-call`. `splitSpeakers` reads bare text outside `*narration*`, `(thoughts)` and `>`
  lines as dialogue when a reply uses that format.
- **Generators**: forge.character follows the Character Maker source priority; VISION_SYSTEM and
  the vision tasks follow the Vision preset; manga.page carries the colour manga director;
  image.prompt gets `tagBank` (`TAG_BANK` in `data/visuals.js`) when the rating is explicit or
  unbound.

### 6.27 Amendments in 0.4.0: living scenes (binding)

Animated scenes need no video model: the living picture does what a living wallpaper does with a
still. Reference: `docs/LIVING.md` ("Regions", "Scene beats").

- **Regions** (`ui/living-depth.js`, `estimateRegions`, `findLights`): sky, water and up to 6 lights
  per picture, heuristic, in the maps texture's alpha as one flow code (0.5 none, below sky, above
  water). The shader drifts the sky, ripples and glints the water and pulses a glow at each light,
  scaled by the preset's motion (0 for Still).
- **Beats** (`core/scene-beats.js`, tables `BEAT_CUES`, `BEAT_TURNS`, `BEAT_STATES` in
  `data/visuals.js`): `sceneBeats(text, { narrator })` returns one-shots (lightning, flash, shake,
  flicker; at most 4, in reading order) and a state change (weather, lights, time) read from
  narration and sound cues only. `mergeBeatState`, `beatPreset`, `beatDark` turn the state into a
  preset and a darkness.
- **Play** (`ui/play-beats.js`): on `play:reply` the banner and the Stage background play the
  beats; the state is kept as `session.beats = { place, state }` and opens again for the same place.
- **Living picture**: `shot(kind, strength)` (skipped under reduce motion, hidden or off-screen),
  `setDark(amount)`; `LivingFrame.beat({ shots, state })`, `set({ ..., beat })`.
- **Setting**: `sound.animate` living (default) | video | off. Living makes no GPU job; video also
  queues the picture-to-video clip of 6.25.

### 6.28 Amendments in 0.4.4: per-mode presets (binding)

- **Lanes** (`core/prompt.js`): writing (no session), chat (`settings.chat*`), adventure
  (`settings.play*`) and voice calls (`settings.callSamplerId`, else the chat lane) each resolve
  their own stack (`resolveStack`), sampler (`resolveSamplerId`) and style (`resolveStyleId`).
  Unset (null) stacks take the lane built-in (`chat`, `roleplay`, `speech`); unset samplers and
  styles follow the writing setting, so a project saved before 0.4.4 behaves identically.
  Pickers live in the Bible ("Presets by mode"); Presets "Use in this story" still sets the
  writing lane.
- **Samplers**: built-ins `woojuice-chat` and `woojuice-speech` carry the curated WooJuice
  V12.1 / SPEECH values (temperature 1, top-p 0.95, reasoning effort low / medium). A sampler may
  carry `reasoning_effort` (Off/minimal/low/medium/high in the editor); `buildChatBody` sends it
  as `reasoning.effort` to OpenRouter and as the flat field elsewhere, and SillyTavern imports
  keep it.
- **Chat style**: the WooJuice chat stack carries a style slot that ships disabled; enabled, it
  speaks the chat lane's style, never the writing style. The writing style never reaches a chat
  otherwise.

### 6.29 Amendments in 0.4.6: task lanes for RPG, the living world and visual novels (binding)

- **Lanes** (`presetLane` in `core/prompt.js`): a chat session is the chat/call lane and any other
  session the play lane, unless the task family says otherwise: `rpg.*` is the RPG lane,
  `sim.*` the living-world lane and `vn.*` the visual-novel lane. `resolveStack`,
  `resolveSamplerId` and `resolveStyleId` take the taskId and resolve by lane; a session's own
  `stackId` still wins over the lane. Unset lane stacks take their built-ins: `rpg` (RPG game
  master) and `worldsim` (living world), both built from WooJuice V12.1 discipline with the
  rating slot carrying the explicit craft. Settings: `rpgStackId`, `rpgSamplerId`, `rpgStyleId`,
  `simStackId`, `simSamplerId`, `simStyleId`, `vnSamplerId` (null = lane built-in / writing
  setting). Pickers in the Bible, "Presets by mode".
- **Samplers**: built-ins `woojuice-rpg` (1 / 0.95 / reasoning low), `woojuice-vn` (0.95 / 0.95)
  and `woojuice-sim` (0.9 / 0.95). JSON tasks keep the utility base and their tuned temperatures
  unless their lane sampler was set explicitly; then the lane's sampler values win over the
  task's temperatures while task ceilings (`max_tokens`, stop) still stand
  (`explicitLaneSamplerId` in `core/context.js`). Visual novel scripts are JSON, so the VN lane
  is a sampler lane; its wording stays the editable `vn.script` task prompt.
- **Personas** are per-world saved identities (`project.play.personas`, Play > Personas) plus
  Codex characters marked Player character; see `docs/CHAT.md`.

### 6.30 Amendments in 0.4.7: preset settings parity and empty replies (binding)

- **Sampler fields** (editor in Presets, transport in `PARAM_KEYS`): temperature, top_p, top_k,
  min_p, repetition/frequency/presence penalties, seed (negative = random, not sent), verbosity,
  logit bias (imported pass-through, no editor), reasoning effort, `max_tokens`, `max_context`.
  SillyTavern imports carry all of them (`openai_max_tokens`/`openai_max_context` mapped).
- **Honoured**: a preset's `max_tokens` is the reply cap when the caller and task set none
  (prose and explicit-lane calls), clamped by the model and by half the effective context; a
  preset's `max_context` caps the call context (Settings context budget still caps all; an
  explicit preset size may exceed the automatic cap). See DECISIONS.md 0.4.7 for the
  fields deliberately not carried (tool calling, `n` > 1, per-source model fields).
- **Empty completions**: a prose or text call that comes back empty or reasoning-only retries
  once at double the reply cap (`callWithEmptyRetry`); still empty surfaces the guiding error
  instead of a blank reply.

### 6.31 Amendments in 0.4.8: settings organisation, VN lane, reasoning headroom (binding)

- **Three surfaces, one lane model**: Settings `defaults` carry per-mode stack/sampler/style/
  context for new stories (inherited at creation); the Bible carries the same lanes per story;
  Presets edits presets ("Use for new stories" = writing-lane default, stack and sampler
  included; ST import report offers chat/writing assignment for the open story).
- **Context size precedence** (`core/context.js`): the story's per-mode context setting
  (`contextWrite/Chat/Play/Rpg/Sim/Vn`) wins, then the preset sampler's `max_context`, then the
  resolved model context — always under the global Settings budget when set.
- **Visual novel lane**: built-in `visual-novel` stack; on `vn.*` utility calls its text blocks,
  Style slot (in the VN lane's style) and the custom directive ride along (`buildUtility`).
  Settings `vnStackId`/`vnStyleId`/`vnSamplerId`/`contextVn`.
- **Empty replies**: prose/text calls retry once at `max(2x cap, 8192)` (context-capped); JSON
  correction attempts bump the same way. Built-in WooJuice chat/speech/RPG samplers carry
  max_tokens 8192/6000/8192.

### 6.32 Amendments in 0.4.9: stop rollback and VN character start (binding)

- **Stopped turns leave no memory**: a group `playTurn` aborted mid-turn removes the player
  message and every reply the turn landed, restores the lore timers/vars snapshot, schedules no
  summary, and rethrows — the same contract as single-speaker turns, RPG turns/rounds, writing
  continuations and manga pages (all audited 0.4.9; Forge stops remain an explicit
  Keep/Discard draft).
- **Visual novel character start**: `sceneWithCharacter` opens a scene with the character's
  enter line on stage; the scene manager's "With a character" menu and the VN empty state's
  "Scene with …" action use it, mirroring Play's "New chat with…".

### 6.33 Amendments in 0.4.10: preset-synced formatting (binding)

- `formatProfileOf(stack)` derives the formatting family from the resolved stack's own lock text
  (WooJuice: FORMAT LOCK mandating bare speech; GM: state-line lock with quoted speech; else
  generic). Player Do/Say rendering (`formatInput`) follows it — WooJuice: bare plain speech and
  asterisked actions; GM/generic: quoted speech and plain actions — in session history, play and
  regenerate inputs, RPG narration lines, summary transcripts and recall chunks. Fix-format takes
  its rules from the same lock text; impersonate defers to the chat's format lock. Read-aloud
  segmentation already auto-detects the lock format per reply.

### 6.34 Amendments in 0.4.11: history uses the real registry (binding)

- Every `sessionHistory` call in core passes the caller's preset registry (`{ presets }`), so a
  user-imported chat stack resolves for formatting exactly as it does for the prompt itself;
  with no registry, an unknown custom stack id falls back to the built-in chat stack's profile
  instead of generic. Regression-covered by the custom-stack `playTurn` test in
  tests/mode-presets.test.js.

### 6.35 Amendments in 0.4.12: bubble display follows the profile (binding)

- Player Say bubbles render through `sayBubbleText(text, profile)` with the session's resolved
  chat-stack profile: WooJuice = bare plain text, otherwise quoted. Display, prompt input and
  history therefore agree for any selected stack.

### 6.36 Amendments in 0.5.0: Chats, apart from the story (binding)

- Top view `chats` (`#/chats`, `views/chats.js`; `?q=` pre-fills the search, `?fav=1` opens on
  favourites). It lists recent chats across every world, newest first, and the characters of the
  library with search, favourites and tags. Chat data does not move: sessions stay in
  `project.play.sessions`.
- The listing index carries `index.chats = chatSummaries(project)` (core/chats.js: id, title,
  mode, castIds, castNames, avatarId, group, messages, last, lastRole, updatedAt; newest 40), written
  by `addListingIndex` on every save. A world saved before 0.5.0 is summarised from its document.
- One tap on a character goes to `chatTarget(character, chats)`: the newest one-on-one chat with
  them in their world (`?session=`), else a new chat (`?chatWith=`). Group chats and adventures
  are never "their" chat. The Chats view reads every chat of a world it has loaded (the newest 40
  worlds, library first), so a chat past the index cap is still found.
- Favourites: `entry.fields.favourite`; a card's own `extensions.fav` counts and follows, so a
  favourite survives export to SillyTavern. Favourites sort first on every character shelf.
- The rail shows an open world's views in three captioned groups, `RAIL_GROUPS` in shell.js:
  Chat (play), Story (write, vn, manga), World (simulate, codex, gallery). Home's things to do are
  grouped the same way (`START_GROUPS` in home-start.js: Chat, Story and worlds).
- Custom CSS: `settings.ui.customCss` (at most 100,000 characters) is one `<style id="sf-custom-css">`
  kept after every built-in and view stylesheet (`app.css` inserts view sheets before it). `?nocss=1`
  starts without it. It goes out with the settings in a library export (a backup of your own), but
  a library import leaves settings alone and cards never carry CSS, so no one else's file applies it.
- The look check (`askLook`, task `look.check`) sends the reference picture first and the new picture
  second, as the task text reads them.
