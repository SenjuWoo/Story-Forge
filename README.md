# Story Forge

A dark room with one lit page in it.

Story Forge turns one line, or one picture, into a world: people, places, lore, an outline and a
first chapter. Then you write it, play it, watch it as a visual novel, read it as a manga, or let
its characters live on their own while you watch. It runs on your machine, it is free, and it does
not tell you what your story may contain.

- **Free to use.** The default route needs no account and no key (community GPUs through
  [AI Horde](https://aihorde.net/)). Add a free [OpenRouter](https://openrouter.ai/) key for
  faster and stronger models, or point it at a model running on your own PC.
- **Yours.** Stories live in a folder on your disk. No telemetry, no server of ours, no sign-up.
- **Unrestricted.** Five rating presets from All ages to Unbound, and every instruction the app
  sends to a model is visible and editable. The only fixed line in the built-in adult presets:
  sexual content involves adults.
- **Nothing to install** beyond Python. No Node, no build step, no packages.

## Start

**Windows:** double-click `StoryForge.cmd`. Your browser opens at `http://localhost:7707/`.

**Anywhere:**

```
python server/storyforge.py serve
```

Python 3.10 or newer. First run asks three things: where the words come from, how far a story may
go, and how it should look. Then type a line and press **Forge**.

`python server/storyforge.py doctor` checks the setup. The `app/` folder also works as a plain
static site (stories are then kept in the browser, and local model servers are out of reach).

## What is in it

| | |
|---|---|
| **Forge** | One box: type an idea, drop a picture, or press *Surprise me*. Pick genres, rating, style, cast size. Watch the world assemble itself stage by stage; skip a stage or stop and keep what was made. |
| **Write** | A manuscript with chapters and an outline. Continue with an optional steer, write a beat, regenerate with versions you can flip through. Select text to rewrite, describe with the five senses, expand, shorten or run your own tools; nothing is replaced until you say so. Brainstorm, twists, feedback, illustrations. Export to Markdown, text, HTML or EPUB. |
| **Reader** | Immersive mode: the illustration behind the text moves, a voice reads to you, rain or fire plays underneath. |
| **Play** | Step inside. Adventure with a narrator or chat with the cast; act, speak or steer the story; suggested moves; swipe between replies; a continuity ledger keeps long sessions straight. |
| **Visual novel** | A stage with living backgrounds, character busts with expressions, a typewriter text box and branching choices. Build one from a chapter or a play session, paint the backgrounds and sprites, export a standalone player as one HTML file. |
| **Manga** | Pages with real panel layouts, lettered balloons you can drag, panel art, right-to-left reading, PNG and CBZ export. |
| **World** | The cast lives: they keep schedules, move across a map, talk, remember, change their minds. Watch the feed, play god, whisper to someone, step into anyone, or have a day written up as prose. Works with a model or on rules alone, with a hard cap on model calls. |
| **Codex** | Characters, places, factions, items and lore. Make them by hand, from one line, or from a picture. Portraits and expression sheets. Imports SillyTavern character cards (V1, V2, V3, PNG) and world info; exports cards as V2, V3 or PNG, and world info. |
| **Presets** | The control room: ratings, prose styles, genres, prompt stacks (reorder, toggle, edit every block and see exactly what will be sent), samplers, art styles, motion presets, every task prompt, your own tools. Imports SillyTavern presets. |
| **Gallery** | Every picture of a story, alive. |

### Living images

Any still picture moves: depth parallax that follows the pointer, breathing, sway in hair, cloth
and leaves, a slow push-in, firelight flicker, colour grade, rain, snow, embers, dust. It is
computed in your browser from the picture itself. No video model, no download, and it switches
itself off when you ask your system for reduced motion.

## Where the words come from

| Route | Cost | Key | Notes |
|---|---|---|---|
| AI Horde | free | none | Volunteer-run. Works out of the box; replies can take a minute when the queue is long. |
| OpenRouter | free tier or paid | yes | A free router and free models exist; hundreds of paid ones. Filter by free, unmoderated, vision. |
| Local server | free | none | LM Studio, Ollama, KoboldCpp, llama.cpp, text-generation-webui, TabbyAPI: anything that speaks the OpenAI chat format. Needs the launcher. |
| Offline demo | free | none | No model. A built-in stand-in so you can explore every screen without a network. |

Pictures: Pollinations (free, no key), AI Horde (free), OpenRouter image models, or your own
AUTOMATIC1111 / Forge or SwarmUI. You can also drop in your own art anywhere a picture goes.

Keys stay in your browser's local storage. They are never written into stories, exports, the
library folder or logs.

## Your data

Under the launcher, everything is plain JSON in `library/` next to the app (change it with
`--library PATH`). Each save keeps the previous version beside it. Export one story or the whole
library from the app at any time.

## For developers

[![CI](https://github.com/SenjuWoo/Story-Forge/actions/workflows/ci.yml/badge.svg)](https://github.com/SenjuWoo/Story-Forge/actions/workflows/ci.yml)

No runtime dependencies. `app/js/core/` is DOM-free and runs in Node.

```
node --test tests/
python -I -m unittest discover -s tests/server -p "test_*.py"
python tests/e2e/smoke.py
```

The third command starts the server, opens the app in headless Edge or Chrome with `?selftest=1`
and drives the real interface against the offline demo.

Reference: [`docs/SPEC.md`](docs/SPEC.md) (the contract), [`docs/API.md`](docs/API.md) and
[`docs/API-WORLD.md`](docs/API-WORLD.md) (engines), [`docs/SHELL.md`](docs/SHELL.md) (the app
frame and how to write a view), [`docs/UI.md`](docs/UI.md) (design system),
[`docs/LIVING.md`](docs/LIVING.md) (living images), [`docs/SERVER.md`](docs/SERVER.md) (the local
server), [`docs/EVIDENCE.md`](docs/EVIDENCE.md) (what was run against real models).

## Licence

MIT. See [`LICENSE`](LICENSE).
