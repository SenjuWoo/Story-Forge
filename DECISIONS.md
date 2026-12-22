# Decisions

Why Story Forge is the way it is. Newest first. A decision stays until a later entry replaces it;
where a rule is enforced, the code or test is named.

## 0.7.0

- **Automatic context goes to 128k, not to the model's maximum.** 32k cut a story at 24,000 words
  for models that read ten times that. 128k holds a whole novel; past it every turn on a paid
  model costs real money and minutes, so more is a choice (Settings, a preset, a mode's size).
- **Reply ceilings stay in the tasks.** They stop weak models from rambling. A reply that hits one
  is asked for again with room, and a model that reasons starts with room, so a strong model is not
  cut by a number sized for a small one.

## 0.6.0

- **Records hold current truth only.** `STATE.md` keeps the version, the last known-good release,
  the next action and open limits; `PLAN.md` keeps rows that are pending or active. Finished rows
  and per-release history leave at their release: `CHANGELOG.md` and `git log -- PLAN.md STATE.md`
  are the archive.
- **Listings stay small by default.** `capabilities --json` answers the summary (command flags,
  ids, kinds, ports) under 8 KB; `--full` gives every field. A test holds the ceiling for
  `capabilities`, `doctor` and `route` (`tests/server/test_cli.py`).
- **The launcher answers help.** `StoryForge.cmd` stays one file for both roles; `-h`, `--help`,
  `/?`, `--version` and `--json` as the first argument go to the CLI, never to `serve` and never
  to the pause that keeps a failed double-click window open.
- **The server suite runs one process per test file inside `verify`.** The files already isolate
  ports (port 0) and temp folders, so the critical path is the slowest file, not the sum. CI keeps
  the single `unittest discover` run as the parity check. The browser smoke runs after them on its
  own: alongside nine processes on a loaded PC its 8 s interface waits timed out (2 of 3 runs),
  while alone it passed every time.

## 0.5.0 audit findings

- T52: `shell.js` `show()` swapped the view but never closed `kit-overlays.js` layers.
- T53: `server/storyforge.py` SERVER_TABLE row `llamacpp` (port 8080, identify `/props`) matched any
  llama-server, so a vision server on 8080 was offered as a writer, and Backroom on 8081 was never
  probed. Rows now read `/props` modalities and the `/v1/models` alias.
- T54: card and SillyTavern sampler imports copied 8-12 keys and dropped the rest; extended keys are
  now carried and sent only to providers that take them.
- T55: the summary fold and auto pictures in `ui/views/play.js` ended in `.catch(() => {})`.
- T56: the command list had `hide` and no `unhide`.
- T57: doctor and capabilities waited on a full AssetForge provider sweep (20-48 s); capped at
  `SOUND_REPORT_TIMEOUT`.
- T61: a 14B critic is not reliable on a free-form score, so deterministic checks run first and the
  model answers narrow yes/no questions with a quoted span. A critic rewrite never replaces the
  writer's prose: its notes go back to the writer as a new swipe. Backroom text and vision swap on
  one 16 GB card, so the critic runs through the GPU queue, times out quietly and never fails a reply.
- T62: the chat/story split is navigation and shell only; `project.play.sessions` stays put.
- SillyTavern features kept out on purpose: instruct and text-completion templates (Story Forge
  builds the chat format), model tool calling, STscript as a language (the everyday commands are
  covered), CFG / negative prompt (no chat-completion server takes it).

## 0.4.12

- **The bubble displays in the preset's format too.** The play view wrapped every player Say
  line in curly quotes for display regardless of stack. `sayBubbleText(text, profile)`
  (core/prompt-render.js) now drives the bubble from the same `formatProfileOf` result as the
  prompt rendering: WooJuice locks display bare plain speech, GM/generic keep quotes; outer
  quotes the player typed are stripped either way, matching the prompt.

## 0.4.11

- **History must be built with the real preset registry.** 0.4.10's formatting sync resolved the
  chat stack for the new input via `ctx.presets`, but most history builders called
  `sessionHistory(project, session)` with no registry: a built-ins-only registry cannot resolve
  a user-imported stack id, so the profile fell back to generic and prior Say lines rendered
  quoted — exactly when the owner's own WooJuice stack was selected. All core call sites now
  pass `ctx.presets` (play, group, regenerate, rewrite, RPG turns/rounds, recall query, prompt
  tail), and `sessionHistory` falls back to the built-in chat stack when a custom id is unknown
  to a default registry. Regression test: a custom-id WooJuice clone as `chatStackId` keeps both
  history and new Say input bare through a full `playTurn`.

## 0.4.10

- **Formatting syncs to the chosen chat preset.** `formatProfileOf(stack)` (core/prompt-render.js)
  derives the family from the stack's own lock text: WooJuice (a FORMAT LOCK block mandating bare
  plain speech) renders player Do/Say input as asterisked narration / bare speech and hands
  Fix-format that lock text; GM locks (quoted speech, plain narration, state line) render like
  generic quoted RP; generic stacks are unchanged. Threaded through session history, play/group/
  regenerate inputs, RPG narration lines, summary transcripts and recall chunks; the impersonate
  task now defers to the chat's format lock instead of hardcoding internet-RP style.

## 0.4.9

- **Stop means stop, everywhere (audit).** Cancel paths audited across Play, Write, Forge, Codex,
  Manga, the living world and Visual Novel: single chat, RPG turns/rounds, writing, manga pages
  and codex entries already committed nothing on abort; Forge stops keep an explicit
  Keep/Discard draft by design. The one leak was group chat: a stop after a member had answered
  kept the player message and partial replies and scheduled a summary over them, so resending
  duplicated the canceled turn in memory. `playTurn` now rolls the whole turn back (messages,
  lore timers/vars snapshot) and rethrows, matching every other surface.
- **Visual novel character-first start.** `sceneWithCharacter` (core/vn.js) opens a scene with
  the chosen character already on stage; the scene manager gains "With a character" and the VN
  empty state offers "Scene with …" when no chapter exists, consistent with Play's "New chat
  with…". Proven by `tests/play-chat.test.js` and `tests/vn.test.js`.

## 0.4.8

- **Empty replies and the visual novel stall share one cause and one fix.** Reasoning models
  (the owner's Nemotron writer) can spend a small reply cap entirely on hidden thinking; doubling
  a ~600 cap still starves them. `callWithEmptyRetry` now floors the retry at 8192 tokens
  (context-capped), the JSON correction path bumps the same way, and the built-in WooJuice chat,
  speech and RPG samplers carry real caps (8192 / 6000 / 8192, the SPEECH file's own number).
  The VN view's advance at the last written line now generates the next segment instead of only
  focusing the continue box.
- **Settings organisation.** Three surfaces, one model: Settings holds per-mode defaults for new
  stories (`settings.defaults`, stack/sampler/style/context per lane, inherited by new projects
  via `defaultsFor`), the Bible holds the same lanes per story, and Presets edits the presets
  themselves ("Use for new stories" sets the writing default; "Use in this story" the story's
  writing lane; an ST import report offers chat/writing assignment in one click). Per-mode
  context sizes (`contextWrite/Chat/Play/Rpg/Sim/Vn`) sit above the preset sampler's
  max_context, which sits above the model under the global budget.
- **Visual novel as a full lane.** Built-in `visual-novel` stack whose text blocks, Style slot
  (in the VN lane's style) and custom directive ride along on `vn.*` utility calls
  (`buildUtility`), plus `vnStackId`/`vnStyleId`/`vnSamplerId`/`contextVn` pickers. Proven by
  `tests/mode-presets.test.js`.

## 0.4.7

- **Settings parity (audited against WooJuice V12.1 and SillyTavern's own preset fields).**
  Carried: temperature, top_p, top_k, min_p, repetition/frequency/presence penalties, seed
  (-1 = random, not sent), reasoning effort, verbosity, logit bias (imported pass-through;
  token ids are per-model, so no editor), max_tokens and max_context. Honoured where they were
  previously decorative: a preset's max_tokens now sets the reply cap (caller > task ceiling >
  preset > passage length; WooJuice 40000 gives reasoning models room to think instead of
  answering empty), and a preset's max_context caps the call's context (the Settings context
  budget still caps everything; an explicit preset size may exceed the automatic cap).
  Already equivalent: squash_system_messages (one system message by construction), streaming
  (provider capability), impersonate/continue/group nudges (tasks), world/scenario/personality
  formats (slot wrappers). Deliberately not carried: tool/function calling (Story Forge tools are
  tasks, not model tools), `n` > 1 (replies are single-choice), and per-source model/url fields
  (provider templates own those). Empty completions retry once at double the cap
  (`callWithEmptyRetry` in `core/context.js`). Proven by `tests/mode-presets.test.js`.

## 0.4.6

- **Task lanes beside session lanes.** `presetLane(taskId, session)` in `core/prompt.js`: chat
  sessions are chat/call, other sessions play, but `rpg.*`, `sim.*` and `vn.*` tasks carry their
  own lanes, so RPG mode, the living world and visual novels resolve their own stack, sampler and
  style instead of riding the adventure or writing presets. Built-in stacks `rpg` and `worldsim`
  adapt the WooJuice V12.1 discipline (sheets and dice are truth and outcomes stick for RPG;
  events kept exact and dramatised for the living world) with the usual rating slot. The VN lane
  is a sampler lane (scripts are JSON tasks; the wording is the editable task prompt), and an
  explicitly set lane sampler overrides a JSON task's built-in temperatures while its ceilings
  stand (`core/context.js`). Unset lanes keep previous behaviour exactly. Proven by
  `tests/mode-presets.test.js`.

## 0.4.4

- **Per-mode preset lanes.** Writing, chat/group chat, adventures and voice calls each carry their
  own stack, sampler and style (`settings.chat*`, `settings.play*`, `settings.callSamplerId`;
  `resolveStack`/`resolveSamplerId`/`resolveStyleId` in `core/prompt.js`). The lanes existed for
  stacks since 0.4.0 but `chatStackId`/`playStackId` had no picker (dead settings), and the sampler
  and style were single project-wide picks, so splitting chat from story meant editing presets per
  story with no way to keep both. Null means the lane built-in (stacks) or "same as writing"
  (samplers, styles), which keeps every pre-0.4.4 project byte-identical in behaviour. Pickers are
  in the Bible; Presets "Use in this story" keeps setting the writing lane only. The curated
  WooJuice V12.1 / SPEECH sampler values (temperature 1, top-p 0.95, reasoning effort low /
  medium) are built-ins `woojuice-chat` / `woojuice-speech`; `reasoning_effort` rides as
  `reasoning.effort` on OpenRouter and flat elsewhere (`buildChatBody`). The chat stack's style
  slot ships disabled: WooJuice chat has no prose-style block, and the writing style must never
  leak into a chat by default. Proven by `tests/mode-presets.test.js`.

## Engineering standard (after 0.1.0)

**One version owner.** `app/js/version.js` owns the version. `VERSION`, `package.json` and the
top `CHANGELOG.md` heading are mirrors; the server reports `VERSION`. `tools/bump.py` moves all of
them at once and `tests/server/test_version.py` fails when any of them disagree.

**The CLI is the agent interface.** `doctor`, `capabilities`, `route`, `verify` and `version` all
take `--json`: one JSON object on stdout, stderr empty unless the command failed, exit codes listed
in `docs/SERVER.md`. No MCP server is needed to use Story Forge.

**`doctor` exits 1 when unhealthy.** The launcher and the CI gate read the exit code; the verdict is
also `health.ok`, and each problem carries its group (`toolchain`, `payload`, `library`, `port`) and
a fix. A missing Node.js or browser is a warning: only the tests need them.

**Capabilities are read from the code.** Views come from `TOP_VIEWS` / `PROJECT_VIEWS` in
`app/js/ui/router.js`, text routes from `PROVIDER_TEMPLATES`, image routes from `IMAGE_PROVIDERS`,
commands from the argparse parser, formats from the exported functions that implement them. The
parsers tolerate a half-edited file (a warning, never a crash), and a test cross-checks them against
the modules imported by Node.

**`route` is a keyword table kept as data** in `server/storyforge.py`. A test checks that every row
points at a real view and an existing doc, so the table cannot drift from the router.

**`verify` never turns a skip into a pass.** A check that cannot run (no Node, no browser, no
`tests/` in a release archive) makes the verdict `incomplete` (exit 3). `--quick` skips the browser
smoke by request; it is what an agent runs while iterating and it is never a release verdict.

**The release archive is built from tracked files, twice.** `tools/build_release.py` takes the
list from `git ls-files`, the payload only (`app/`, `server/`, `StoryForge.cmd`, `README.md`,
`LICENSE`, `VERSION`), stores entries uncompressed (zlib output differs between Python builds),
sorted, with the commit time and the Git file mode, and requires two identical builds. The bytes
are a fresh `git checkout-index` export, not the working tree: a Windows editor can leave CRLF in
working-tree files that Git stores as LF (it happened here), which would make a local build differ
from the CI rebuild. `.gitattributes` decides the line endings and the build refuses a
file that still does not match. `release-verify.yml` rebuilds every published release from its tag
with Python 3.14 and fails unless the published zip and manifest are byte-identical and
`SHA256SUMS` holds.

**Proxied requests are logged only to the host.** Pollinations puts the prompt in the URL path, so
the log keeps `/api/proxy/<scheme>/<host>/...` and nothing after it.

**Cold start counts.** `--version` is answered before the server modules load, and modules that
only some commands need are imported inside those commands. A test keeps the import list short.

## 0.1.0

Moved here from `PLAN.md`.

- **Stack**: plain ES modules, HTML and CSS; no build, no runtime dependencies. Python standard
  library launcher. Reason: nothing to install, runs from a double-click, hosts as static files.
- **Free route**: AI Horde anonymous OpenAI-compatible endpoint is the default writer (probed
  2026-12-04: anonymous chat completion returned prose, CORS `*`, community roleplay models
  listed). OpenRouter is the recommended upgrade (probed: `/models` answers without a key, CORS `*`
  on chat completions, a free router id exists, 12 free models listed). Local OpenAI-compatible
  servers go through the launcher's proxy. An offline demo engine covers no-network use.
- **Not used**: Pollinations text (browser calls are Turnstile-gated; the app does not route
  around a bot check). Pollinations image URLs remain an anonymous image source.
- **Storage**: one primary store per deployment, no sync: disk library under the launcher,
  IndexedDB when hosted statically. Keys only in `localStorage`. Launcher pins port 7707.
- **Prompt control**: stacks of ordered blocks with positions (system, post-history, depth) and
  engine-filled slots; every built-in text is editable and overridable; SillyTavern presets,
  character cards (V1/V2/V3, PNG) and world info import and export.
- **Structured output**: one tolerant path (extract, repair, coerce, one retry) shared by forge,
  codex, visual novel, manga and the simulation.
- **Simulation**: deterministic core (seeded RNG, sim clock), one batched director call per tick,
  at most three model calls per tick, call cap, pause on rate limit, rules-only mode.
- **Default rating**: Unbound. It removes limits and adds nothing the story did not reach.
  Built-in adult presets keep one line: sexual content involves adults only.
- **Publication**: the public repository (MIT) was published on the owner's request after 0.1.0
  was verified; new work stays local until a push or a release is asked for. (The 0.1.0 plan said
  "local Git only"; that was the state before publication.)
- **Presets**: the WooJuice preset family is built in, one directive set per job. Chat and group
  chat run on WooJuice V12.1 (main prompt, Format Lock after the history: *narration*, bare speech,
  (thoughts), VC: and > lines); a chat on a voice call (`/call`) runs on WooJuice V12.1 SPEECH;
  writing runs on the Story preset (form, continuity, senses, act, narrative) inside the Story
  Forge and Novelist authors; adventures run on WooJuice adapted to a narrator with a game table
  (Friends & Fables style). The explicit craft of both presets sits in the Explicit and Unbound
  ratings, so every mode and every JSON task gets it and the rating picker still decides. The chat
  lock is never stacked on the prose author. Character sheets follow the Character Maker priority
  rules, picture reads the Vision preset, manga pages the colour manga director, image prompts get
  the adult tag bank in explicit and unbound stories, and the sampler default is WooJuice's
  (temperature 1, top-p 0.95). Logit bias lists are not carried over: they need the provider's
  token ids, which a browser app cannot compute for every model.
- **Second opinion (0.5.0)**: a separate critic role (the Backroom forge by default), never the
  writer, so a model does not grade its own reply. It runs after a reply, never blocks or fails one,
  and only reports what it can quote word for word from the reply; quick checks without a model
  cover refusals, the format lock and a cut-off. Fix with notes regenerates through the writer as a
  new version; automatic fixing happens at most once per message and only for high-severity
  findings. Explicit content is in scope and is never a finding by itself. Story Forge does not
  start or swap the forge on its own; the user presses Start.
- **Chats apart from the story (0.5.0)**: navigation only. Chats stay in their world
  (`project.play.sessions`); the listing index carries a short summary per chat so the Chats view
  lists every chat without loading every world. Favourites live on the codex entry and follow a
  card's own `fav`, so they survive a round-trip through SillyTavern.
- **Custom CSS (0.5.0)**: one user stylesheet kept after every built-in sheet, with `?nocss=1` as
  the way out of a stylesheet that hides the settings. Cards and imports never carry CSS.
