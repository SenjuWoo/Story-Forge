# Story Forge shell (U0)

The app frame every view lives in: boot, routing, the `app` object, the rail and top bar, the
command palette, model switch, context inspector, Home, onboarding, Settings and the in-app
self-test. This page is the contract for view builders. `docs/SPEC.md` section 7.4 is the source;
where this page adds detail, the code in `app/js/ui/` matches this page.

Files: `app/index.html`, `app/js/ui/{main,app,shell,shell-data,shell-topbar,shell-palette,
shell-models,shell-inspector,router,errors,oauth,selftest}.js`, `app/js/ui/views/{home,chats,onboarding,
settings,placeholder}.js`, `app/js/ui/settings-{models,ui,data}.js`, `app/js/ui/setup.js`,
`app/css/{shell,view-home,view-settings,setup}.css`.

## 1. Boot

`main.js` is the only module with top-level side effects.

1. `GET api/ping`. A response means the launcher serves the page (`app.isLauncher = true`).
2. Store: `detectStore()` (launcher files, else IndexedDB). With `?selftest=1` or `?demo=1` the
   store is a `MemoryStore` and keys live in an in-memory storage.
3. `loadSettings(store)`; `loadPresets(store)`; `createContext({ store, settings, presets, keyStorage })`.
4. `configureLLM({ proxyBase: isLauncher ? '/api/proxy' : null, getKey })`, then
   `ctx.proxyBase`, `ctx.getKey` and `ctx.fetchImpl` are set for the image engine.
5. `createApp(...)` builds `app` (also `globalThis.storyforge` for devtools).
6. OpenRouter sign-in return (`?code=`) is finished, `mountShell()` renders, the first-run screen
   (`views/onboarding.js`, see "Setup and first run" below) opens when `settings.onboarded` is
   false, URL hooks run, and `?selftest=1` runs the self-test.

A boot failure shows a plain message with Reload and an offline-demo link, never a blank page.

## 2. Routes

| Hash | View module | Notes |
| --- | --- | --- |
| `#/home` | `views/home.js` | Library, starters. Unknown hashes land here. |
| `#/chats` | `views/chats.js` | Recent chats across worlds, characters with search, favourites, tags; one tap resumes the last chat (SPEC 6.36). `?q=`, `?fav=1`. |
| `#/forge` | `views/forge.js` | |
| `#/settings` | `views/settings.js` | `?tab=models\|defaults\|interface\|data` |
| `#/presets` | `views/presets.js` | |
| `#/p/<id>/write` | `views/write.js` | `#/p/<id>` alone means write. |
| `#/p/<id>/bible` | `views/bible.js` | The rail marks Write active for bible. |
| `#/p/<id>/play`, `vn`, `manga`, `world`, `codex`, `gallery` | `views/<name>.js` | |

- Extra path segments go to `params.rest`: `#/p/prj_x/write/ch_3` gives `rest: ['ch_3']`.
- A query after the hash goes to `params.query`: `#/p/prj_x/play?scene=2` gives `{ scene: '2' }`.
- Project ids match `^[A-Za-z0-9_-]{1,64}$`; anything else is treated as unknown (Home).
- On a project route the shell opens the project before mounting. A missing project goes to
  Home with `replace`, and a toast says so.
- The project stays open when you go to a top-level route (Home, Settings). The rail keeps the
  project group visible while a project is open. `app.closeProject()` closes it.

`router.js` exports `parseRoute(hash)`, `formatRoute(nameOrRoute, projectId?, params?)` and
`toHash(target, currentProjectId?)` if a view needs to build links:

```js
import { formatRoute } from '../router.js';
formatRoute('play', project.id, { query: { scene: 2 } }); // '#/p/prj_x/play?scene=2'
```

## 3. View contract

```js
// app/js/ui/views/<name>.js
/** @returns {Function|Promise<Function>|undefined} unmount */
export async function mount(el, app, params) { ... return () => { ... }; }
```

- `el` is a fresh `div.shell-view` inside the scrolling outlet `main#view`. The outlet scrolls;
  give your root `min-height: 100%` if you need full height. Do not touch nodes outside `el`
  (overlays from the kit are fine).
- `params` is `{ rest, query, projectId, name }`. On project routes `app.project.get()` is already
  the open project when `mount` runs.
- `mount` may be async. The shell awaits it, then awaits `unmount` (sync or async) before the
  next view mounts. Remove listeners, timers, shortcuts and effects in `unmount`.
- A missing module (404) shows the placeholder ("X is on its way"). A module that fails to import
  or whose `mount` throws shows the placeholder with the error in a details box. The rail and top
  bar keep working either way.
- `main#view` carries `data-view="<name>"` and `data-view-state="loading|ready|placeholder|error"`.
  The shell emits `view:ready` `{ name, state }` once a view is in place.
- A navigation token guards every step: if the route changes while your module loads or mounts,
  your `unmount` is called right after `mount` resolves.

Per-view CSS: call `await app.css('view-<name>')` at the top of `mount`. It adds
`<link href="css/view-<name>.css">` once and resolves on load, error or after 2.5 s.

### Minimal complete view

```js
// app/js/ui/views/codex.js (shape only: `project.codex` is an illustrative field, not the schema)
import { h, Button, EmptyState, shortcut } from '../kit.js';

export async function mount(el, app, params) {
  await app.css('view-codex');
  const project = app.project.get();
  const root = h('section.codex', null,
    h('h1.codex-title', null, () => `${app.project.get()?.title || ''} - Codex`),
    Button({
      label: 'Add entry', icon: 'plus', variant: 'primary',
      onClick: () => {
        project.codex = project.codex || [];
        project.codex.push({ id: `cx_${Date.now()}`, name: 'New entry' });
        app.saveProject(); // mutate in place, then save; app.revision bumps
      }
    }),
    () => (app.revision.get(), (project.codex || []).length
      ? h('ul', null, project.codex.map((e) => h('li', null, e.name)))
      : EmptyState({ title: 'Nothing yet', body: 'Entries you add show up here.' })));
  el.appendChild(root);

  const offOpen = app.on('settings:changed', () => { /* e.g. re-read app.settings.ui */ });
  const offKey = shortcut('ctrl+e', () => { /* scoped shortcut */ }, { scope: root });
  const offCmd = app.commands.register({ id: 'codex.add', title: 'Add codex entry', hint: 'Codex', run: () => root.querySelector('button').click() });
  return () => { offOpen(); offKey(); offCmd(); };
}
```

## 4. The `app` object

### Signals (kit signals: `get`, `peek`, `set`, `update`, `subscribe`)

| Member | Value |
| --- | --- |
| `app.project` | The open Project or `null`. Projects are mutated in place, so `set` is not called on edits. |
| `app.revision` | Number bumped on every `saveProject()` and project open. Read it in a reactive child to re-render after in-place edits. |
| `app.route` | `{ name, projectId, params: { rest, query } }` |
| `app.saveState` | `'saved' \| 'dirty' \| 'saving' \| 'error'` (top bar shows it) |
| `app.tasks` | Running tasks `[{ id, label, started, status, stop }]` |
| `app.lastReport` | Latest context report from `ctx` (meter and inspector) |
| `app.immersive` | `true` while the chrome is hidden |

### Plain members

`app.version` (string), `app.isLauncher` (boolean), `app.ctx`, `app.store`, `app.settings`
(live object; change it, then `app.saveSettings()`), `app.presets`, `app.keyStorage` (pass it to
`getKey/setKey` so self-test and demo keys stay in memory), `app.flags` (parsed URL flags).

### Projects

| Call | Result |
| --- | --- |
| `app.openProject(id)` | `Promise<Project\|null>`. Flushes pending saves, migrates, emits `project:close` / `project:open`. Not found: toast, `null`. Views normally navigate instead: `app.navigate('#/p/<id>/write')`. |
| `app.closeProject()` | Flushes, sets `project` to null, emits `project:close`. |
| `app.saveProject({ now } = {})` | `Promise<boolean>`, never rejects. Debounced 800 ms, coalesced, never two writes at once. `now: true` writes at once. Resolves `true` when a write that includes this change finished, `false` on failure. A failing store shows one toast with Retry, not one per call. The queue flushes on `visibilitychange` (hidden) and `pagehide`. |
| `app.flushSave()` | Writes anything pending now; resolves when the queue is empty. |
| `app.newProject(partial?)` | Project, returned synchronously with `settings.defaults` applied (`ratingId`, `styleId`, `artStyleId` when the partial leaves them empty). Its first write starts at once; `app.openProject(id)` works immediately; `await app.whenWritten(id)` waits for the write. |
| `app.addProject(project)` | `Promise<Project>`. Adds an already-built project (from `projectFromStarter`, the forge, an import) after migration; resolves once written. No defaults applied. Not for `newProject` results, which are already being written. |
| `app.listProjects()` | `Promise<[{ id, title, updatedAt, kind, index }]>`, newest first, includes projects still being written. `index` carries the store's listing fields plus `genreIds`, `coverAssetId`, `premise`, `starterId`. |
| `app.deleteProject(id, { confirm = true })` | `Promise<boolean>`. Asks with `confirmDialog` unless `confirm: false`. Closes it if open. Images stay in the asset store. |
| `app.duplicateProject(id)` | `Promise<Project\|null>` (new id, " (copy)" title). |
| `app.importProjectFile(file)` | `Promise<Project\|null>`. Accepts a Story Forge bundle or bare project JSON (new id on collision), a library export, a character card PNG (the picture becomes the character portrait and cover) or card JSON. |
| `app.exportProject(id)` | Downloads a JSON bundle with the project's assets. Keys are never included. |
| `app.exportLibrary()` / `app.importLibrary(lib)` | Whole library (projects, assets, presets, settings without keys). |

### Assets

- `app.asset(id)`: `Promise<string|null>`, a data URL. LRU cache of 60.
- `app.deleteAsset(id)`: `Promise<boolean>`. Removes it from the store (`store.del`) and the cache.
  Make sure nothing references it first.
- `app.saveAsset(asset)`: the asset id, returned at once (`await` on it works too). Needs
  `dataUrl`; `mime`, `width`, `height`, `prompt`, `provider` recommended. The cache is filled
  first, so `app.asset(id)` is instant afterwards. The store write runs in the background;
  `await app.assetWritten(id)` resolves `true` once it landed (`false` if it failed, with one error
  toast). Exports wait for pending asset writes themselves.

### Model work: `app.task`

```js
import { continueStory } from '../../core/write.js';

const block = await app.task('Writing the next scene', (signal, task) => {
  let streamed = '';
  return continueStory(app.ctx, project, {
    signal,
    onDelta: (s) => { streamed += s; preview.textContent = streamed; },
    onStatus: (q) => task.setStatus(`Queue position ${q.queuePosition}`) // AI Horde
  });
}).catch(() => null); // already explained in a toast
if (!block) return;  // undefined: stopped by the user; null: failed
app.saveProject();
```

- `fn(signal, task)` runs synchronously inside the call, so pass `signal` to every request.
  `task` is `{ id, signal, setStatus(text) }`.
- The top bar shows the label, status, elapsed time and a Stop button. **Esc** stops the most
  recent task (global shortcut). `app.stopTask()` does the same from code.
- Resolves `fn`'s value. A stop (abort) resolves `undefined` and shows nothing.
- Any other error is explained in a toast with Retry (re-runs the task), unless `opts.silent`.
  Then it is rethrown so you can update your own UI. It is marked reported, so the global error
  handler stays quiet. Catch it if you do not want an unhandled rejection:
  `app.task(...).catch(() => {})`.
- `opts.retry: false` drops the Retry action; `opts.status` may pass your own signal.

### Errors

- `app.explainError(err, { retry, provider })` returns
  `{ title, body, actions: [{ label, run }], code, tone, quiet }`. It recognises every `LLMError`
  code (`aborted` is `quiet` with no actions), `SimPaused`, image, JSON, store, settings, schema,
  export and card errors, by `name` and `code`. A network error on a local provider names the URL and, on the
  static page, says it needs the launcher. A Horde rate limit suggests a free OpenRouter key.
  Actions come from: Retry, Open settings, Switch model, Use the offline demo.
- `app.showError(err, opts)` shows that explanation as a toast with the first action and marks
  the error reported. Use it for errors you caught yourself outside `app.task`.
- `isReported(err)` and `markReported(err)` (exported from `app.js`) mark errors already shown.

### Settings, look and voice

- `app.saveSettings()`: `Promise<boolean>`. Persists, applies the look and emits
  `settings:changed`.
- `app.theme(id?)`: `'oled' | 'dusk' | 'ember' | 'paper'`. Without an argument returns the current
  theme.
- `app.accent(hex | null)`: sets the accent for the moment. `null` returns to the automatic
  accent: `settings.ui.accent` if set, else the open project's first genre accent, else the theme
  default. The shell re-applies the automatic accent on every project change and save, so a
  lasting override belongs in `settings.ui.accent`.
- `app.applyUi()`: re-applies `settings.ui` (theme, reduce motion, `--read-size`, `--font-read`,
  accent) to `<html>` without saving. Use for live previews.
- Interface settings live under `app.settings.ui`: `themeId`, `textSize`, `font` (`serif|sans`),
  `accent`, `typewriter`, `reduceMotion`, `livingImages`, `soundscape`, `tts`, `ttsVoice`,
  `immersive`. Read `app.settings.ui.reduceMotion`, not `app.settings.reduceMotion` (LIVING.md
  shows the wrong path). `<html data-reduce-motion="true">` is set too.
- `app.speak(text, { voice, rate, entry, split, onLevel, onStart, onEnd, signal })`:
  `Promise<boolean>` (true when it finished). With `entry`, quoted dialogue is read in that
  character's voice and the rest in the narrator's (`split: 'one'` reads all of it in the entry's
  voice). The browser voices or the speech server read it sentence by sentence. `onLevel(0..1)`
  drives a talking portrait's mouth. `voice` and `rate` still set a browser voice for the narrator, as
  older callers expect. `app.stopSpeaking()` cancels. Also `app.listVoices(engine)`,
  `app.refreshServerVoices()`, `app.findVoiceServers()`, `app.speechSettings()`. Voices,
  servers and `micButton(app, { onText, onPartial, lang, label, class })` from `ui/voice.js`:
  `docs/VOICE.md`. Settings: `settings.speech`, `settings.speechProviders` (no key there).
- `app.modelLabel(role = 'writer')`: `Promise<string>`, e.g. "Offline demo",
  "OpenRouter - deepseek/...", "openrouter/free", "AI Horde - 12 community models".

### Setup and first run (`app/js/ui/setup.js`, SPEC 6.21)

- `setupStatus(app)`: what works right now, from the settings and the last check, with no network:
  `{ words, pictures, voice, problems, checkedAt }`. Each area is
  `{ area, ok, state: 'ok'|'unchecked'|'problem'|'off', label, fix }`; `problems` is
  `[{ area, server?, message, fix }]`, one plain fix each. Any view may read it (a status dot, a
  hint); it never changes anything.
- `runSetupCheck(app, { signal, apply, pictures, detect, onLines, userChose, prove })`:
  `Promise<{ detect, plan, lines, stopped }>`. After `signal` aborts nothing more is applied,
  nothing is recorded as failed and `settings.setup` is not written (a candidate already in place
  stays, unproven); `userChose()` true ends the words part without touching the writer again.
  Plans are merged into `app.settings` in place (nested objects and the providers list keep their
  identity; providers are only appended). `prove: { text, picture }` replaces the proofs
  (self-test). Asks the launcher what runs (`GET api/detect` through `app.ctx.fetchImpl`, skipped
  without the launcher), makes the plan (`core/setup.js makePlan`), applies it only when `apply`
  is true, proves the words with one short line and, for a picture server on this PC (or every
  service with `pictures: 'all'`), one small picture. `onLines` gets the live state of the three
  lines. Records `settings.setup = { at, text: { ok, cause? }, picture?: { ok, cause? }, plan: {
  problems } }`. `detect` replaces the launcher call (self-test).
- `SetupChecklist({ lines, onChange, onUse })`: the three lines (`.setup-line[data-area]` with
  `data-state`), each with `.setup-change`; `.setup-use` appears when a working program was found
  for a line that fails.
- `setupSection(app)`: the Setup box at the top of Settings > Models (`.setup-box`, button
  `.setup-check` "Check everything again", `.setup-problems`, `.setup-st`). Never applies a plan.
- `openStImport(app, { files?, onDone? })`: the "Bring my SillyTavern" sheet (`.st-modal`, steps
  `.st-step[data-step="where"|"what"|"run"|"done"]`, primary button `.st-run`). With `files` it
  starts from those (the same core as the launcher route). Home's `.home-st` and `#/home?import=sillytavern` open it.
- `showOnboarding(app, { detect?, apply?, prove? })`: the first-run screen. It applies the plan on
  a real first run only (no `settings.setup` yet, the writer still the shipped AI Horde default,
  not `?demo=1` or `?selftest=1`); otherwise it shows what it finds and proves what is set. Start
  and Skip stop a running check; a route picked under Words > Change wins. Selectors: `.onb`,
  `.onb .setup-line[data-area]`, `.onb-route[data-route]` (behind Words > Change),
  `.onb-more-change` (rating, style, theme), `.onb-st-open`, `.onb-recheck`, `.onb-start`,
  `.onb-skip`.

### Shell hooks

`app.navigate(target, { replace })` (a hash, a bare path or a project view name such as `'play'`),
`app.openModelSwitch({ role })`, `app.openContextInspector()`, `app.openPalette()`,
`app.setImmersive(on)`, `app.useDemo()` (writer becomes the offline demo).

### Events: `app.on(name, fn) -> off`, `app.emit(name, data)`

| Event | Data |
| --- | --- |
| `project:open` | Project |
| `project:close` | Project |
| `project:saved` | Project |
| `project:deleted` | id |
| `settings:changed` | settings |
| `presets:changed` | presets or `null`. Emitted by a library import, which replaces `app.presets` (and `ctx.presets`) with a new object; emit it yourself after you change presets. Always read `app.presets` at use time, never keep a reference from `mount`. |
| `route` | route |
| `view:ready` | `{ name, state }` |
| `play:reply` | `{ sessionId, messages }`: new replies in Play (the sound hook; emitted by the Play view). |
| `marks:changed` | `{ assetId, marks }`: a picture's face marks were saved or removed ("Mark the face"); talking portraits of that picture rebuild. |
| `voices:changed` | `{ engine }`: the speech server's voice list was read again. |

### Commands: `app.commands.register({ id, title, hint, icon, run, when }) -> dispose`

Shows in the palette (Ctrl+K) under Commands. `when()` hides it while false. Register in
`mount`, dispose in `unmount`. Built-ins: new story, switch model, context inspector, immersive,
offline demo, import, export, close story and the four themes.

## 5. Keyboard and conventions

- Global: **Ctrl+K** palette, **Ctrl+.** immersive, **Esc** stops a task, else leaves immersive.
- When nothing runs, the global Esc handler returns `false` so the key reaches the next handler.
  Your own Esc handlers must do the same when idle. Kit modals and drawers stop Esc themselves.
  Scoped shortcuts (`shortcut(..., { scope })`) outrank global ones.
- Text only through `h()` children or `textContent`. No `innerHTML` with dynamic data, no
  `alert`/`confirm`/`prompt` (use `confirmDialog`, `toast`).
- Keys never leave `localStorage`: never put them in project docs, settings docs, exports, logs or
  toasts. Use `getKey(id, app.keyStorage)`.
- Prompt text comes from `app/js/data/`; views never build prompts.
- Phones (under 720 px): the rail becomes a bottom bar, the top bar hides save state and context
  text. Kit hover tooltips are hidden on touch screens.
- Kit tooltips (`data-tip`, also set by `title` on kit buttons) are `::after` boxes that take
  layout space while hidden. A control near a right edge needs `data-tip-pos="left"` (or
  `tipPos: 'left'` on `IconButton`), or its tooltip is clipped and can add a sideways scrollbar to
  your own scroll containers. The outlet itself only scrolls vertically: give wide content its own
  `overflow-x: auto` element.

## 6. Self-test

`?selftest=1` boots on a memory store with the offline demo writer, then runs step files in this
order: `shell, forge, write, play, vn, manga, world, codex, presets, gallery, setup` from
`app/js/ui/selftest/<name>.js`. A missing file (404) is listed under `skipped`. The verdict is
written to `<pre id="selftest-result">` as JSON
`{ ok, passed, failed: [{ step, error }], skipped, steps, ms }` and shown in an overlay.
`python tests/e2e/smoke.py` starts the server, runs headless Edge or Chrome and exits 0 only when
`ok` is true.

A step file exports `steps`:

```js
// app/js/ui/selftest/codex.js
export const steps = [
  {
    name: 'codex adds an entry',
    async run(app, { go, click, type, waitFor, expect, text, sleep, press, closeLayers }) {
      const p = app.newProject({ title: 'Codex test' }); // starts its own write
      await app.whenWritten(p.id);
      await go(`#/p/${p.id}/codex`);
      await click('.codex button');
      await waitFor(() => (app.project.get().codex || []).length === 1);
      expect(await app.saveProject({ now: true }), 'saved');
    }
  }
];
```

Helpers:

| Helper | Does |
| --- | --- |
| `go(hash)` | Navigates and waits until `#view` reports ready, placeholder or error for the new route. Resolves the state. |
| `waitFor(selectorOrFn, ms = 8000)` | Polls until the selector matches or the function returns truthy; resolves it. |
| `click(sel)` | Waits, then clicks (fails on disabled). |
| `type(sel, text)` | Sets the value and fires `input` and `change`. |
| `press(key, opts, target)` | Dispatches a `keydown`. |
| `text(sel)` | Trimmed text content. |
| `expect(cond, message)` | Throws `message` when false. |
| `sleep(ms)` | Timer wait. |
| `closeLayers()` | Esc on every open modal, drawer and menu (also run after each step). |

Rules: steps share one app and run in order, so start each step with `go()` and create the data
it needs. A step fails on any uncaught error or unhandled rejection during it, and on a view that
mounted with `data-view-state="error"` when the step checks for it. Avoid
`requestAnimationFrame` and `transitionend` waits (headless virtual time); the self-test sets
`reduceMotion`, turns off the typewriter and living images. A step that needs motion (the talking
bust step in `selftest/vn.js`) turns it on for itself and restores the settings in `finally`.

Steps for talking portraits and voices: `shell` "settings: the Voices section renders"; `gallery`
"look lock: a picture with blink and talk frames plays them" (Blink and talk shows a `.media-frames.talking[data-tier]` with a canvas, the Talk
switch sets `is-speaking`, "Mark the face" is offered) and "talking portrait: marks on a picture beat
face finding"; `vn` "busts are talking portraits" (every bust has a tier, the speaker's mouth moves
while its line types and stops after).

Useful selectors: `#view[data-view][data-view-state]`, rail buttons `[data-rail="<name>"]`, the
task Stop button `.shell-task-stop`, save state `.shell-save[data-state]`, palette
`.shell-palette-input` and `.shell-palette-item`.

## 7. URL hooks

All are query parameters before the hash (`/?demo=1&seed=1#/home`).

| Parameter | Effect |
| --- | --- |
| `selftest=1` | Memory store, offline demo writer, runs the self-test. |
| `only=shell,write` | With `selftest=1`: run only those step files (`python tests/e2e/smoke.py --url-extra "only=shell,write"`). |
| `demo=1` | Memory store and the offline demo writer, onboarding skipped. Nothing is saved. |
| `seed=1` | With `demo=1`: adds the first starter world to the library. |
| `open=onboarding` | With `demo=1`: shows the first-run screen (it checks, never applies). |
| `open=palette \| settings \| models \| switch \| inspector \| project` | Opens that surface after boot. `project` opens the first project on `tab` (default `write`). |
| `tab=<name>` | Settings tab for `open=settings`, or the project view for `open=project`. |
| `theme=oled\|dusk\|ember\|paper` | Theme for this load. It changes the live settings, so on a real library the next settings save keeps it. The paint mirror is not written while the flag is present. |
| `motion=off` | Reduce motion for this load, same rules as `theme`. |
| `debug=1` | Uncaught errors also show as toasts. |
| `shot=play-new \| play-chat \| play-stage` | With `demo=1&seed=1&open=project&tab=play`: the new-session dialog, a group chat of three, the same chat in the Stage layout. |

Screenshot recipes used for visual QA (1440x900 unless noted):

- `/?demo=1&open=onboarding&motion=off` the first-run screen
- `/?demo=1&seed=1&motion=off` Home with the starters and one project
- `/?demo=1&open=models&motion=off` Settings, Models tab
- `/?demo=1&seed=1&open=palette&motion=off` command palette
- `/?demo=1&seed=1&open=project&tab=manga&motion=off` a project route showing the placeholder
- the Home URL at 390x844 with mobile emulation

## 8. Pictures and sound (`app/js/ui/media.js`)

Every view uses these instead of calling `images.js`, `living.js` and `soundscape.js` directly.
`css/living.css` (already on the page) styles them.

| Export | Does |
| --- | --- |
| `makeImage(app, request, { label, caption, link, project, gallery = true, save = true })` | Runs the image engine as an `app.task` (top bar, Stop, queue status, explained errors), stores the asset, files it in `project.gallery` and saves. `request` is what `characterImageRequest`, `expressionImageRequest`, `locationImageRequest`, `sceneImageRequest` or `panelImageRequest` return; an `init.assetId` (look reference) is loaded through `app.asset()`, and when the provider cannot paint from a picture the engine's `meta.initNote` is toasted once per kind. Resolves the asset id, `undefined` when stopped, `null` when it failed or pictures are turned off (it says so). `link` is `{ type, id }` of what the picture belongs to. You still set the id on your own object (`entry.portraitId`, `panel.assetId`, ...). |
| `importImage(app, fileOrDataUrl, { caption, link, project, gallery = true })` | A picture from the user (drop, paste, file picker) becomes an asset, scaled to 1600 px. Resolves `{ id, dataUrl, width, height }`. |
| `addToGallery(project, { assetId, caption, prompt, link })` | Gallery item, newest first. |
| `LivingFrame(app, { assetId, src, preset, hint, fit, interactive, ratio, label, class, living })` | `{ el, set({ assetId, src, preset, hint }), snapshot(), pause(), resume(), destroy() }`. Shows an asset as a living image (a plain picture when living images are off), a soft placeholder when empty. Fills its parent, or pass `ratio` (`'16 / 9'`). `hint` (a prompt or scene text) picks the motion preset when `preset` is not given. Call `destroy()` in `unmount`. |
| `FramePlayer(app, { base, blink, talk, fit, label, class, entry })` | `{ el, portrait, talk(on), setLevel(v), pulse(text), destroy() }`. A picture with painted blink and talk frames, now a thin wrapper over `talkingPortrait` (`ui/talking.js`, `docs/LIVING.md` "Talking portraits"). |
| `ambience(app)` | The app's one soundscape: `play(ambienceId)`, `stop()`, `toggle(ambienceId)`, `on`, `current`. `play` does nothing while `settings.ui.soundscape` is off. Ambience ids come from the genre (`GENRES[].ambience`) or a living preset's `particles`. |

## 9. Codex lore controls (`app/js/ui/codex-lore.js`)

The codex edits the 0.3.0 lore, card and recall data (SPEC 6.17) in plain words. Every control
writes straight into the project and saves; nothing here builds a prompt.

| Export | What it is |
| --- | --- |
| `LoreSection(project, entry, onChange)` | The "When this is used" sheet section (`data-section="when"`) of a lore, place, faction or item entry: also-needs words and their logic, where it goes (`POSITION_OPTIONS`; depth and role appear for "Inside the story", the outlet name for an outlet), chance, who it belongs to (whole story, a character, one chat, the reader's persona) and a folded `details.cx-lore-adv` with the advanced switches. Each hint names the SillyTavern term. Writes `entry.lore` sparse: a value equal to the default is removed. |
| `CardInstructions(project, entry, onChange)` | The "Card instructions" section (`data-section="card"`) of a character: their system prompt, post-history instructions and character note with its depth and role, through `setCardField`. |
| `openLoreRules(app, project)` | Drawer (`.cx-lore-drawer`): project lore settings, "Use the card's own instructions" (`project.settings.cardPrompts`) and recall (off / keywords / meaning, share of the context, pieces, embedding model). |
| `openDataBank(app, project)` | Drawer (`.cx-bank-drawer`): notes recall can search (`project.memory.documents`): new note, add text files, rename, scope (whole story, a character, one chat), remove. |

The codex "more" menu and the command palette open both drawers (`codex.lore.rules`,
`codex.databank`). The context inspector (`shell-inspector.js`) lists the lore that went in and
why, what stayed out and why (folded), the lead's card instructions, the recalled pieces with
their scores, and banned words.

## 10. World view (`app/js/ui/views/world.js`)

The living world at every scale (SPEC 6.12, 6.18). The engine (`core/sim*.js`) does all the
thinking; the view reads it through `core/sim-view.js` and changes it only through the runner
(`world-runner.js`: one lock, so nothing lands inside a tick that is later rolled back).

| Part | File | What it is |
| --- | --- | --- |
| Start screen | `views/world.js` | Your worlds (parked worlds with Open, `.world-open`), the cast, the scale picker (`ScalePicker`, `.world-scale-card[data-scale]` with the scale's one-line description; a starter's `scale` is preselected), the mode cards, then seed (the first number input in `.world-start-opts`), time per tick (the scale's choices) and the call cap. "Bring the world to life" (`.world-begin`) calls `createWorld`, which parks a world that is still active. |
| Clock bar | `views/world.js`, `world-modes.js` | Time (the calendar at country and world scale), Play/Step/speed, Model/Rules (`.world-mode`), the role switch (`RoleSwitch`, `.world-role`: Watch / Live in it / Play god, always visible; Live asks who you are when nobody is chosen yet) and the world switcher (`WorldSwitcher`, `.world-worlds`: switch, new world, rename, fork, delete), the call meter. |
| Map | `world-map.js` | A flat world shows every place (0.2.0). A nested world shows one level: a place with places inside gets a zoom-in (`.world-node-zoom`) that sets `sim.focusId` (`setFocus`), a breadcrumb (`.world-crumbs`, "Everywhere" first) goes back up and says who stands on the level place itself and how many are elsewhere. People appear on the card at this level that holds where they are; dormant people are dimmed, the player is ringed. |
| God tools | `views/world.js`, `world-god.js`, `world-tools.js` | Shown in Play god only (Novelise stays in every role): World event, Surprise, Powers (`godMenu`: weather, season, bless, curse, lift, disaster, plague, festival, any event row, war, peace, meet, feel, kill, revive, newcomer, new faction, fork; each a small form that calls `godAct`), Skip ahead (`skipOptions`: fast rules ticks for an hour to a day, a time skip with a summary for a week to a year), Reset (drops the active world; parked worlds stay). |
| Side panels | `views/world.js`, `world-panels.js` | Tabs Feed, Character (labelled Person when the Society tab shows, so six tabs fit), Place, Society (city scale and up, or wherever factions act: resources as meters, stances, holdings, crowds, ongoing states), Time (`.world-cp-save`, checkpoints newest first, `.world-cp-rewind` in Play god), You (the player's turn in Live in it: what they see, `.world-player-opt` moves, free text `.world-player-input` with "Do it", Suggest; outside Live a button to start). Switching into Live opens You. |

Runner additions: `runner.act(label, fn)` pauses the loop and runs `fn(signal)` under the lock as an
`app.task` with Stop, then saves and redraws (player turns, god tools, time skips). In Live in it
Play keeps ticking and the player simply waits; a turn is one tick around the player.

Self-test steps (`selftest/world.js`) cover the role switch (Watch hides the god tools, a Live turn
ticks once, Play god brings them back), save and rewind on the timeline, the scale picker on the
country starter, and zooming into a place and back out by the breadcrumb.

Leader (0.4.0, `world-lead.js`): the role switch adds the leader, named for the scale (CEO, Mayor,
Ruler, Sovereign, Head of the house), and a side tab labelled with the title. It holds the approval
meter with its trend arrow, who backs you and who is against you, at the company scale the
dashboard (`.world-lead-tile[data-metric]`: cash, revenue, burn, morale, reputation, product,
valuation, each with a trend arrow, green when the move is good), runway and any standing offer,
the goal and last order, the directive grid (`.world-lead-dir[data-directive]`, name and hint; a
small form `.world-lead-dialog` when an order needs a target, an option or words) and a free-order
box (`.world-lead-input`, `.world-lead-send`). Taking charge opens the tab; outside the role it
offers a button to take charge. Skip ahead stays available to the leader. Self-test steps
(`selftest/lead.js`) open the company starter in rules mode, switch from Watch to CEO, give a
bonus, a budget order and free words, and check the dashboard and the approval move.

## 11. Play view (`app/js/ui/views/play.js`)

Chat, group chat and adventure (SPEC 7.6, 6.20; the user guide is `docs/CHAT.md`). The view only
wires parts together; every model call goes through `core/play.js` inside `app.task`.

| Part | Module | What it does |
| --- | --- | --- |
| Chats panel | `play-chats.js` | Search every chat (`.play-chat-search`), chats grouped by member (`chatsByMember`, `.play-chat-group`), branches indented under their parent (`.play-session.is-branch`), per chat: rename, pin, duplicate, back to a checkpoint, save as SillyTavern JSONL / text / Markdown, delete. Head: Personas (`.play-personas-btn`), import a `.jsonl` (`.play-import-btn`), New (`.play-new-btn`). Below 1000 px it is a drawer. |
| Scene bar | `views/play.js`, `play-members.js` | Title, place, who is present: in an adventure the cast chips (`.play-cast-chip`), in a chat the member bar (`.play-member`: tap = speaks now, drag = order, right-click = mute, order, leave; `.play-order-chip` names the turn order) and the outfit menu; who you are; Messages / Stage (`.play-layout-btn`), Notes (`.play-note-btn`), Chat settings (`.play-settings-btn`), soundscape, continuity, More. |
| Conversation | `play-messages.js` | Keyed message list. Per message: swipe (the right arrow on a reply's last version writes another), `.play-regen` on the last reply, edit as a new version, copy, read aloud, illustrate, and More (`.play-msg-more`): another version, keep writing, branch, checkpoint, hide / show, why this reply, delete one, delete from here. Marks: hidden (`.is-hidden`), checkpoints, stale (`.play-msg-stale` with Fine / Clear all). System lines (`.play-msg--system`). The writing bubble shows the speaker's face, speaking, and "X is writing". |
| Stage | `play-stage.js` | `.play-theatre`: the scene picture, the members as sprites (`.play-theatre-actor`, the speaker lit), one line in `.play-theatre-box` (tap, Space, Enter or Right = next; Left or `.play-theatre-back` = previous; `.play-theatre-count`). New replies stream into the box. |
| Faces | `play-portrait.js` | `speakerPortrait` makes every face in Play; `setSpeakingFor(id, on)` while a reply streams or is read aloud. |
| Lines above the composer | `views/play.js` | Temporary chat with Keep it (`.play-keep`), the scene moved with undo (`.play-moved-undo`), members who could not answer with Try again (`.play-failed-retry`), auto-play countdown with Let me speak (`.play-auto-stop`). |
| Composer | `views/play.js`, `play-composer.js` | Suggestions (`.play-chip`), quick replies (`.play-qr-btn`, editor behind `.play-qr-edit`), Do / Say / Story, the input with slash autocomplete (`.play-slash`), Write for me (`.play-impersonate`), Suggest, Continue, Send / Stop. |
| Dialogs | `play-dialogs.js`, `play-members.js`, `play-notes.js` | New session (mode, who, turn order for a group, place, persona, opening, temporary), Who you are, Chat settings drawer (`.play-set-drawer`), Notes (`.play-note-modal`), Personas (`.play-personas-modal`), continuity, manuscript. |

URL: `?session=<id>` opens a session, `?chatWith=<charId>` starts a chat with that character (the
Codex sheet's "New chat with ..." and Home's story menu link here).

Self-test steps (`selftest/play.js`) cover a new adventure, a Say turn, regenerate and swipe (an
edit is a version), suggestions, an edit that persists, the continuity ledger, `?session=`, a group
of three in turn, a new version of a middle message with the stale mark, hide, branch, Write for
me, the Stage layout and a slash command (and an unknown one that sends nothing).
