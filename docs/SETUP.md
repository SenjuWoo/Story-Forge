# Setting up Story Forge

Story Forge sets itself up. Start it with `StoryForge.cmd` (or `python server/storyforge.py serve`),
and the first screen looks at what runs on your PC, picks the best way to get words, pictures and
a voice, sends one short test line, and shows a checklist. Press **Start** and write.

This page explains what that screen does, how to change its choices, and how to bring a
SillyTavern library over.

## The first screen

Three lines, each with a **Change** button:

| Line | What it means | Picked in this order |
| --- | --- | --- |
| **Words** | where the words come from (the text model) | a program on this PC with a model loaded; then LM Studio or Ollama with a model it can load; then OpenRouter if you saved a key; then AI Horde (free, no account); the offline demo last |
| **Pictures** | who paints portraits, scenes and covers (the image model) | SwarmUI; then ComfyUI with a checkpoint; then Stable Diffusion WebUI (AUTOMATIC1111 / Forge); otherwise Pollinations (free, online) |
| **Voice** | who reads the story aloud (text to speech) | a speech server on this PC (Kokoro-FastAPI, AllTalk, XTTS); otherwise your browser's own voice |

- A program on this PC only counts when it answers like itself, not just because its port is
  open. When the words come from your PC, Story Forge sends one short line and waits for the
  answer before it calls the line green. If that program does not answer, it tries the next one.
- A picture server on your PC gets one small test picture.
- **Stories and look** holds how far stories may go (the rating; the default stays as shipped until
  you change it), the prose style and the theme.
- **Bring my SillyTavern** (see below) is on the same screen.
- **Start** and **Skip** work at any moment, also while the check is still running: the check
  stops there and changes nothing more (a program it was trying stays chosen; Settings > Models >
  Setup checks it later). Picking a route yourself under Words > Change always wins.
- **Check again** looks once more, for a program you started after the first look.
- Story Forge only switches things by itself on a real first run: nothing checked before and the
  writer still the default (AI Horde). Settings > Data > Reset onboarding brings the screen back;
  on a library you already set up it then only shows what it finds.

Programs Story Forge looks for, and where:

| Kind | Program | Port |
| --- | --- | --- |
| Words | LM Studio | 1234 |
| Words | Ollama | 11434 |
| Words | KoboldCpp | 5001 |
| Words | text-generation-webui | 5000 |
| Words | TabbyAPI | 5000 |
| Words | llama.cpp server | 8080 |
| Words | vLLM | 8000 |
| Pictures | SwarmUI | 7801 (and its ComfyUI backend on 7821) |
| Pictures | Stable Diffusion WebUI | 7860 |
| Pictures | ComfyUI | 8188 |
| Voice | Kokoro-FastAPI | 8880 (port from its documentation, unverified) |
| Voice | AllTalk TTS | 7851 |
| Voice | XTTS API server | 8020 |

A program you added by hand on another port (Settings > Models) is checked too.

### Opened without the launcher

If the `app` folder is opened as plain files or from a static web host, the page cannot see
programs on your PC. The screen says so in one sentence and uses the free route (AI Horde for
words, Pollinations for pictures, the browser's voice). Start `StoryForge.cmd` to use local
programs.

## Settings > Models > Setup

The Setup box at the top of Settings > Models shows the same three lines at any time.

- **Check everything again** looks for programs again, sends one short test line to the writer and
  paints one small test picture. It never changes your choices.
- Every problem gets one line saying what to do, for example "KoboldCpp is running but has no
  model loaded. Load a model in KoboldCpp, then press Check everything again", or "Start it with
  --api" for Stable Diffusion WebUI.
- When the writer does not answer but another program on your PC does, the Words line offers
  **Use it**.

The rest of the tab keeps every detailed setting, in plain words with the technical term in
brackets: who does which job (roles), where the words come from (providers), how much the model
remembers at once (context budget) and who paints the pictures.

## Bring my SillyTavern

On Home, on the first screen, or in Settings > Models > Setup, press **Bring my SillyTavern**.

1. **Where.** With the launcher, Story Forge suggests a SillyTavern folder it found in the usual
   places; otherwise paste the path of the folder with `Start.bat` in it. Without the launcher,
   pick the folder, or drop the folder (or some of its files) on the sheet. Only SillyTavern's
   data folders are looked at; the program's own files are skipped.
2. **What.** Story Forge counts what it found and you tick what to bring: characters, lorebooks
   (world info), personas, groups, chats, chat presets, sampler presets, global regex scripts, Quick Reply sets, and backgrounds as places
   (off unless you tick it). Then choose how it arrives:
   - **One world with everyone**: one project with every character, persona, lorebook, group and
     chat.
   - **One story per character**: one project per character (and one per group), like
     SillyTavern's character list.
3. **Result.** Progress is shown file by file and can be cancelled; what came over so far is kept.
   At the end you see what is new, what was already here, what could not be read and why.

What becomes what:

| SillyTavern | Story Forge |
| --- | --- |
| Character card (PNG or JSON, V1/V2/V3) | a codex character, picture included; its own lorebook stays with it |
| World info / lorebook | lore entries; a book linked to a character applies while that character is in the scene, a global book applies everywhere |
| Persona | a player character (tagged `persona`) with its avatar |
| Group | the group's members and its turn order, kept with the project |
| Chat and group chat | a chat in Play, swipes included (needs the chat import of this version; otherwise listed as "not imported yet") |
| Chat-completion preset | a prompt stack and a sampler preset; its regex scripts stay with the stack, off until you allow them |
| Global regex scripts (`settings.json`) | Settings > Chat > Regex scripts (same id: replaced) |
| A card's regex scripts | kept on the card; they run once you allow them in Chat settings |
| Text-completion settings | a sampler preset |
| Background | a place with its picture in the gallery (only when ticked) |
| Quick Reply set | the chat quick replies (the world's and the Characters shelf's); plain lines and single commands come in, STscript scripts and hidden entries are left out and named (the same label and text never twice) |
| Instruct, context, system prompt templates | not needed: Story Forge builds the chat format and prompt itself; each is listed with the reason |

- Importing again is safe: a file with the same name and content is reported as "already here"
  and never added twice. A card that changed comes in again next to the earlier copy.
- Nothing is ever written into the SillyTavern folder. `secrets.json` (its API keys) is never read,
  and from `settings.json` only the personas, the lorebook selections and the global regex scripts are used. See
  `SECURITY.md`.

## From the command line

```
storyforge doctor             health, plus which programs answer on this PC (text, pictures, voice)
storyforge capabilities       what this version can do, including the setup and import endpoints
storyforge route "set up pictures"
storyforge route "import my sillytavern"
```

`docs/SERVER.md` documents the endpoints (`/api/detect`, `/api/st/find`, `/api/st/scan`,
`/api/st/file`) and their checks.
