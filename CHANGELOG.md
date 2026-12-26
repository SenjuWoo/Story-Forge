# Changelog

## 0.7.2

### Fixed
- A sound effect gives up after two minutes when another program fills the graphics card. AssetForge
  0.35.0 waits for free memory, five minutes unless told otherwise, and the reply's sound was held up that long.
- `ASSETFORGE_AUDIO_GPU_WAIT` and `ASSETFORGE_GPU_MEMORY_WAIT` set by you are respected; the launcher replaced the first.
- The reason AssetForge gives keeps its end, where it says what to do. It was cut at 300 characters; a
  long one now loses its middle.

### Changed
- Checked with AssetForge 0.35.0.

## 0.7.1

### Changed
- ComfyUI is called under `/api`. ComfyUI 0.50.0 warns that the same addresses without it will be
  removed; older versions already have both, so nothing changes for them. An address in Settings
  that already ends in `/api` works too.
- Checked with ComfyUI 0.50.0 and AssetForge 0.34.2.

## 0.7.0

### Changed
- "Automatic" context goes up to 128k tokens (about 96,000 words, a whole novel) when the model can
  take it; it stopped at 32k. On a paid model a very long story then costs more per reply: set a
  size in Settings > Models to spend less. Small and local models are used as before.
- Helper calls (suggestions, rewrites, manga pages, visual novel scripts and the forge stages) see
  a story bible of up to a tenth of the context instead of 600 tokens, and more of the latest text,
  so a big cast is no longer cut for a model that can read it.
- The running summary of a long chat grows with the writer's context: 250 words at 8k, up to 1500.
- A model that reasons before it answers gets room for that from the first call, so it no longer
  spends the whole reply on thinking and answers nothing.

### Fixed
- Folding a long chat into its summary read only the last 6,000 tokens of what it folded and marked
  the rest as summarised, so older events were lost. It now reads all of it, in as many calls as
  it takes, and a fold that fails half way changes nothing. A long chapter is summarised from its
  beginning too.
- A character sheet, outline or summary that ran into its length limit was kept with the end
  missing. It is asked for once more with room.
- The server refused or reset connections when many arrived at once (the accept queue held 5, now
  128). The app loads its files over several connections at a time.

## 0.6.0

### Added
- `capabilities --json --full` gives every field of every row; plain `capabilities --json` is now a
  summary under 8 KB (command options, ids, kinds and URLs) with `"full": false` and the command
  for the rest.
- A usage error under `--json` also carries `fix` (how to put it right) and `next` (the exact
  command to run next); stderr stays empty and the exit code stays 2.
- `doctor` warns when `STORYFORGE_LIBRARY`, `ASSETFORGE` or `BACKROOM_FORGE` point at something
  that is no longer there, with the fix. Warnings only: the forge stays ready.
- `CLAUDE.md` points at `AGENTS.md`, the one home of the agent contract.

### Changed
- `verify` runs the server suite as one process per test file and reports it as one row (counts
  summed, the failing files named), beside the engine suite; the browser smoke then runs on its
  own, so its timed interface steps never compete with the other suites for the CPU.
- `AGENTS.md` holds the one release path, ending with the check on this PC.
- The README shows the current Home screen and the Chats page.

### Fixed
- `storyforge --help` (and `-h`, `/?`) lists every command instead of only `serve`'s options, and
  `storyforge --json` or `--version` as the first argument answers through the CLI instead of
  starting the launcher (which could stop on a "press any key" pause).
- The README in the release zip no longer has dead links and broken pictures: its links to the
  guides, `AGENTS.md`, `SECURITY.md` and `DECISIONS.md` and its screenshots are absolute GitHub
  URLs, since `docs/` never ships. A release test fails when the README links, shows or names a
  file that is neither in the zip nor a tracked file on GitHub.

## 0.5.1

### Changed
- Wording: the README and a few guide pages now say the same things in plainer terms (rating and
  preset choices, prompts sent as written). No behaviour change.

## 0.5.0

### Added
- Chats, its own place on the rail: every chat in every world, newest first with its last line,
  and everyone you can chat with, searchable by name, line, world or tag, with a tag filter and
  favourites (a SillyTavern card's own favourite counts and goes back out with the card). One tap
  on a character picks up your newest chat with them, or starts one. Worlds list their chats
  without being opened.
- Custom CSS in Settings > Interface, applied live and after every built-in style, as in
  SillyTavern; open the app with `?nocss=1` to start without it.
- Chat and story apart: the rail shows an open world's views as Chat, Story and World, and Home
  groups its things to do the same way, with a link to every chat.
- SillyTavern regex scripts: find-and-replace rules on what you send, on replies, on reasoning and
  on lore, with SillyTavern's placements, "only what is shown" / "only what the model sees",
  depth limits, trim strings, macros in the find text and run-on-edit. Global ones in Settings >
  Chat, a world's own in its chat settings, a chat preset's and a character card's once you allow
  them. An editor with a live test; import and export in SillyTavern's file format. The folder
  import brings the global scripts from `settings.json`, a preset's and a card's.
- SillyTavern Quick Reply sets come in with the folder import: plain lines and single commands
  join the chat quick replies; multi-step STscript entries and hidden ones are left out and named.
- A reasoning model's thoughts are kept with each version of a reply and shown folded above it
  (Settings > Chat: folded, open or hidden); they travel in SillyTavern chat files.
- Each message shows when it was written (the model on hover), and the input has a token meter:
  an estimate for what you are typing and the size of the prompt the latest reply was written from.
- A second opinion on every reply: quick checks with no model (an assistant refusing or
  lecturing, a softened scene, your turn taken, a broken chat format, a cut-off reply, repetition,
  stock phrases) plus, when a second-opinion model is set, the Backroom forge's advisor reading the
  reply against the character sheet and the recent chat. Each note quotes the reply; a badge shows
  them, "Fix with notes" writes the reply again as a new version, and "Fix automatically" does that
  once on a serious note. Explicit content is never flagged; a reply is never blocked or changed.
- Settings > Models: a Second opinion role (never the writer), and Local forges showing the
  Backroom forge's text and picture-reader servers with a start button for each. Setup now makes
  the Backroom advisor the second opinion and the picture reader the eyes when it finds them,
  instead of offering them as the writer.
- More slash commands: `/unhide`, `/addswipe`, `/delswipe`, `/impersonate`, `/sendas`, `/comment`,
  `/renamechat`, `/tokens`.
- Local forge detection: the Backroom advisor (port 8081) and the Hermes picture reader are found
  and named for what they do; a vision model is no longer offered as the writer.
- SillyTavern samplers that were dropped on import now come along and can be edited: typical P,
  TFS, top A, epsilon and eta cutoff, mirostat, DRY, XTC, dynamic temperature, smoothing,
  repetition penalty range, banned tokens and top-nsigma.

### Fixed
- Local forges: a Backroom or Hermes server still loading its model showed as "not running" and
  offered a second start; it now shows "loading its model" and offers none.
- The picture look check sent the new picture first and the reference second, while its
  instruction reads the first as the reference; the reference now goes first.
- The second opinion's format check took the narration between two short quoted lines for a quote
  and flagged a correct reply; quotes are now read in pairs.
- The second opinion now holds a reply against every physical fact on the sheet (a missing limb,
  a scar, size, species), not only voice and personality.
- A dialog or drawer left open no longer stays on screen after you move to another view.
- The chat summary and automatic pictures no longer fail silently: a failure is logged and a quiet
  notice says so.
- The Backroom forge's preset is found when the forge is reached through a launcher on PATH.
- `doctor` no longer waits on a slow sound-tool check; it answers within its own time limit.

## 0.4.12

### Fixed
- Your own Say bubbles no longer display wrapped in quotes when a WooJuice-format chat preset is
  selected: the message bubble now follows the same preset profile as the prompt, so your lines
  read bare plain dialogue on screen too. GM/generic presets keep quoted display.

## 0.4.11

### Fixed
- With your own imported chat preset selected (e.g. your WooJuice V12.1 stack), player Say lines
  no longer render quoted in chat history: history is now built with your real preset registry
  at every call site (play, group, regenerate, rewrite, RPG, recall), so Do/Say formatting
  follows the selected stack everywhere, as intended in 0.4.10.

## 0.4.10

### Changed
- Formatting follows the preset you chose: with a WooJuice-format chat stack, your Do lines render
  as asterisked narration and your Say lines as plain bare speech (no quotes) everywhere they
  reach the model — history, summaries, recall and tool tasks — and Fix-format plus impersonate
  take their rules from that stack's own lock block. GM/RPG stacks keep their quoted-speech,
  plain-narration rendering, and generic stacks are unchanged.

## 0.4.9

### Fixed
- Stopping a group-chat turn now wipes the whole turn — your message, any replies that already
  landed, and the lore progress they made — exactly like single chats and RPG turns already did.
  Resending after a stop starts from the exact state before the canceled request, with no
  summary taken over it.
- A visual novel can now start with one character from its own tab (Scenes > With a character,
  or the empty state's "Scene with …"), mirroring Play's "New chat with…", instead of only from
  a chapter, a play session, or a blank page.

## 0.4.8

### Changed
- Reasoning models no longer come back empty: an empty or reasoning-only reply retries with a
  real headroom floor (8192 tokens, context-capped) instead of merely doubling a starved cap —
  including visual-novel script generation, which used to die silently at the end choice.
  Advancing a visual novel at its last written line now writes the next segment straight away.
- Visual novels are presets like every other mode: their own stack (built in, editable), sampler,
  style and context size, picked in the Bible ("Presets by mode") and sent with every script call.
- Settings are organised by mode and in sync: Settings now carries per-mode defaults for new
  stories (stack, sampler, style and context size for writing, chat, adventure, RPG, the living
  world, visual novels and voice calls), the Bible carries the same lanes per story, and context
  size is settable per mode in both. Presets' "Use for new stories" now covers stacks and
  samplers too, and importing a SillyTavern preset offers one-click "Use for chat" / "Use for
  writing" for the open story.

## 0.4.7

### Changed
- SillyTavern parity for preset settings: a sampler preset's **Max tokens** and **Context size**
  are honoured on every call now (WooJuice's 40000 / 1048576 included), instead of the reply cap
  silently coming from the passage-length setting. Seed (with SillyTavern's -1 = random) and a
  Verbosity choice join the sampler editor; logit bias and verbosity from imported presets pass
  through to providers that accept them. The Settings context budget slider now reaches 1M.
- Empty replies recover: when a model answers with hidden reasoning only (common with reasoning
  models under a small cap), the call retries once with double the reply cap before failing with
  a clear message.

## 0.4.6

### Changed
- RPG mode, the living world and visual novels have preset lanes of their own now, like writing,
  chat, adventure and voice calls already did: each picks its stack, sampler and style in the
  Bible ("Presets by mode"). New built-ins based on WooJuice V12.1: the RPG game master stack
  (party sheets and dice are the truth, outcomes stick), the Living world stack (simulation
  events dramatised exactly as given), and WooJuice samplers for RPG, visual novels and the
  living world. Unset lanes behave as before.
- Personas, documented where they live: Play > Personas > New persona (name, lines, picture,
  optional Codex entry, lock to a character), and Codex characters can be marked Player
  character. See docs/CHAT.md.

## 0.4.5

### Changed
- Home has a Characters shelf of its own, separate from "Your worlds": every character in your
  worlds sits there in one place (picture, name, first line, the world they live in), with a menu
  to start a chat with them or open their card. Player personas stay out.
- SillyTavern imports no longer turn characters into stories. Characters (with their linked
  lorebooks and your personas) land in one hidden Characters library that feeds the shelf;
  lorebooks, groups, chats and backgrounds go to the one world project, which gets a playable
  copy of each character its groups and chats need. The old "one story per character" choice is
  gone: importing again cannot duplicate your characters into story projects.
- The worlds list can delete in bulk: Select ticks worlds with a check circle, Delete N removes
  them after one confirmation.
- The SillyTavern "Look" path check now also accepts a launcher folder wrapping the install
  (for example SillyTavern-Launcher with SillyTavern inside it), so the folder picker is not the
  only way in.

## 0.4.4

### Changed
- Presets are per mode now, not one set for the whole story: writing, chat and group chat,
  adventures and voice calls each carry their own prompt stack, sampler and prose style, picked
  in the Bible ("Chat, play and voice"). Unset lanes follow the writing picks, so existing
  stories behave exactly as before until you split them. The WooJuice chat samplers are built in
  (temperature 1, top-p 0.95, reasoning effort low for chat and medium for voice calls), a
  sampler can carry a reasoning effort, and SillyTavern preset imports keep theirs.

## 0.4.3

### Changed
- The Simulate sheet's button names the forge step it is on (concept, each person, each place)
  while a new world is built, so a slow model does not look stuck.

## 0.4.2

### Fixed
- Simulate never starts an empty world: when a story has fewer than 2 characters or no place,
  "Bring the world to life" (World view and the Home Simulate sheet) forges the cast and places from
  the premise, or the title, first.
- Living pictures no longer tear at outlines: the depth parallax eases off where depth changes
  sharply, and the depth map is softened more.
- Chat and adventure paint their own scenes by default: a new picture when the place changes, and
  one right away when a scene has none ("Pictures on their own" now starts at "When the scene
  changes"; turn it off per session). With no place set, the Stage and banner show the picture of
  where the cast lives instead of an empty backdrop.

## 0.4.1

### Fixed
- Tooltips no longer run off the top of the window or under a panel edge: next to the top they
  open below their button, and near a side they line up with the button's edge (`ui/tip-place.js`).

## 0.4.0

### Generated sound and animated scenes
- **Scene music**: each Play scene (place, mood, genre) gets a short theme from ACE-Step 1.5 in
  ComfyUI, 30 s by default (15-120), instrumental, made once and kept with the story; themes
  cross-fade. The writer model picks the tags, tempo and key from the scene (`audio.music`); with no
  model a table per mood does. The all-in-one turbo checkpoint is used first; the keys and files
  come from the server.
- **Sound effects**: the sounds a reply writes (`*the door shuts with a hard —SLAM—*`, CAPS like
  CRASH inside narration) are made with AssetForge (`audio-sfx`) or Stable Audio Open in ComfyUI,
  once per sound, and played from the cache after that. "Sound for this" on a reply makes its
  sounds now. A new sound takes much longer than reading it (84 s for the first one with the model loading), so its first time plays late or next time.
- **Living scenes**: Animate scenes is on by default and needs no video model and no GPU job. Like
  a living wallpaper, the scene picture finds its sky, water and lamps (clouds drift, water ripples
  and glints, lamps glow) and reacts to each reply: lightning flashes the sky, a —SLAM— shakes the
  frame, the lights go out, rain or snow starts, dawn warms the grade. Weather, lights and time hold
  per place until the story changes them. Settings: Living, Living + clips, Off.
- **Living + clips**: a fresh scene picture also becomes a short looping clip in place of the still
  where the picture source can make videos.
- **One GPU job at a time**: pictures, videos, music and effects from local servers wait in one
  queue; clips wait behind everything else.
- Settings > Interface > Sound: music and effects off by default, lengths, takes, volumes, the music
  server, Check, Try a theme, Try an effect, and what each costs.
- Launcher: `GET /api/sound`, `POST /api/sound/sfx`, `POST /api/sound/cancel` start AssetForge with
  an argument list (the prompt in a file), record the job by PID and stop only that process and its
  children. `doctor` and `capabilities` show sound as optional. `docs/AUDIO.md`.

### Home: every mode on one screen
- Home opens on "What do you want to do tonight?": Chat, Group chat, Adventure, Write and Simulate.
  Chat and group chat pick characters from any world or starter (mixed picks become one new world),
  or make one from a line, a picture or a card. A world card offers every mode too, and a world
  reopens on the view it was left on.

### Story from a picture
- The picture is read into facts first (each person left to right, place, objects, writing, mood,
  art style, the situation, anchors a reader would recognise) by a model that can actually see.
  With no such model the forge says so and offers to set one up instead of inventing a story.
- The concept is checked against the anchors and asked again once when it lost the picture; the
  pictured people become the cast with their looks, and the pictured place the first place.

### Presets: WooJuice everywhere
- Chats and group chats run on WooJuice V12.1 (main prompt and Format Lock); `/call` turns a chat
  into a voice call on WooJuice SPEECH. Adventures run on WooJuice adapted to a narrator with a game
  table; writing on the Story preset. The NSFW craft of both lives in the Explicit and Unbound
  ratings, so every mode and every generator gets it.
- Character sheets follow the Character Maker rules, picture reads the Vision preset, manga pages
  the colour manga director, and image prompts in explicit and unbound stories get the adult tag
  bank. New default sampler: WooJuice (temperature 1, top-p 0.95).
- WooJuice tools in chats: Fix the format and Rewrite on every reply, `/fix`, `/rewrite`, `/check`
  (continuity against the sheets) and `/ooc`.
- Replies in the chat format show written notes, thoughts and voice lines distinctly, and Read
  aloud speaks bare speech in the character's voice.

### RPG mode in Play
- **Play a story as a game.** Choose free-form story play, where you type anything and the world
  answers, or a game master with real rules: character sheets, d20 checks against a difficulty,
  advantage and disadvantage, critical hits and fumbles, HP, XP and levels, gear, gold, conditions
  and quests. `docs/RPG.md` explains it.
- **The app rolls the dice, never the model.** One small call decides whether an action needs a
  roll. The die is seeded per session, so a retry rolls the same number. The game master narrates
  around the result. A chip under the player's line shows the die face, stat, total, DC and
  outcome.
- **Sheets that keep themselves.** The game master ends each reply with a short state line, which
  the app applies and hides. The changes show as chips ("Mara -3 HP", "+10 XP"). The reader
  tolerates the mistakes small models make, so it works on AI Horde too. At 0 HP a player is
  Down, never dead by rule.
- **Co-op on one screen** for up to six players. Take turns, with a turn banner, Pass and Someone
  else, or play in rounds, where everyone writes and Resolve round answers them all at once.
- **A party panel**: HP bars, stats, conditions, abilities, gear and quests, all editable by hand.
  Players can join or leave mid-adventure, and the rules or co-op mode can change at any time.
- **New adventure**: six built-in scenarios (cyberpunk heist, dark fantasy dungeon, zombie
  survival, space salvage, pirate isles, cosmic horror) or your own story. There are ten
  archetypes, and a player can be their own hero or one of the story's characters. It opens from
  Play, the `play.rpg` command or `#/p/<id>/play?new=rpg`.
- **Regenerate, swipe and continue** keep the sheets right: nothing is counted twice.
- **New tasks** `rpg.open`, `rpg.turn`, `rpg.story` and `rpg.adjudicate`, all editable under
  Presets > Tasks.

### Run it: a company, and the leader
- **Company scale**: a startup or a megacorp as a living world. Departments, a rival and investors
  act as factions (budget grabs, poaching, hype, sabotage, price wars, lawsuits and settlements),
  the staff of each floor is a crowd, and a dashboard tracks cash, revenue, burn, morale,
  reputation, product and valuation. Deadlines, outages, bugs, hires and quits, promotions, office
  romance, exposed affairs, leaks, lawsuits, competitor moves, investor pressure, acquisition
  offers and layoff rumours happen on their own; the product launches when it is ready, as a hit
  or a flop. Fast with rules alone; the model adds colour.
- **Lead it**: a fourth part next to Watch, Live in it and Play god, named for the scale: CEO,
  Mayor, Ruler, Sovereign, Head of the house. Give orders from a grid of directives with hints
  (hire, fire, promote, budgets, crunch, layoffs, bonuses, raise money, sue or buy the rival, sell
  the company, investigate the leak; taxes, building, the watch or the army, festivals, decrees,
  exile, war and peace; chores, rent and house meetings) or in your own words. People react out
  loud, remember what you did and like you more or less for it; your approval rating rises and
  falls, and when it collapses the board, a petition or a plot comes for you.
- **Glasshouse**: a new starter world. A dating-app startup with seven months of cash, a launch due
  in six weeks, a COO who wants your job, an affair in the stairwell, a security hole nobody
  reported and a rival across town. You start as its CEO.

## 0.3.0

Chat and group chat, worlds at every scale, faces that blink and talk, setup in one screen, and
a set of systems that keep a character looking the same. Everything SillyTavern does for
roleplay is here under plain names; `docs/CHAT.md` has the "Coming from SillyTavern" table.

### Chat and group chat
- **A group is a real group**: every member answers as itself in its own message. Who speaks
  next: Natural (whoever was addressed, else by talkativeness), In turn, Random, I choose, or
  Director (a small model call picks). Mute, talkativeness, "let them keep talking", self-reply.
- **Every message, every action**: edit with history, delete one or everything after, swipe and
  regenerate anywhere, continue, Write for me (impersonate), branch, checkpoints, hide from the
  model, copy, read aloud, illustrate, "why this reply".
- **Greetings as swipes**, a note for this chat (author's note) with place, depth and interval,
  a note that follows a character, several personas with locks per character.
- **Quick replies** you edit, and slash commands (`/as`, `/sys`, `/note`, `/branch`, `/go`,
  `/time`, `/roll`, `/imagine`, `/outfit`, `/setvar` and more; `/help` lists them).
- **Chat files**: SillyTavern JSONL in and out (single and group chats, swipes and hidden
  messages kept), readable text and Markdown out. Chats are grouped by who is in them.
- **The chat feels alive**: a Stage layout (background, large sprite, text panel), the speaker's
  expression chosen from the reply, the background follows the place named in the scene,
  pictures on their own every few replies or on a scene change, automatic read aloud, a
  microphone button.

### Lore, cards and memory
- **Lore rules**: secondary words with any / all / none, patterns, chance, how far back to
  look, entries that wake other entries, stays / rests / waits for N messages, groups with one
  winner, where the entry goes (with the cast, with the note, at a depth), and a budget. The
  inspector says why each entry fired or did not.
- **SillyTavern world info and character books round-trip** with every field; a card's own
  system prompt, post-history instruction and depth prompt are now used (switchable).
- **Macros**: the SillyTavern set (names, time, dice, picks, variables, last message and more);
  `docs/MACROS.md` lists them.
- **Recall**: old messages and attached documents (the data bank) come back when they matter,
  by keywords, or by meaning when your text server can embed.

### Worlds at every scale
- **House, town, city, country, world**: each with its own clock (minutes to seasons), places
  inside places (rooms, districts, regions) with travel time, and a map you zoom.
- **Factions and crowds** act at city scale and up: resources, stances, treaties, wars,
  elections, festivals, shortages, plagues. People belong to factions and feel what they do.
- **Three ways to be there**: Watch, Live in it (a body in the world and a turn each tick), or
  Play god (weather, blessings and curses, disasters, wars, festivals, make two people meet,
  love or hate, kill, revive, newcomers, time skip, checkpoints and rewind, fork the world).
- **Several worlds per story**, and two new starters: a shared house and a country.

### Living people and voices
- **Any portrait blinks, breathes and talks**: painted frames blended only where they differ,
  or the face found (or marked by you with three points) and moved, or a soft pulse. In Play,
  the visual novel and the gallery. The mouth follows the voice.
- **"Bring this picture to life"** on any picture: breathe and move, blink and talk, a short
  film where your picture server has a video model, sharper depth where ComfyUI has a depth node.
- **Voices**: one per character (picked automatically, or yours), a narrator voice for the rest
  of a message, any OpenAI-compatible speech server beside the browser voice, speech input.

### The same character in every picture
- **Identity and outfits**: what never changes is kept apart from named outfits; change the
  outfit per chat or scene and only the clothes change.
- **Identity pressure**: identity tags weighted where the model reads weights, their opposites
  in the negative, a per-character negative and LoRA with weight on every local route.
- **Reference sheet**: front, three-quarter, profile, full body and back painted once; later
  pictures start from the closest one.
- **Look check**: each picture is compared with the portrait (colours, and a vision model when
  your writer can see) and painted again when it misses; the best one is kept.
- **Places stay the same place** at dawn, dusk, night, in rain and snow. A face pass where the
  server has one.

### Setup
- **First run is one screen**: the launcher finds your local text, picture and voice servers,
  picks the best with a model, proves it with a test line and a test picture, and you press
  Start. Settings > Models has "Check everything again" with a fix for each problem.
- **Bring my SillyTavern**: point at your SillyTavern folder (or drop files) and characters,
  lorebooks, personas, chats, groups and presets come over, read-only, as one world or one
  story per character. Importing twice adds nothing twice.
- Plainer words across setup and settings, with the technical term in the hint.

### Fixed
- Play: four suggestions were asked for and three shown; all four show now.

## 0.2.0

Pictures that work on your own GPU, characters that keep their face, and starter worlds that open
fully illustrated.

### Pictures
- **ComfyUI route**: a built-in graph for checkpoint models, or your own workflow (Export (API))
  with `%prompt%`, `%seed%`, `%model%` and other placeholders, so any model family works. An Anima
  example workflow is included.
- **SwarmUI and Automatic1111 fixed and extended**: 0.1.0 sent SwarmUI no model and it refused
  every picture. The model list now comes from the server, a model is picked when none is set,
  and steps, CFG, sampler, scheduler and shift can be set per provider. Stop ends the job on the
  server too.
- **Image profiles** (Anima tags, SDXL / Illustrious tags, Flux sentences) set the prompt style,
  quality words, negative prompt and sampling numbers. *Automatic* reads the model's family and
  uses the profile that fits it.
- **The same character in every picture**: expression sprites and busts are painted from the
  character's portrait with the same seed and the same visual tags. With SwarmUI they come back
  cut out of their background, so they stand on the visual novel stage; a portrait with a
  background is shown with soft edges instead of as a rectangle.
- **Gallery**: *Same again* and *Variation*, and every picture shows how it was made (model, seed,
  sampler, starting picture, time).
- **Settings > Models > Pictures**: model picker with refresh, a plain message when a server is down,
  *Look for local servers*, and a test that shows the picture with its time and model.

### Starter worlds
- The three starter worlds ship with their art: a cover, a portrait and a cut-out sprite for every
  character and a picture of every place (44 pictures, painted locally for this project). They
  appear on the Home cards, in the Codex, the Gallery, Play and the visual novel with no model and
  no key, and can be replaced like any other picture.

### Launcher
- New commands: `doctor` now groups its checks (toolchain, payload, library, port) with a fix for
  each problem and exits 1 when something is wrong; `capabilities`, `route "<request>"`,
  `verify [--quick]` and `--version`; every command takes `--json`.
- The log no longer records the path of a proxied request (a Pollinations prompt is part of its
  address). `serve --port` rejects a port outside 0-65535 instead of crashing.

### Project
- One version source (`VERSION`) with a test that every copy matches, `tools/bump.py`, a
  reproducible release build with checksums and a manifest (`tools/build_release.py`), and a
  workflow that rebuilds each release from its tag and compares the bytes.
- `SECURITY.md`, `DECISIONS.md`, `docs/IMAGES.md`, `docs/TESTING.md`, `docs/UPDATING.md`.

## 0.1.0

First release.

### Stories
- **Forge**: a world from one line or one picture: concept, cast, places, lore, outline and an
  opening chapter, built stage by stage with live progress, skip and stop. *Surprise me* ideas.
  The story is saved after every finished stage, so a closed tab loses nothing that was made.
- **Write**: chapters, outline beats, continue with a steer, regenerate with versions, edit in
  place, selection tools (rewrite modes, describe, expand, shorten, your own tools) with a
  preview before anything is replaced, brainstorm, twists, feedback, scene illustration.
  Export to Markdown, plain text, standalone HTML and EPUB.
- **Immersive reader**: living backdrop, narration, synthesised soundscape.
- **Play**: adventure and chat sessions with the cast, Do / Say / Story input, suggested
  actions, swipes, message editing, scene pictures, continuity ledger and rolling summary.
- **Visual novel**: stage with living backgrounds, character busts with expressions, typewriter
  text, choices, auto, skip, backlog, script editor, background and sprite painting, standalone
  HTML player export.
- **Manga**: panel layouts, living panels, draggable lettered balloons, page script editor,
  panel art, right-to-left reading, PNG and CBZ export.
- **World**: a living simulation of the cast (schedules, needs, memory, relationships) on a map,
  with an event feed, character inspector, god tools, possession, novelisation, a rules-only mode
  and a cap on model calls.
- **Codex**: characters, places, factions, items and lore; create by hand, from one line or from
  a picture; portraits and expression sheets; SillyTavern character cards (import V1, V2, V3
  and PNG; export V2, V3 and PNG) and world info import and export.
- **Presets**: ratings, prose styles, genres, prompt stacks with a block editor and a live
  preview of what is sent, samplers, art styles, motion presets, task prompts, custom tools;
  SillyTavern preset import.
- **Gallery**: every picture of a story with motion presets, captions, cover, regenerate.
- **Living images**: any still picture moves (parallax, breathing, sway, flicker, grade,
  particles), computed in the browser.

### Models
- Free without a key through AI Horde; OpenRouter (free router, free and paid models, sign-in or
  pasted key); local OpenAI-compatible servers through the launcher; an offline demo.
- Pictures through Pollinations, AI Horde, OpenRouter, AUTOMATIC1111 / Forge and SwarmUI, or
  your own uploads.
- Model picker with free, unmoderated and vision filters; context inspector; every failure
  explains itself and offers the next route.
- Built for small community models as well as large ones: thin or oddly shaped answers are
  repaired or asked for again, and prose never ends on half a sentence.

### App
- OLED-first interface with four themes, command palette, immersive mode, phone layout.
- Local server and single launcher (`StoryForge.cmd`): disk library with a previous version of
  every document, allow-listed proxy for local model servers, `doctor`.
- Three starter worlds. First-run onboarding in three steps: route, rating, look.
- Keys stay in the browser's local storage and never reach stories, exports, the library or logs.
