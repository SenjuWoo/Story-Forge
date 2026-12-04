<p align="center">
  <img src="docs/presentation/hero.png" alt="Story Forge banner: three painted worlds side by side, a fogbound harbour with a lighthouse, a drowned neon city and a candlelit throne hall, under the line 'A dark room with one lit page in it.'" width="100%">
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
  <a href="#commands">Commands</a> ·
  <a href="#verified-and-not">Verified, and not</a> ·
  <a href="#troubleshooting">Troubleshooting</a>
</p>

# Story Forge

Story Forge turns one line, or one picture, into a world: people, places, lore, an outline and a
first chapter. Then you write it, play it, watch it as a visual novel, read it as a manga, or let
its characters live on their own while you watch. It runs on your machine, it is free, and it does
not tell you what your story may contain.

## What you get

- **Free out of the box.** The default route needs no account and no key (community GPUs through
  [AI Horde](https://aihorde.net/)). Add an [OpenRouter](https://openrouter.ai/) key for faster and
  stronger models, or point it at a model on your own PC.
- **Unrestricted.** Five rating presets from All ages to Unbound, and every instruction the app
  sends to a model is visible and editable. Nothing is filtered, softened or refused by the app.
  The one fixed line in the built-in adult presets: sexual content involves adults.
- **Pictures from your own GPU.** ComfyUI (built-in graph or your own workflow), SwarmUI and
  Automatic1111 / Forge, with the model list read from the server. Free cloud routes too.
- **Characters that keep their face.** Sprites and busts are painted from the character's portrait,
  with the same seed and tags, and cut out of their background for the stage.
- **Pictures that move.** Any still gets depth parallax, breathing, sway, rain, embers, firelight,
  computed in the browser from the picture itself. No video model.
- **OLED-first.** True black, one warm accent, serif page.
- **Yours.** Stories are plain JSON in a folder on your disk. No telemetry, no sign-up, no server of
  ours. Keys stay in your browser.
- **Nothing to install** beyond Python. No Node, no build step, no packages.

<p align="center">
  <img src="docs/presentation/home.jpg" alt="The Home screen on a black background: the library with story covers and, below it, three starter worlds with painted covers: Saltmarsh Lane, The Ninth Ward and The Ashen Court." width="100%">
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

First run asks three things: where the words come from, how far a story may go, and how it should
look. Then type a line and press **Forge**, or open a starter world: all three come with their art,
so every screen has something to show before a model has written a word.

`python server/storyforge.py doctor` checks the setup and names the fix for anything it finds. The
`app/` folder also works as a plain static site (stories are then kept in the browser, and local
servers are out of reach).

## A short tour

<p align="center">
  <img src="docs/presentation/write.jpg" alt="The Write view: chapter list on the left, a serif manuscript page in the middle with the continue bar under it, and the outline beats on the right." width="100%">
</p>

| | |
|---|---|
| **Forge** | One box: type an idea, drop a picture, or press *Surprise me*. Pick genres, rating, style, cast size. The world assembles stage by stage; skip a stage or stop and keep what was made. |
| **Write** | Chapters and an outline. Continue with an optional steer, write a beat, regenerate with versions you can flip through. Select text to rewrite, describe with the five senses, expand, shorten or run your own tools; nothing is replaced until you say so. Brainstorm, twists, feedback, illustrations. Export to Markdown, text, HTML or EPUB. |
| **Reader** | Immersive mode: the illustration behind the text moves, a voice reads to you, rain or fire plays underneath. |
| **Play** | Step inside. Adventure with a narrator or chat with the cast; act, speak or steer the story; suggested moves; swipe between replies; a continuity ledger keeps long sessions straight. |
| **Visual novel** | A stage with living backgrounds, cut-out character sprites with expressions, a typewriter text box and branching choices. Build one from a chapter or a play session, paint what is missing, export a standalone player as one HTML file. |
| **Manga** | Pages with real panel layouts, lettered balloons you can drag, panel art, right-to-left reading, PNG and CBZ export. |
| **World** | The cast lives: they keep schedules, move across a map, talk, remember, change their minds. Watch the feed, play god, whisper to someone, step into anyone, or have a day written up as prose. Works with a model or on rules alone, with a hard cap on model calls. |
| **Codex** | Characters, places, factions, items and lore. Make them by hand, from one line, or from a picture. Portraits and expression sheets. Imports SillyTavern character cards (V1, V2, V3, PNG) and world info; exports cards as V2, V3 or PNG. |
| **Presets** | The control room: ratings, prose styles, genres, prompt stacks (reorder, toggle, edit every block and see exactly what will be sent), samplers, art styles, motion presets, every task prompt, your own tools. Imports SillyTavern presets. |
| **Gallery** | Every picture of a story, alive, with how it was made, *Same again* and *Variation*. |

<p align="center">
  <img src="docs/presentation/vn.jpg" alt="The visual novel stage: a painted pub interior as the background, a cut-out character sprite standing in front of it and a text box with the line being spoken." width="100%">
</p>

<p align="center">
  <img src="docs/presentation/codex.jpg" alt="The Codex: the entry list with small portraits on the left and a character sheet on the right, with her portrait, summary, identity fields and visual tags." width="49%">
  <img src="docs/presentation/gallery.jpg" alt="The Gallery: a wall of the story's pictures, the cover, six places and four characters." width="49%">
</p>

<p align="center">
  <img src="docs/presentation/world.jpg" alt="The World view: a map of the town with the characters at their places, the event feed beside it and the clock controls." width="49%">
  <img src="docs/presentation/manga.jpg" alt="The Manga view: a page with panels and lettered speech balloons." width="49%">
</p>

## The same character in every picture

A character's portrait is their look reference. Every expression sprite is painted from it (image to
image, same seed, same visual tags), so the face, hair and clothes hold while the expression
changes. This sheet is one click in the Codex, *Paint missing*, on a starter character: ten
pictures in about 80 seconds on an RTX 4080 SUPER through SwarmUI.

<p align="center">
  <img src="docs/presentation/consistency.jpg" alt="Ten face crops of the same auburn-haired woman, labelled neutral, happy, sad, angry, surprised, flustered, smug, afraid, heated and tired: the same face, freckles and hair in every one, a different expression in each." width="100%">
</p>

Each picture keeps its full record (model, seed, sampler, steps, prompt, starting picture), so the
Gallery can paint it again exactly or make a variation. Details: [`docs/IMAGES.md`](docs/IMAGES.md).

## Where the words and pictures come from

| Words | Cost | Key | Notes |
|---|---|---|---|
| AI Horde | free | none | Volunteer-run. Works out of the box; replies can take a minute when the queue is long. |
| OpenRouter | free tier or paid | yes | A free router and free models exist; hundreds of paid ones. Filter by free, unmoderated, vision. |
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
  <img src="docs/presentation/settings-pictures.jpg" alt="Settings, Pictures section: SwarmUI chosen as the image provider, the model list read from the server, the image profile and sampling fields, and a finished test picture of a lighthouse with its time, model and seed." width="100%">
</p>

*Look for local servers* finds a running SwarmUI, ComfyUI or Automatic1111 and sets it up. With the
profile on *Automatic*, Anima, Illustrious and Flux models get the prompt style and sampler they
want. You can also drop your own art anywhere a picture goes.

## Commands

| Command | What it does |
|---|---|
| `storyforge serve [--port N] [--library PATH] [--no-browser]` | start the app (what the double-click does) |
| `storyforge doctor [--online]` | check Python, Node, a browser, the app files, the library, the port and local servers; one fix per problem; exit 1 when something is wrong |
| `storyforge capabilities` | every command, view, provider, import and export format, read from the code |
| `storyforge route "<what you want to do>"` | which view, setting or document to use |
| `storyforge verify [--quick]` | run the test gates and give one verdict with the failures listed |
| `storyforge --version` | the version |

Every command takes `--json`. `storyforge` is `StoryForge.cmd` on Windows, or
`python server/storyforge.py` anywhere.

## For agents

- Start with `python server/storyforge.py capabilities --json`: it is generated from the code, so it
  is never behind it. `route --json "<task>"` names the view, file or document for a task.
- [`AGENTS.md`](AGENTS.md) is the runbook: rules, gates and where things live.
  [`docs/SPEC.md`](docs/SPEC.md) is the contract.
- `app/js/core/` is DOM-free and runs in Node. Prompt text lives in `app/js/data/`; code imports it.
- Done means `python server/storyforge.py verify --json` says `pass`.

## Your data

Under the launcher, everything is plain JSON in `library/` next to the app (change it with
`--library PATH`). Each save keeps the previous version beside it. Export one story or the whole
library from the app at any time. Keys stay in your browser's local storage; they are never written
into stories, exports, the library folder or logs. [`SECURITY.md`](SECURITY.md) lists every host the
app can reach and how to report a problem.

## Verified, and not

Run for real, with the evidence in [`docs/EVIDENCE.md`](docs/EVIDENCE.md) and
[`docs/IMAGES.md`](docs/IMAGES.md):

- A whole story through AI Horde with no key, in a browser through the launcher: forge (with the
  tab closed mid-run and the draft resumed), write, continue, outline, play, and a chapter adapted
  into a visual novel scene.
- Pictures on a local SwarmUI and ComfyUI: portraits, sprites painted from a portrait, a full-size
  picture, the same request twice giving a byte-identical file, Stop ending the job on the server.
- The interface, driven in a headless browser against the offline demo on every push.

Not run for real:

- The built-in ComfyUI graph on a real checkpoint (unit-tested with a fake server; the workflow
  route is the one proven live).
- Automatic1111 / Forge and the OpenRouter picture route against a real server.
- OpenRouter sign-in with a real account; a story longer than a few chapters; the soundscape by ear.
- Python 3.10 on Windows (CI runs 3.10 on Linux and 3.14 on both).

## Troubleshooting

| What you see | What to do |
|---|---|
| "Story Forge needs Python 3.10 or newer", or "Python was not found" | Install Python 3.10+ and tick *Add to PATH*, then run `storyforge doctor`. |
| "Port 7707 is in use by another program" | Close that program, or start with `--port 7710`. A Story Forge that is already running is reused, not started twice. |
| Replies take a minute or more | AI Horde's queue is long. Pick another Horde model in the top bar, or add an OpenRouter key or a local model in Settings. |
| A reply stops mid-sentence | The model hit its length limit; press Continue. Raise the reply length in Presets > Samplers. |
| The model refuses or lectures | That is the model, not the app. Pick an unmoderated model (OpenRouter has a filter) or a local one, and check the rating preset. |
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
release check. More in [`docs/TESTING.md`](docs/TESTING.md).

## Layout

| Path | What |
|---|---|
| `app/` | the whole product: HTML, CSS, ES modules, starter art |
| `app/js/core/` | engines, DOM-free ([`docs/API.md`](docs/API.md), [`docs/API-WORLD.md`](docs/API-WORLD.md)) |
| `app/js/data/` | every built-in prompt, preset, style and starter world |
| `app/js/ui/` | the interface ([`docs/SHELL.md`](docs/SHELL.md), [`docs/UI.md`](docs/UI.md), [`docs/LIVING.md`](docs/LIVING.md)) |
| `server/storyforge.py` | launcher, library, proxy, CLI ([`docs/SERVER.md`](docs/SERVER.md)) |
| `tools/` | version bump and reproducible release build ([`docs/UPDATING.md`](docs/UPDATING.md)) |
| `tests/` | engine, server and interface tests |
| `docs/` | the contract ([`docs/SPEC.md`](docs/SPEC.md)), references, evidence, [`DECISIONS.md`](DECISIONS.md) |

## Licence

MIT. See [`LICENSE`](LICENSE).
