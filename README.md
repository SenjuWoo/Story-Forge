<p align="center">
  <img src="https://raw.githubusercontent.com/SenjuWoo/Story-Forge/main/docs/presentation/hero.png" alt="Story Forge banner: three painted worlds side by side, a fogbound harbour with a lighthouse, a drowned neon city and a candlelit throne hall, under the line 'A dark room with one lit page in it.'" width="100%">
</p>

<p align="center">
  <a href="https://github.com/SenjuWoo/Story-Forge/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/SenjuWoo/Story-Forge/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/SenjuWoo/Story-Forge/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/SenjuWoo/Story-Forge"></a>
  <img alt="Runs on Python 3.10+" src="https://img.shields.io/badge/runs%20on-Python%203.10%2B-3776ab">
  <img alt="No build, no dependencies" src="https://img.shields.io/badge/build-none-2ea44f">
  <img alt="Pictures: ComfyUI, SwarmUI, A1111, Horde, Pollinations" src="https://img.shields.io/badge/pictures-ComfyUI%20%C2%B7%20SwarmUI%20%C2%B7%20A1111-ff7a3d">
  <a href="LICENSE"><img alt="Licence: MIT" src="https://img.shields.io/badge/licence-MIT-blue"></a>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#a-short-tour">Tour</a> ·
  <a href="#where-the-words-and-pictures-come-from">Models</a> ·
  <a href="#the-same-character-in-every-picture">Consistent characters</a> ·
  <a href="https://github.com/SenjuWoo/Story-Forge/blob/main/docs/CHAT.md">Chat</a> ·
  <a href="https://github.com/SenjuWoo/Story-Forge/blob/main/docs/SETUP.md">Setup</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#verified-and-not">Verified, and not</a> ·
  <a href="#troubleshooting">Troubleshooting</a>
</p>

# Story Forge

Story Forge is one app for every way to tell a story with a model. Home asks what you want to do
tonight: chat with one character, run a group chat, play an adventure (free-form, or a game
master with dice, sheets and co-op on one screen), write a novel with a co-writer, or simulate a
house, a company, a city, a country or a whole world, as a watcher, as one of its people, as its
CEO or ruler, or as a god. One line or one picture becomes a world with people, places and lore;
it also plays as a visual novel and reads as a manga. It runs on your machine, it is free, and the
rating and preset choices are yours.

## What you get

- **Free out of the box.** The default route needs no account and no key (community GPUs through
  [AI Horde](https://aihorde.net/)). Add an [OpenRouter](https://openrouter.ai/) key for faster and
  stronger models, or point it at a model on your own PC.
- **Your ratings, your text.** Five rating presets from All ages to Unbound, and every instruction
  the app sends to a model is visible and editable. The app sends the chosen preset text as written.
  The one fixed line in the built-in adult presets: sexual content involves adults.
- **Pictures from your own GPU.** ComfyUI (built-in graph or your own workflow), SwarmUI and
  Automatic1111 / Forge, with the model list read from the server. Free cloud routes too.
- **Every mode from one start screen.** Chat, Group chat, Adventure, Write and Simulate are the
  first thing you see; characters come from any world, a starter, one line, a picture or a card.
- **Adventures as games.** Free-form story play, or real rules: d20 checks the app rolls (never
  the model), HP, XP, gear and quests that keep themselves, up to six players taking turns or
  playing in rounds on one screen. Six scenarios and ten archetypes built in.
- **Run a company, a city or a world.** A company with departments, a rival and investors, a
  dashboard of cash, burn, morale and product; or lead any scale as CEO, mayor, ruler or sovereign,
  with orders people react to and remember.
- **Presets that write well.** Chats run on the WooJuice V12.1 preset and its format lock, voice
  calls on its SPEECH variant, writing on the Story preset, adventures on a game master built from
  them; character sheets, picture reading, manga pages and image tags have their own.
- **Chat and group chat.** Everything a roleplay front end does, under plain names: swipes,
  branches, checkpoints, greetings, notes, personas, lore rules, macros, quick replies, slash
  commands, chat files, regex scripts, thoughts, custom CSS. A group is a real group: each member
  answers as itself.
- **Chats in their own place.** Every chat in every world on one page, newest first; everyone you
  can chat with, with search, tags and favourites; one tap picks up your last chat with them.
- **A second opinion on every reply.** Quick checks catch an assistant refusing, a softened scene,
  your turn taken or a broken format; a local advisor (the Backroom forge) reads each
  reply against the character sheet and quotes what is wrong. Fix with notes writes it again.
- **Bring your SillyTavern.** Point at the folder: characters, lorebooks, personas, chats and
  presets come over. Nothing in that folder is changed.
- **Worlds at every scale.** A shared house, a town, a city, a country, a world. Watch, live in
  it as one of them, or play god: weather, wars, festivals, miracles, rewind.
- **Characters that keep their face.** Identity kept apart from outfits, a reference sheet, a
  per-character LoRA and negative, and a look check that repaints a picture that drifted.
- **Pictures that live.** Any still gets depth, breathing, sway, rain, embers and firelight, and
  any face blinks and talks, with the mouth following the voice. Computed in the browser; a
  picture server adds painted blink and talk frames, and a short film where it has a video model.
- **Voices.** One per character, a narrator for the rest, speech input for your turn.
- **Living scenes.** The scene picture behaves like a living wallpaper: clouds drift, water
  ripples, lamps glow, and it reacts to the story as you read: lightning flashes the sky, a
  —SLAM— shakes the frame, the lights go out, rain starts. No video model, no GPU job.
  [`docs/LIVING.md`](https://github.com/SenjuWoo/Story-Forge/blob/main/docs/LIVING.md).
- **Scene music, sound effects, clips.** Short themes from ACE-Step on your ComfyUI, effects from
  AssetForge for the sounds written into replies (cached, generated once), and looping clips where
  a video model exists. Off by default; one GPU job at a time. [`docs/AUDIO.md`](https://github.com/SenjuWoo/Story-Forge/blob/main/docs/AUDIO.md).
- **OLED-first.** True black, one warm accent, serif page.
- **Yours.** Stories are plain JSON in a folder on your disk. No telemetry, no sign-up, no server of
  ours. Keys stay in your browser.
- **Nothing to install** beyond Python. No Node, no build step, no packages.

<p align="center">
  <img src="https://raw.githubusercontent.com/SenjuWoo/Story-Forge/main/docs/presentation/home.jpg" alt="The Home screen on a black background under the line 'What do you want to do tonight?': Chat, Group chat and Adventure on the left, Write a story and Simulate on the right, then a shelf of painted character cards (Edda Vane, Ines Okafor, Maren Holt, Tobias Renn) with a line on each." width="100%">
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/SenjuWoo/Story-Forge/main/docs/presentation/chats.jpg" alt="The Chats page, 'Who do you want to talk to?': New chat, Group chat, Import a card and Bring my SillyTavern, a search box, the recent group chat 'Lanterns at the Gull' with its last line, and below it the characters you can chat with; the rail on the left groups an open world's views under Chat, Story and World." width="100%">
</p>

## Install

| Needs | Why |
|---|---|
| Python 3.10 or newer | runs the launcher; nothing else is installed |
| A current browser (Edge, Chrome, Firefox) | the app itself |
| Optional: a local model server or image server | words and pictures from your own GPU |

**Windows:** download the release zip, unpack it, double-click `StoryForge.cmd`. The browser opens
at `http://localhost:7707/`.

**Anywhere:**

```
python server/storyforge.py serve
```

First run is one screen: the launcher looks for local text, picture and voice servers, picks the
best one with a model, proves it with a test line and a test picture, and you press **Start**.
With nothing installed it uses the free route. The same check lives in Settings:

<p align="center">
  <img src="https://raw.githubusercontent.com/SenjuWoo/Story-Forge/main/docs/presentation/setup.jpg" alt="Settings, Models tab, Setup box: three lines, Words, Pictures and Voice, each saying in plain words what is in use and whether it works, a Change button on each, and the buttons Check everything again and Bring my SillyTavern." width="100%">
</p>

Then type a line and press **Forge**, bring your
SillyTavern library over, or open a starter world: five ship with the app, three of them fully
illustrated. Step by step: [`docs/SETUP.md`](https://github.com/SenjuWoo/Story-Forge/blob/main/docs/SETUP.md).

`python server/storyforge.py doctor` checks the setup and names the fix for anything it finds. The
`app/` folder also works as a plain static site (stories are then kept in the browser, and local
servers are out of reach).

## A short tour

<p align="center">
  <img src="https://raw.githubusercontent.com/SenjuWoo/Story-Forge/main/docs/presentation/write.jpg" alt="The Write view: chapter list on the left, a serif manuscript page in the middle with the continue bar under it, and the outline beats on the right." width="100%">
</p>

| | |
|---|---|
| **Home** | *What do you want to do tonight?* Chat, Group chat, Adventure, Write or Simulate, each a short sheet: pick the people (from any world or starter, or make one from a line, a picture or a card), the scenario or the scale, and go. Below, every character in your worlds sits on one shelf of their own — imported SillyTavern characters included — separate from the worlds themselves; each reopens where you left it. |
| **Forge** | One box: type an idea, drop a picture, or press *Surprise me*. Pick genres, rating, style, cast size. The world assembles stage by stage; skip a stage or stop and keep what was made. |
| **Write** | Chapters and an outline. Continue with an optional steer, write a beat, regenerate with versions you can flip through. Select text to rewrite, describe with the five senses, expand, shorten or run your own tools; nothing is replaced until you say so. Brainstorm, twists, feedback, illustrations. Export to Markdown, text, HTML or EPUB. |
| **Reader** | Immersive mode: the illustration behind the text moves, a voice reads to you, rain or fire plays underneath. |
| **Play** | Step inside. An adventure with a narrator, a chat with one character, or a group where everyone answers as themselves and you choose who speaks next (or let them keep talking). Edit, swipe, regenerate, branch, checkpoint, hide, *Write for me*, fix the format, rewrite, check continuity, ask out of character, take it to a voice call. Adventures can be games: dice, sheets, a party panel and hot-seat co-op ([`docs/RPG.md`](https://github.com/SenjuWoo/Story-Forge/blob/main/docs/RPG.md)). Messages or a visual-novel Stage; faces blink and talk; the background follows the scene; pictures arrive on their own if you like. Guide and the "Coming from SillyTavern" table: [`docs/CHAT.md`](https://github.com/SenjuWoo/Story-Forge/blob/main/docs/CHAT.md). |
| **Visual novel** | A stage with living backgrounds, cut-out character sprites with expressions, a typewriter text box and branching choices. Build one from a chapter or a play session, paint what is missing, export a standalone player as one HTML file. |
| **Manga** | Pages with real panel layouts, lettered balloons you can drag, panel art, right-to-left reading, PNG and CBZ export. |
| **World** | The cast lives: schedules, a map of places inside places, talk, memory, changes of heart. At city scale and up, factions and crowds act too: treaties, wars, elections, shortages. Pick the scale (house, company, town, city, country, world) and your part: *Watch*, *Live in it*, *Lead it* as CEO, mayor, ruler or sovereign, or *Play god* with weather, disasters, miracles, time skips, checkpoints and rewind. Works with a model or on rules alone, with a hard cap on model calls. |
| **Codex** | Characters, places, factions, items and lore. Make them by hand, from one line, or from a picture. Portraits, outfits, reference and expression sheets. Lore rules in plain words (when these words appear, and also, chance, stays for N messages, where it goes). A data bank of documents the model can recall. SillyTavern character cards (V1, V2, V3, PNG) and world info in and out with every field. |
| **Presets** | The control room: ratings, prose styles, genres, prompt stacks (reorder, toggle, edit every block and see exactly what will be sent), samplers, art styles, motion presets, every task prompt, your own tools. Imports SillyTavern presets. Writing, chat, adventure, RPG mode, the living world, visual novels and voice calls each pick their own stack, sampler and style in the Bible, so no mode ever has to run on another mode's settings. |
| **Gallery** | Every picture of a story, alive, with how it was made, *Same again*, *Variation* and *Bring this picture to life*. |

<p align="center">
  <img src="https://raw.githubusercontent.com/SenjuWoo/Story-Forge/main/docs/presentation/vn.jpg" alt="The visual novel stage: a painted pub interior as the background, a cut-out character sprite standing in front of it and a text box with the line being spoken." width="100%">
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/SenjuWoo/Story-Forge/main/docs/presentation/play-stage.jpg" alt="A group chat in the Stage layout: the painted pub fills the view, three cut-out characters stand in it with the one who is speaking in front and the other two dimmed, her reply sits in a panel below, and under it are quick replies, the Do, Say and Story switch and the input box with the microphone, Write for me, suggest, continue and Send buttons." width="100%">
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/SenjuWoo/Story-Forge/main/docs/presentation/codex.jpg" alt="The Codex: the entry list with small portraits on the left and a character sheet on the right, with her portrait, summary, identity fields and visual tags." width="49%">
  <img src="https://raw.githubusercontent.com/SenjuWoo/Story-Forge/main/docs/presentation/gallery.jpg" alt="The Gallery: a wall of the story's pictures, the cover, six places and four characters." width="49%">
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/SenjuWoo/Story-Forge/main/docs/presentation/world.jpg" alt="The World view: a map of the town with the characters at their places, the event feed beside it and the clock controls." width="49%">
  <img src="https://raw.githubusercontent.com/SenjuWoo/Story-Forge/main/docs/presentation/manga.jpg" alt="The Manga view: a page with panels and lettered speech balloons." width="49%">
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/SenjuWoo/Story-Forge/main/docs/presentation/world-scales.jpg" alt="Starting a world: the cast and places that will live in it, and the five sizes to choose from, House, Town, City, Country and World, each with a line on what its clock and events are like; Country is selected." width="49%">
  <img src="https://raw.githubusercontent.com/SenjuWoo/Story-Forge/main/docs/presentation/world-country.jpg" alt="A country running on rules alone in Play god mode: a zoomable map of regions with the capital and its five named people, the god tools beside it, and the Society panel listing each faction with bars for treasury, food, force and influence, its last move and its stance toward the others, one pair marked at war." width="49%">
</p>

## The same character in every picture

Local picture models drift: the same tags give a different face. Story Forge stacks several
systems against that, each one on by default where the server can do it:

| System | What it does |
|---|---|
| Portrait as source | Every later picture of a character is painted from their portrait or the closest view of their reference sheet (front, three-quarter, profile, full body, back), same seed. |
| Identity and outfits | Hair, eyes, skin and build are kept apart from named outfits; changing the outfit changes only the clothes. |
| Identity pressure | Identity tags are weighted where the model reads weights, and their opposites go into the negative. |
| Per-character LoRA and negative | With weight, on ComfyUI, SwarmUI and Automatic1111. |
| Look check | Each new picture is compared with the portrait; a miss is painted again (twice by default) and the best one is kept. |
| Model profiles | Anima, Illustrious and Flux each get the prompt style and sampler they want, picked from the model's name. |
| Places | A place painted once is the source for its dawn, dusk, night, rain and snow. |

A character's portrait is their look reference. Every expression sprite is painted from it (image to
image, same seed, same visual tags), so the face, hair and clothes hold while the expression
changes. This sheet is one click in the Codex, *Paint missing*, on a starter character: ten
pictures in about 80 seconds on an RTX 4080 SUPER through SwarmUI.

<p align="center">
  <img src="https://raw.githubusercontent.com/SenjuWoo/Story-Forge/main/docs/presentation/consistency.jpg" alt="Ten face crops of the same auburn-haired woman, labelled neutral, happy, sad, angry, surprised, flustered, smug, afraid, heated and tired: the same face, freckles and hair in every one, a different expression in each." width="100%">
</p>

Each picture keeps its full record (model, seed, sampler, steps, prompt, starting picture), so the
Gallery can paint it again exactly or make a variation. Details: [`docs/IMAGES.md`](https://github.com/SenjuWoo/Story-Forge/blob/main/docs/IMAGES.md).

## Where the words and pictures come from

| Words | Cost | Key | Notes |
|---|---|---|---|
| AI Horde | free | none | Volunteer-run. Works out of the box; replies can take a minute when the queue is long. |
| OpenRouter | free tier or paid | yes | A free router and free models exist; hundreds of paid ones. The model list can be filtered by free, vision or image output. |
| Local server | free | none | LM Studio, Ollama, KoboldCpp, llama.cpp, text-generation-webui, TabbyAPI: anything that speaks the OpenAI chat format. Needs the launcher. |
| Offline demo | free | none | No model. A built-in stand-in so you can explore every screen without a network. |

| Pictures | Cost | Paints from a portrait | Notes |
|---|---|---|---|
| ComfyUI | free, your GPU | yes | Built-in graph for checkpoints, or paste your own workflow (Export (API)) with `%prompt%`, `%seed%`, `%model%`: any model family. |
| SwarmUI | free, your GPU | yes, with cut-out sprites | Picks a model when none is set; builds the right graph for each family. |
| Automatic1111 / Forge | free, your GPU | yes | Start the WebUI with `--api`. |
| Pollinations | free | no | No key, no account. The default. |
| AI Horde | free | no | Volunteer GPUs. |
| OpenRouter | paid | no | Image models through your key. |

<p align="center">
  <img src="https://raw.githubusercontent.com/SenjuWoo/Story-Forge/main/docs/presentation/settings-pictures.jpg" alt="Settings, Pictures section: SwarmUI chosen as the image provider, the model list read from the server, the image profile and sampling fields, and a finished test picture of a lighthouse with its time, model and seed." width="100%">
</p>

*Look for local servers* finds a running SwarmUI, ComfyUI or Automatic1111 and sets it up. With the
profile on *Automatic*, Anima, Illustrious and Flux models get the prompt style and sampler they
want. You can also drop your own art anywhere a picture goes.

## Commands

| Command | What it does |
|---|---|
| `storyforge serve [--port N] [--library PATH] [--no-browser]` | start the app (what the double-click does) |
| `storyforge doctor [--online]` | check Python, Node, a browser, the app files, the library, the port and local servers; one fix per problem; exit 1 when something is wrong |
| `storyforge capabilities [--full]` | every command, view, provider, import and export format, read from the code (`--json` is a short summary; add `--full` for every field) |
| `storyforge route "<what you want to do>"` | which view, setting or document to use |
| `storyforge verify [--quick]` | run the test gates and give one verdict with the failures listed |
| `storyforge --version` | the version (`storyforge --help` lists the commands) |

Every command takes `--json`. `storyforge` is `StoryForge.cmd` on Windows, or
`python server/storyforge.py` anywhere.

## For agents

- Start with `python server/storyforge.py capabilities --json`: it is generated from the code, so it
  is never behind it. `route --json "<task>"` names the view, file or document for a task.
- [`AGENTS.md`](https://github.com/SenjuWoo/Story-Forge/blob/main/AGENTS.md) is the runbook: rules, gates and where things live.
  [`docs/SPEC.md`](https://github.com/SenjuWoo/Story-Forge/blob/main/docs/SPEC.md) is the contract.
- `app/js/core/` is DOM-free and runs in Node. Prompt text lives in `app/js/data/`; code imports it.
- Done means `python server/storyforge.py verify --json` says `pass`.

## Your data

Under the launcher, everything is plain JSON in `library/` next to the app (change it with
`--library PATH`). Each save keeps the previous version beside it. Export one story or the whole
library from the app at any time. Keys stay in your browser's local storage; they are never written
into stories, exports, the library folder or logs. [`SECURITY.md`](https://github.com/SenjuWoo/Story-Forge/blob/main/SECURITY.md) lists every host the
app can reach and how to report a problem.

## Verified, and not

Run for real, with the evidence in [`docs/EVIDENCE.md`](https://github.com/SenjuWoo/Story-Forge/blob/main/docs/EVIDENCE.md) and
[`docs/IMAGES.md`](https://github.com/SenjuWoo/Story-Forge/blob/main/docs/IMAGES.md):

- A whole story through AI Horde with no key, in a browser through the launcher: forge (with the
  tab closed mid-run and the draft resumed), write, continue, outline, play, and a chapter adapted
  into a visual novel scene.
- Pictures on a local SwarmUI and ComfyUI: portraits, sprites painted from a portrait, a full-size
  picture, the same request twice giving a byte-identical file, Stop ending the job on the server.
- A group chat of three on AI Horde: each member answering in their own message, *Write for me*,
  continue, and making a chosen member speak.
- A house and a country simulated for 300 ticks on rules alone, a house with the model directing,
  god tools, checkpoint and rewind.
- Blink and talk frames, an outfit change and reference views painted on SwarmUI with an Anima
  model, each scored against the portrait by the look check.
- A real SillyTavern library imported read-only (24 cards, a lorebook, chats, presets), twice,
  with nothing duplicated.
- The interface, driven in a headless browser against the offline demo on every push.

Not run for real:

- The built-in ComfyUI graph on a real checkpoint (unit-tested with a fake server; the workflow
  route is the one proven live).
- Automatic1111 / Forge and the OpenRouter picture route against a real server.
- OpenRouter sign-in with a real account; a story longer than a few chapters; the soundscape by ear.
- Python 3.10 on Windows (CI runs 3.10 on Linux and 3.14 on both).
- New in 0.3.0 and tested only against stand-in servers: the face pass, picture to video, the look
  check by a vision model, recall by embeddings, voice servers, sharper depth, the microphone, and
  first-run detection of a local text server (none was running; picture servers were found live).

## Troubleshooting

| What you see | What to do |
|---|---|
| "Story Forge needs Python 3.10 or newer", or "Python was not found" | Install Python 3.10+ and tick *Add to PATH*, then run `storyforge doctor`. |
| "Port 7707 is in use by another program" | Close that program, or start with `--port 7710`. A Story Forge that is already running is reused, not started twice. |
| Replies take a minute or more | AI Horde's queue is long. Pick another Horde model in the top bar, or add an OpenRouter key or a local model in Settings. |
| A reply stops mid-sentence | The model hit its length limit; press Continue. Raise the reply length in Presets > Samplers. |
| The model refuses or lectures | That is the model, not the app. Pick another model or a local one, and check the rating preset. |
| "The picture could not be made" on a local server | Settings > Models > Pictures > *Look for local servers*, then *Test*. The message names the cause: server down, no model, or a workflow input missing. |
| Sprites show their background | Only SwarmUI cuts sprites out. Other routes fade the edges instead; or drop in your own transparent PNG. |
| A local server is not found | Local servers need the launcher (its proxy); a page opened as a plain file cannot reach them. |
| Pictures do not move | Settings > Interface > Living images; they also stop when the system asks for reduced motion. |

## Tests

```
node --test tests/
python -I -m unittest discover -s tests/server -p "test_*.py"
python tests/e2e/smoke.py
```

The third starts the server, opens the app in headless Edge or Chrome with `?selftest=1` and drives
the real interface against the offline demo. `storyforge verify` runs all three and adds the
release check. More in [`docs/TESTING.md`](https://github.com/SenjuWoo/Story-Forge/blob/main/docs/TESTING.md).

## Layout

| Path | What |
|---|---|
| `app/` | the whole product: HTML, CSS, ES modules, starter art |
| `app/js/core/` | engines, DOM-free ([`docs/API.md`](https://github.com/SenjuWoo/Story-Forge/blob/main/docs/API.md), [`docs/API-WORLD.md`](https://github.com/SenjuWoo/Story-Forge/blob/main/docs/API-WORLD.md)) |
| `app/js/data/` | every built-in prompt, preset, style and starter world |
| `app/js/ui/` | the interface ([`docs/SHELL.md`](https://github.com/SenjuWoo/Story-Forge/blob/main/docs/SHELL.md), [`docs/UI.md`](https://github.com/SenjuWoo/Story-Forge/blob/main/docs/UI.md), [`docs/LIVING.md`](https://github.com/SenjuWoo/Story-Forge/blob/main/docs/LIVING.md)) |
| `server/storyforge.py` | launcher, library, proxy, CLI ([`docs/SERVER.md`](https://github.com/SenjuWoo/Story-Forge/blob/main/docs/SERVER.md)) |
| `tools/` | version bump and reproducible release build ([`docs/UPDATING.md`](https://github.com/SenjuWoo/Story-Forge/blob/main/docs/UPDATING.md)) |
| `tests/` | engine, server and interface tests |
| `docs/` | the contract ([`docs/SPEC.md`](https://github.com/SenjuWoo/Story-Forge/blob/main/docs/SPEC.md)), references, evidence, [`DECISIONS.md`](https://github.com/SenjuWoo/Story-Forge/blob/main/DECISIONS.md) |

## Licence

MIT. See [`LICENSE`](LICENSE).
