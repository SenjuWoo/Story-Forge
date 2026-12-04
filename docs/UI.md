# Story Forge UI reference: tokens and component kit

This is the reference for anyone building a view. Contract: `docs/SPEC.md` 7.1-7.3. Living style guide
and QA harness: `app/kit-demo.html` (serve `app/`, open `/kit-demo.html`).

```
app/css/tokens.css        design tokens, four themes
app/css/base.css          reset, typography, .read, focus, scrollbars, utilities, reduced motion
app/css/components.css    every kit component (class prefix sf-)
app/js/ui/kit.js          import everything from here (barrel)
  kit-core.js             h, frag, clear, mount, signal, effect, computed, untrack, onCleanup, dispose
  kit-controls.js         Button, IconButton, Field, TextInput, TextArea, Select, Toggle, Slider, Chips, Segmented, Tabs
  kit-display.js          Spinner, Kbd, Badge, Meter, Card, EmptyState
  kit-overlays.js         Modal, Drawer, Menu, confirmDialog, promptDialog, toast
  kit-stream.js           prose, StreamText
  kit-io.js               copyText, downloadBlob, pickFile, readFileAs*, shortcut
  kit-color.js            parseColor, contrastRatio, accentInk, setAccent
app/js/ui/icons.js        icon(name, { size }) and ICON_NAMES
```

Page setup (order matters):

```html
<html lang="en" data-theme="oled">
<link rel="stylesheet" href="css/tokens.css">
<link rel="stylesheet" href="css/base.css">
<link rel="stylesheet" href="css/components.css">
```

Set `data-theme` before first paint (a tiny inline script in `<head>`, as the demo does). Otherwise
the page flashes, and animates, from `oled` to the chosen theme.

## 1. Rules every view follows

1. **Text is a text node.** Model output and user content go in as strings passed to `h()`, `prose()` or
   `StreamText`. Never use `innerHTML`, `insertAdjacentHTML` or `outerHTML` with dynamic data. `h()` throws
   if you pass `innerHTML`.
2. **A view is `mount(el, app, params) -> unmount()`** (SPEC 7.4). Build with `h()`, put it in with
   `mount(el, tree)`, and return a function that calls `clear(el)` plus any disposers you own
   (shortcuts, timers). `clear()` releases every signal binding inside the subtree.
3. **State is signals.** Read `app.project.get()`, `app.route.get()` and so on inside `effect()`, a
   reactive child (`() => ...`) or a reactive prop. Never poll.
4. **Only tokens.** Use `var(--surface-2)`, `var(--s-3)` and the like, never hex colours or magic
   pixel values in view CSS. The accent belongs to the primary action, focus, carets and thin progress
   lines, never large areas.
5. **Real controls.** Use `<button>` for actions, kit controls for inputs, and give icon-only buttons
   a `title`: it becomes the `aria-label` and the tooltip.
6. **Motion stays quiet.** Use `--t-fast`/`--t-med` with `--ease` and add `.sf-arrive` for content that
   arrives. `prefers-reduced-motion` and `<html data-reduce-motion="true">` already turn off every CSS
   animation and transition. In JS, check `prefersReducedMotion()` before running your own animation.

## 2. Tokens (`css/tokens.css`)

Every name in SPEC 7.2 is frozen. Themes set them on `:root[data-theme="oled|dusk|ember|paper"]`.
`oled` is the default and is also plain `:root`. The scale tokens (fonts, radii, spacing, motion,
layout, z-index) are shared by all themes.

| Token | oled | Use |
|---|---|---|
| `--bg` | `#000000` | page background (true black on OLED) |
| `--surface-1` | `#08080a` | fields, cards, panels |
| `--surface-2` | `#0f0f12` | hover, raised controls, menus |
| `--surface-3` | `#17171c` | pressed/selected, tracks, tooltips |
| `--line` / `--line-strong` | white 7% / 14% | hairlines (borders), stronger for controls |
| `--text` / `--text-dim` | `#e9e6e1` / `#a09d98` | body text / secondary text (both AA 4.5:1) |
| `--text-faint` | `#6b6966` | non-essential text only: placeholders, captions (3:1 or better, not 4.5:1) |
| `--accent` | `#ff7a3d` (paper `#c2501a`) | primary action fill, focus, caret, progress |
| `--accent-ink` | derived | text/icons on an accent fill (black or white, whichever reads) |
| `--accent-soft` | derived | accent at 14% alpha: selected backgrounds, focus halo |
| `--danger` `--warn` `--ok` | per theme | status tones (danger is 4.5:1 on bg and surface-2) |
| `--font-read` / `--font-ui` / `--font-mono` | SPEC stacks | story text / interface / code |
| `--read-size` `--read-leading` `--read-measure` | 18px / 1.7 / 68ch | reading typography (user setting writes these) |
| `--r-1..3`, `--r-pill` | 4 / 8 / 14 / 999px | radii |
| `--s-1..8` | 4 8 12 16 24 32 48 72px | spacing |
| `--shadow-pop` `--blur-glass` | | popovers; glass blur radius |
| `--t-fast` `--t-med` `--ease` | 140ms / 220ms / `cubic-bezier(.2,.7,.2,1)` | motion |
| `--rail-w` `--topbar-h` | 56px / 44px | shell layout |
| `--z-rail` `--z-drawer` `--z-modal` `--z-toast` | 20 / 40 / 60 / 80 | layers (menus sit at `--z-modal` + 10) |

Extensions (not in SPEC, safe to use):

| Token | Use |
|---|---|
| `--accent-ring` | accent with its lightness floored on dark themes and capped on paper. Use it for focus rings and thin accent lines so a dark genre accent (horror `#7a0c0c`) still shows on black |
| `--accent-text` | accent tuned for text on `--bg` (4.5:1 for the defaults) |
| `--scrim` | modal backdrop |
| `--glass` | translucent panel fill (modal, drawer, menu, toast) |
| `--inset` | tactile inset shadow for wells (inputs, chips, switches) |
| `--hi` | 1px top highlight for raised surfaces |

**Runtime accent.** Call `setAccent('#3fb8ff')` from `kit.js`, or set `style="--accent:#3fb8ff"` on
`<html>`. `--accent-soft`, `--accent-ink`, `--accent-ring` and `--accent-text` are re-derived in CSS
(`color-mix()` plus relative colour syntax), so nothing else needs updating. Older browsers fall back to
static per-theme values, and in those browsers `setAccent()` writes `--accent-ink` and
`--accent-soft` itself. The derivation happens on `:root`. If you set `--accent` on a subtree (a genre
card, say), use it only for fills or lines there, or set `--accent-ink` alongside it with
`accentInk(color)`.

Contrast is covered by tests (`tests/kit.test.js`) in all four themes. These pairs meet WCAG AA:
text, text-dim, danger, accent-text on `--bg`; text on every surface; accent-ink on the default
accent and on every `GENRES[].accent`. Warn, ok, accent and text-faint meet 3:1.

## 3. CSS conventions

- Component classes are `sf-<component>` and `sf-<component>-<part>`, with modifiers as
  `sf-<component>--<variant>` (`sf-btn--primary`, `sf-btn--sm`).
- States are `is-*` classes (`is-busy`, `is-closing`, `is-invalid`, `is-disabled`) or ARIA attributes
  (`[aria-pressed="true"]`, `[aria-selected]`, `[aria-checked]`). Style the ARIA state, never a
  parallel class.
- View CSS lives in `app/css/<view>.css` with a view prefix (`write-`, `play-`, `vn-`). Never restyle
  `sf-*` internals from a view. Use the component's options, or a wrapper class with custom
  properties (`--card-ratio`, `--drawer-size`, `--card-accent`, `--chip-accent`).
- Tooltip: any element with `data-tip="text"` (optional `data-tip-pos="top|bottom|left|right"`).
  In the shell, `ui/tip-place.js` flips a tip that would leave the window or a clipping panel and
  aligns it to the element edge near a side (`data-tip-auto="below|above|start|end"`).
  This is CSS only and shows after a short hover or on keyboard focus. Kit buttons set it from `title`.
- Utilities (base.css): `.row`, `.col`, `.grow`, `.wrap`, `.gap-1`..`.gap-8`, `.dim`, `.faint`,
  `.mono`, `.sr-only`, `.scroll` (overflow auto, contained overscroll, `min-height: 0`).
- Reading text: `.read` sets the serif face, `--read-size`, `--read-leading`, the `--read-measure`
  width, paragraph spacing, a small-caps first line, `text-wrap: pretty` and hanging punctuation. Add
  `.indent` for book layout (indented paragraphs, no gaps) or `.no-lead` to drop the small-caps first
  line. `.read-sm`, `.read-lg` and `.read-xl` adjust the size.

## 4. Reactive core

```js
signal(initial) -> { get(), set(v), update(fn), subscribe(fn) -> unsubscribe, peek() }
effect(fn) -> dispose
computed(fn) -> { get(), peek(), subscribe(fn), dispose() }     // extension
untrack(fn) -> value                                            // extension
```

- `get()` inside an effect, reactive child or reactive prop registers a dependency. `peek()` reads
  without tracking.
- `set(v)` does nothing when `Object.is(v, current)`. Otherwise every dependant effect re-runs
  synchronously (there is no batching).
- `subscribe(fn)` calls `fn(value, previous)` on each change. It does **not** fire immediately.
- `effect(fn)` runs `fn` now. `fn` may return a cleanup, which runs before the next run and on
  dispose. Effects created inside an effect belong to it and are disposed when it re-runs. Dependencies
  are re-collected on every run, so an effect follows its branches. An effect that keeps setting a
  signal it reads stops after 100 consecutive re-runs and logs an error.

```js
const words = signal(0);
const stop = effect(() => { counter.textContent = `${words.get()} words`; });
```

## 5. DOM builder

### `h(tag, props?, ...children) -> HTMLElement`

- `tag` accepts shorthand: `'div.row.gap-2#main'`. `svg` is created in the SVG namespace. Other SVG
  children need `{ ns: 'http://www.w3.org/2000/svg' }`, or use `icon()`.
- `props` may be omitted (`h('p', 'text')`). Recognised keys:
  - `class`: a string, an array (falsy entries skipped) or an object map `{ active: isOn }`.
  - `style`: an object with camelCase or `--custom` keys, or a string.
  - `dataset`: `{ projectId: 'p1' }` becomes `data-project-id`. Values are set once: for a value
    that changes, pass the attribute itself with a function (`'data-state': () => state.get()`).
  - `on<Event>`: a listener (`onClick`, `onKeydown`, `onPointerDown`).
  - `ref`: `(el) => ...`, called after the element is built.
  - `value`, `checked`, `selected`, `indeterminate`, `muted`, `volume`, `currentTime`,
    `scrollTop`, `selectedIndex`: set as properties.
  - Anything else is an attribute. `true` gives an empty attribute; `false`, `null` and `undefined`
    omit it. `aria-*` booleans are written as `"true"`/`"false"`.
  - Every prop except handlers and `ref` may be a **signal or a function**, which keeps it live:
    `{ disabled: busy, class: () => ({ on: sel.get() === id }) }`.
- `children` can be nodes, strings, numbers, arrays and `null`/`false` (skipped), or a **signal or
  function**. A signal or function becomes a reactive region that re-renders when the signals it
  reads change (it may return text, nodes, arrays or null).

```js
const view = h('section.col.gap-3', null,
  h('h2', null, () => app.project.get()?.title ?? 'Untitled'),
  () => (busy.get() ? Spinner() : null));
```

### `frag(...children) -> DocumentFragment`, `clear(el) -> el`, `mount(el, ...children) -> el`

`clear` disposes every binding in `el`'s subtree and empties it. `mount` is `clear` followed by an
append. Also available: `onCleanup(node, fn)` (runs when the node is cleared or disposed),
`dispose(node)` and `uid(prefix)` (unique DOM id).

## 6. Components

All components accept an extra `class` option. Value controls return their root element with
`getValue()` / `setValue(v)` attached. A `value` (or `checked` / `active`) option may be a
**signal**, which binds in both directions: the control writes user changes into it and follows
external `set()` calls. `onChange` fires only on user changes.

### `icon(name, { size = 18, title, class, stroke = 1.6 }) -> SVGElement`
A 24x24 stroke icon in `currentColor`. It is decorative (`aria-hidden`) unless you pass `title`. An
unknown name gives a dashed placeholder square and never throws. Names are listed in `ICON_NAMES`
(91): every name in the brief plus `arrow-*`, `menu`, `redo`, `folder`, `save`, `bookmark`, `quote`,
`palette`, `type`, `circle`, `dot`.
```js
h('span.row.gap-2', null, icon('flame', { size: 16 }), 'Heat');
```

### `Button({ label, icon, iconRight, variant, size, onClick, disabled, busy, title, kbd, type, tipPos }) -> HTMLButtonElement`
- `variant`: `primary` (accent fill with `--accent-ink` text), `ghost` (hairline, the default),
  `quiet` (text only until hover) or `danger`.
- `size`: `sm` 28px, `md` 32px or `lg` 38px.
- `label`, `disabled` and `busy` may be signals or functions.
- If `onClick` returns a promise, the button stays busy until the promise settles.
- `kbd: 'ctrl+enter'` shows a key hint. `title` gives the tooltip, and becomes the accessible name
  when there is no label.
- Methods: `setBusy(b)`, `setDisabled(b)`, `setLabel(text)`.
```js
Button({ label: 'Continue', icon: 'pen', variant: 'primary', kbd: 'ctrl+enter', onClick: () => app.task('Continue', run) });
```

### `IconButton({ icon, title, onClick, active, variant = 'quiet', size, disabled, tipPos, badge }) -> HTMLButtonElement`
`title` is required: it gives the `aria-label` and the tooltip. `active` (boolean or signal) sets
`aria-pressed`. Inside `.sf-rail`, an active button shows the accent edge bar. `badge` shows a small
count. Method: `setActive(b)`.
```js
IconButton({ icon: 'pen', title: 'Write', tipPos: 'right', active: () => app.route.get().name === 'write' });
```

### `Field({ label, hint, error, inline }, control) -> HTMLElement`
Wires `<label for>` to the control, generating an id when needed. For groups (Chips, Segmented,
Tabs) it uses `aria-labelledby`. The hint and error are linked through `aria-describedby`, and an
error sets `aria-invalid`. `error` may be a signal. `inline: true` puts the label and control on one
row (use it for toggles). Method: `setError(msg | null)`.
```js
Field({ label: 'API key', hint: 'Stays in this browser.', error: keyError }, TextInput({ value: key, type: 'password' }));
```

### `TextInput({ value, placeholder, type, onInput, onChange, onEnter, id, name, disabled, autofocus, maxlength, mono, size, ariaLabel }) -> HTMLInputElement`
`onInput(value, e)` fires per keystroke, `onChange(value, e)` on commit and `onEnter(value, e)` on
Enter (never while an IME is composing).
```js
TextInput({ value: query, placeholder: 'Search the codex', type: 'search', onEnter: run });
```

### `TextArea({ value, placeholder, rows = 3, maxRows = 16, autosize, onInput, onChange, onSubmit, read, mono, ... }) -> HTMLTextAreaElement`
`autosize` grows the box with its content up to `maxRows`. `onSubmit` fires on Ctrl/Cmd+Enter.
`read: true` uses the reading face. Methods: `getValue`, `setValue` and `resize()`.
```js
TextArea({ autosize: true, rows: 2, placeholder: 'Where next?', onSubmit: (v) => continueWith(v) });
```

### `Select({ value, options: [{ value, label, hint, disabled }], onChange, id, disabled, size, ariaLabel }) -> HTMLElement`
A native `<select>` (good keyboard and mobile behaviour) in a styled shell. Option values may be any
type, and plain strings are accepted. `hint` is appended to the option text. `options` may be a
signal. Methods: `getValue`, `setValue` and `setOptions(list)`. The `<select>` itself is `.select`.
```js
Select({ value: modelId, options: models.map((m) => ({ value: m.id, label: m.name, hint: m.free ? 'free' : '' })) });
```

### `Toggle({ checked, label, onChange, disabled, id }) -> HTMLElement`
A `<button role="switch" aria-checked>` with a clickable `<label for>`.
```js
Field({ label: 'Typewriter', inline: true }, Toggle({ checked: typewriter, onChange: save }));
```

### `Slider({ value, min, max, step, onChange, onCommit, format, showValue, ariaLabel }) -> HTMLElement`
A native range input with an accent fill and a live readout. `onChange` fires continuously while
dragging and `onCommit` fires on release. The input itself is `.input`.
```js
Slider({ value: temp, min: 0, max: 2, step: 0.05, format: (v) => v.toFixed(2) });
```

### `Chips({ options, value, multiple, required, onChange, size }) -> HTMLElement`
Toggle chips (`aria-pressed`). By default a single choice, which can be cleared unless `required`.
`multiple: true` takes an array value. An option may carry `accent` (a glowing dot), `icon` and
`hint` (tooltip).
```js
Chips({ multiple: true, value: genreIds, options: GENRES.map((g) => ({ value: g.id, label: g.name, accent: g.accent })) });
```

### `Segmented({ options: [{ value, label, icon, title, disabled }], value, onChange, size, ariaLabel }) -> HTMLElement`
A `radiogroup` with roving tabindex. Arrow keys, Home and End move and select. For icon-only
segments, give each option a `title`.
```js
Segmented({ value: mode, options: [{ value: 'do', label: 'Do' }, { value: 'say', label: 'Say' }, { value: 'story', label: 'Story' }] });
```

### `Tabs({ tabs: [{ id, label, icon, badge, disabled }], active, onChange, prefix, size }) -> HTMLElement`
A `tablist` with roving tabindex, where arrow keys, Home and End activate. Tab ids are
`<prefix>-tab-<id>` and they control `<prefix>-panel-<id>`. Give your panel `role="tabpanel"`, that
id (`el.panelId(id)`) and `aria-labelledby = el.tabId(id)`.
```js
const tabs = Tabs({ tabs: [{ id: 'chapters', label: 'Chapters' }, { id: 'beats', label: 'Beats' }], active: tab });
```

### `Card({ title, subtitle, media, actions, onClick, accent, body, ratio }) -> HTMLElement`
`media` is a node or an image URL (cover, lazy-loaded), with an aspect ratio of `ratio` or
`--card-ratio` (default 16/10). With `onClick`, the title becomes a button stretched over the whole
card. `actions` stay clickable above it. `accent` draws a thin top line.
```js
Card({ title: p.title, subtitle: `${p.chapters.length} chapters`, media: coverUrl, accent: genre.accent, onClick: () => app.openProject(p.id) });
```

### `EmptyState({ icon, title, body, action, secondary }) -> HTMLElement`
`action` and `secondary` are nodes or `{ label, icon, onClick }`. The action renders as primary and
the secondary as quiet. Every empty state gets one primary action (SPEC 7.1).
```js
EmptyState({ icon: 'feather', title: 'No stories yet', body: 'Start from an idea.', action: { label: 'New story', icon: 'plus', onClick: create } });
```

### `Meter({ value, max = 100, label, tone, format, showValue }) -> HTMLElement`
A thin `role="meter"` bar. `tone` is `accent`, `ok`, `warn`, `danger` or `auto` (warn at 75%,
danger at 90%). `value` may be a signal. Method: `setValue(v, max?)`.
```js
Meter({ label: 'Context', value: used, max: budget, tone: 'auto', format: (v, m) => `${v} / ${m}` });
```

### `Spinner({ size = 16, label }) -> HTMLElement` · `Badge({ label, tone, icon, dot, title }) -> HTMLElement` · `Kbd(keys) -> HTMLElement`
- `Spinner` has `role="status"`.
- `Badge` tones are `neutral`, `accent`, `ok`, `warn` and `danger`.
- `Kbd` takes `'ctrl+k'`, `'ctrl+z, ctrl+y'` (alternatives) or `['ctrl', 'k']`. Ctrl displays as ⌘ on
  Apple platforms.
```js
h('span.row.gap-2', null, Badge({ label: 'free', tone: 'accent' }), Kbd('ctrl+enter'));
```

### `Modal({ title, body, actions, size, onClose, dismissable = true, initialFocus, icon }) -> { el, panel, body, close(result) }`
- Opens immediately: a centred glass panel (`role="dialog"`, `aria-modal`, labelled by its title)
  over a blurred black scrim.
- Focus moves inside and is trapped there, then is restored on close.
- Esc and a scrim click close the modal unless `dismissable: false`.
- `body` is a node, an array or a string (blank lines become paragraphs).
- `actions` are nodes or `{ label, variant, icon, onClick(api), autofocus, disabled, kbd }`. An action
  closes the modal unless its `onClick` returns, or resolves to, `false`. While its promise is
  pending, the button shows busy.
- `size` is `sm` 400, `md` 520, `lg` 760, `xl` 1040 or `full`.
- `onClose(result)` runs once.
```js
const m = Modal({ title: 'Context inspector', body: reportView, actions: [{ label: 'Done', variant: 'primary', autofocus: true }] });
```

### `Drawer({ side = 'right' | 'left' | 'bottom', title, body, actions, onClose, dismissable, size }) -> { el, panel, body, close() }`
A side sheet with the same focus, Esc and scrim rules as `Modal`. `size` sets the width, or the
height for a bottom drawer (`--drawer-size`). The body scrolls. Use it for side panels on narrow
screens.
```js
Drawer({ side: 'right', title: 'Continuity ledger', body: ledgerView(app) });
```

### `Menu(anchor, items, { align = 'start' | 'end', minWidth, onClose, label }) -> { el, close() }`
- `anchor` is an element or a `{ x, y }` point (for context menus).
- Items are `{ label, icon, onClick, danger, divider, checked, disabled, kbd, hint }`. `{ divider: true }`
  alone draws a separator. A boolean `checked` makes the item a `menuitemcheckbox`.
- Keys: arrows, Home and End move; Enter and Space activate; Esc and Tab close; typing jumps by first
  letter.
- An outside press closes the menu, and so does pressing its anchor again (toggle).
- Focus returns to the anchor. Only one menu is open at a time. It flips above when there is no room
  below, and follows window resizes.
- `onClick` runs after the menu has closed, so it can open a modal safely.
```js
IconButton({ icon: 'more', title: 'More', onClick: (e) => Menu(e.currentTarget, [{ label: 'Delete', icon: 'trash', danger: true, onClick: del }]) });
```

### `confirmDialog({ title, body, confirmLabel, cancelLabel, danger }) -> Promise<boolean>`
Resolves `true` on confirm and `false` on cancel, Esc or a scrim click. The confirm button has
focus.
```js
if (await confirmDialog({ title: 'Delete this story?', confirmLabel: 'Delete', danger: true })) remove();
```

### `promptDialog({ title, label, value, multiline, placeholder, confirmLabel, hint }) -> Promise<string | null>`
Enter submits a single-line prompt, Ctrl+Enter submits a multiline one. Resolves `null` on cancel.
```js
const name = await promptDialog({ title: 'Rename story', label: 'Title', value: p.title });
```

### `toast(message, { tone = 'info' | 'ok' | 'warn' | 'danger', action: { label, onClick }, ms = 4500, icon }) -> { el, close() }`
Toasts stack at the bottom centre, at most 4 at a time. Danger toasts go to an assertive live
region, the rest to a polite one. `ms: 0` keeps a toast until it is closed. Hovering or focusing a
toast pauses its timer. `message` may be a node.
```js
toast('Rate limited by the provider', { tone: 'warn', action: { label: 'Switch model', onClick: openPicker } });
```

### `StreamText({ typewriter = true, cps = 60, catchUp = 0.35, className = 'read', follow = true }) -> { el, push(chunk), set(text), done(), text, streaming, whenIdle() }`
- `push(chunk)` appends streamed text. With `typewriter`, it is revealed at a reading pace (`cps`
  characters per second) that speeds up as the backlog grows, so it stays within about `catchUp`
  seconds of the stream.
- Without `typewriter`, or under reduced motion, text appears immediately.
- A blinking accent caret shows from the first push until `done()`.
- `set(text)` replaces the content instantly. `done()` flushes synchronously and removes the caret.
- `text` is the full text pushed so far.
- `whenIdle()` resolves when the reveal has caught up (VN "click to continue").
- Paragraph rules match `prose()`. Finished paragraphs are kept, and only the tail paragraph updates:
  plain text is appended to its last text node, and an open `*italic` styles optimistically until it
  closes.
- The nearest scrollable ancestor follows the text while the user is within 48px of the bottom. If
  the user scrolls up, it stops following; scrolling back down resumes it.
```js
const st = StreamText();
mount(page, st.el);
for await (const chunk of stream) st.push(chunk);
st.done();
```

### `prose(text) -> DocumentFragment`
Turns story text into paragraphs:
- Blank lines start a new `<p>`, and single newlines become `<br>`.
- `*italic*` becomes `<em>` and `**bold**` becomes `<strong>`; they can nest.
- A line of `***`, `* * *`, `---`, `~~~` or `⁂` becomes `hr.sf-break`, a centred dot scene break.
- Quotes, stray asterisks and HTML stay literal text.
```js
mount(reader, h('article.read', null, prose(chapter.text)));
```

### Browser I/O (`kit-io.js`)
| Function | Behaviour |
|---|---|
| `copyText(text) -> Promise<boolean>` | Clipboard API, falling back to a hidden textarea plus `execCommand('copy')`. Never throws. |
| `downloadBlob(name, blob) -> Promise<void>` | Accepts a `Blob`, a string (text/plain), bytes, or any value (saved as pretty JSON). |
| `pickFile({ accept, multiple }) -> Promise<File[]>` | Resolves `[]` on cancel (input `cancel` event, with a focus fallback). |
| `readFileAsDataUrl(file)`, `readFileAsText(file)`, `readFileAsBytes(file) -> Uint8Array` | Use the native `Blob` methods, falling back to `FileReader`. |

```js
const [file] = await pickFile({ accept: '.json,.png' });
if (file) importCard(await readFileAsBytes(file));
```

### `shortcut(combo, handler, { scope }) -> dispose`
- Combos look like `ctrl+enter`, `esc`, `ctrl+k`, `ctrl+.`, `shift+?` or `alt+arrowup`; pass an
  array for alternatives.
- `ctrl` (alias `mod`) also matches Cmd on macOS. Letters also match by physical key, so non-Latin
  layouts work.
- Events from inputs, textareas, selects and contenteditable are ignored unless the combo has
  Ctrl/Alt/Meta or is `esc`.
- With `scope` (an element), the shortcut fires for events inside that element, or for events on the
  page body while no modal or drawer is open. Pass the view root, and the view's shortcuts switch off
  when it unmounts or a dialog takes focus.
- When several shortcuts match, the most specific and newest runs. A handler that returns `false`
  passes the event on.
- Modals and menus handle their own Esc and stop it from propagating, so a view's `esc` handler
  (stop generation) does not fire while a dialog is open.
```js
const off = shortcut('ctrl+enter', () => continueStory(), { scope: viewRoot });
```

### Colour helpers (`kit-color.js`)
| Function | Returns |
|---|---|
| `parseColor(css)` | `{ r, g, b, a }` for hex or rgb()/rgba(), `null` for anything else |
| `contrastRatio(fg, bg)` | WCAG ratio; a translucent foreground is composited first |
| `luminance(c)` | relative luminance |
| `accentInk(accent)` | `'#000000'` or `'#ffffff'` (the same rule tokens.css applies) |
| `setAccent(color \| null, root = <html>)` | sets or clears the runtime accent |

## 7. Recipes

**A view module**

```js
import { h, mount as mountNodes, clear, effect, shortcut, Button, StreamText } from '../ui/kit.js';

// views export `mount` (SPEC 7.4), so import the kit's mount under another name
export function mount(el, app) {
  const root = h('section.write.col');
  const st = StreamText();
  const stop = effect(() => {
    const p = app.project.get();
    st.set(p ? p.manuscript.text : '');
  });
  const off = shortcut('ctrl+enter', () => app.task('Continue', (signal) => run(signal, st)), { scope: root });
  mountNodes(el, root);
  root.append(st.el, Button({ label: 'Continue', variant: 'primary', icon: 'pen', kbd: 'ctrl+enter' }));
  return () => { off(); stop(); clear(el); };
}
```

**An error with a next route** (SPEC 7.1, "nothing dead-ends"):
`toast(err.title, { tone: 'danger', ms: 0, action: { label: 'Open settings', onClick: () => app.navigate('#/settings') } })`.

## 8. QA harness

Serve `app/` (`python -m http.server 8931 --bind 127.0.0.1`) and open `/kit-demo.html`. Query
parameters:

| Parameter | Effect |
|---|---|
| `?autotest=1` | Builds every component and opens and closes a modal (Tab trap, Esc, focus restore), a non-dismissable modal, every drawer side, a menu (arrows, End, wrap, type-ahead, Esc) and toasts. Resolves confirm and prompt dialogs, streams a story to completion, checks that `prose` keeps HTML literal and that shortcut dispatch works, switches all four themes (oled must be `#000`) and checks that `--accent-ink` flips on dark and light accents. Writes `{ ok, components, errors, names, checks }` to `<pre id="autotest-result">`. |
| `?theme=oled\|dusk\|ember\|paper` | Selects the theme. |
| `?accent=%23rrggbb` | Sets the accent. |
| `?motion=off` | Sets reduce motion. |
| `?open=modal\|drawer\|bottom\|menu\|confirm\|toast` | Opens that overlay on load, for screenshots. |
| `&probe=1` | Writes the open overlay's computed state into the result element. |

Headless run:

```
msedge --headless=new --disable-gpu --virtual-time-budget=8000 --dump-dom "http://127.0.0.1:8931/kit-demo.html?autotest=1"
```

Under `--virtual-time-budget`, CSS animations stay frozen at their first frame. Take screenshots of
overlays with `&motion=off` so they show their final state.
