# Chat and group chat

Play is where you talk with the story's characters: one at a time, a whole group, or an adventure
run by a narrator. This page explains how it works and where each SillyTavern feature lives.
The contract is SPEC 6.20; the functions are in `docs/API.md` (play.js, chat-io.js).

## Start a chat

- **From Chats** (the speech bubble on the rail, `#/chats`): every chat in every world, newest
  first, with its last line; tap one to go straight back in. Below it, everyone you can chat
  with: search by name, line, world or tag, filter by tag, star favourites (a SillyTavern card's
  own favourite counts, and the star travels back out with the card). Tapping a character picks
  up the newest one-on-one chat with them, as SillyTavern does; their menu has "New chat with ...".
  New chat, Group chat, Import a card and Bring my SillyTavern are one button each.
- **From a character**: the Codex sheet's "New chat with ..." (or the entry menu's "New chat")
  opens Play with that character straight away. It opens with their first message; their
  alternate greetings are the other swipes. No model call is needed to begin.
- **From Home**: a story card's menu has "New chat with ..." with the story's characters.
- **From Play**: "New" asks for the mode (Chat or Adventure), who is in it, the place, who you are
  (yourself, a saved persona or a codex character), how a group takes turns, and whether it is a
  **temporary** chat (not saved until you press Keep it).
- **From a SillyTavern chat file**: the upload button in the Chats panel imports a `.jsonl`.
  Names that match codex characters become members; other speakers keep their name.

## A group

Every member answers in their own message, with their own face. Who answers is the **turn
order** (Chat settings, or the chip next to the faces):

| Order | Who answers |
| --- | --- |
| Natural | Whoever you address or name; otherwise each member by their talkativeness. When the scene goes on without you, never the same one twice in a row unless "Same one twice in a row" is on. |
| In turn | Everyone, one after another, in the order of the list. Drag faces to change it. |
| Random | One member at random. |
| I choose | Nobody until you tap a face. |
| Director | One quick model call picks who speaks next, or lets the scene wait for you. Falls back to Natural. |

Tapping a face always makes that member speak now, in every order, muted or not. Right-click a
face for mute, order and leaving. Per member: **talkativeness** (0 to 100; a card's own value is
used until you change it) and **mute** (a muted member only answers when tapped).

**Keep talking without me** (auto-play) lets the members carry on after a reply, with a pause
between lines and a cap on how many replies come before it waits for you. Typing anything pauses
it; "Let me speak" stops it.

**What each reply sees**: every member's sheet with the speaker first, or only the speaker's. A
reply that starts speaking as someone else is cut back to the speaker's own line, and the model is
stopped when it starts writing another person's line.

In a chat the **narrator** can join as a member (off by default); in an adventure the narrator
always runs the scene. Members can join and leave mid-chat; a newcomer may say hello with their
greeting.

## Every message

On every message: swipe between versions (on the last version of a reply, the right arrow writes
another), write another version (regenerate) anywhere, keep writing (continue), edit (saved as a
new version, the old text stays one swipe away), delete this message or this and everything
after, branch (a new chat up to here, linked to this one), checkpoint (a named point; going back
to it makes a branch, so nothing is lost), hide from the model (it stays on screen, dimmed, and is
not sent), copy, read aloud, illustrate, and **Why this reply** (exactly what the model saw for that
reply: system text, history, lore, cast, what was cut).

Changing a message in the middle (a new version, an edit, a swipe) marks the later messages
"written before an earlier message changed". They stay as they are until you dismiss the mark.

**Write for me** (the wand by the input) drafts your next line in your voice. Nothing is sent.

Each message shows when it was written (hover for the date and the model). A reasoning model's
thoughts are kept with each version and shown folded above the reply; Settings > Chat sets them to
folded, open or hidden and turns the times off. Under the input, the token meter estimates what you
are typing and shows the size of the prompt the latest reply was written from against its budget.

## Second opinion

After each reply, once the chat is idle, a second opinion reads it in the background. It never
blocks the chat and never changes a reply. Quick checks run with no model: an assistant refusing,
apologising or lecturing; a scene softened (fade to black, a skipped act); your actions or lines
written for you (talking to you is fine); speech in quotation marks in a chat whose format speaks
bare; a reply cut off; a phrase repeated from a recent reply; stock phrases. Explicit sex, violence
and dark material are never flagged.

With a second-opinion model set (Settings > Models > Second opinion; setup picks the Backroom
forge's advisor when it is running, and never your writer), the model also reads the reply against
the speaker's sheet and the recent chat: out of character, contradictions, the format. Every note it
gives must quote the reply word for word, or it is dropped. The Backroom forge's own preset (its
system preamble and logit-bias words) leads each of those calls, and thinking is turned off.

A badge in the message head shows the result: `2 notes` (red: serious, amber: small), `ok`, or
`not read` when the model did not answer in time (Settings > Chat sets the limit). Its sheet lists
each note with its quote, **Fix with notes** writes the reply again through the writer as a new
version (the explicitness kept), and **Start the Backroom forge** appears when it is not running.
Settings > Chat > Second opinion: **Off**, **Show problems** (the default) or **Fix automatically**
(a serious note on the last reply writes it again once, by itself; that new version is only
flagged). Settings > Models > Local forges shows the forge's two servers and starts either one: the
second opinion and the picture reader share the graphics card, so starting one stops the other.

## Notes

- **Note for this chat** (author's note): a standing reminder for the writer. Where it goes (near
  the end, n messages back, or with the instructions), how often (every n of your turns, 0 =
  never), and who says it (an instruction, you, or the character).
- **A character's own note**: follows that character into every chat, only while they speak.
- `{{authorsNote}}` and `{{charAuthorsNote}}` read them anywhere macros work.

## Personas

Saved "who I am" profiles: name, a few lines about you, a picture, and optionally a Codex entry
with more. Use one per chat, or lock one to a character ("always be this persona with them").
Personas travel with the project export. You can also play as a codex character.

## Quick replies and commands

The row above the input sends a line with one tap (or fills it in). Edit it with the pencil; each
kind of session (chat, adventure) has its own set, and `{{char}}`, `{{user}}` and other macros
work. A text starting with `/` runs a command.

A SillyTavern Quick Reply set comes in with the folder import (see `docs/SETUP.md`): plain lines
and single commands join the chat set (the world's and the Characters shelf's); multi-step STscript entries are listed as left out.

Type `/` for the list. An unknown command says so and sends nothing.

| Command | Does |
| --- | --- |
| `/continue` | The scene goes on without you. |
| `/regenerate` | Write the last reply again. |
| `/swipe next \| prev` | Another version of the last reply. |
| `/fix` | Fix the last reply's format, words unchanged (a new version). |
| `/rewrite` | Rewrite the last reply: same facts, positions and clothes, the format fixed, richer senses (a new version). |
| `/check` | Check the chat against the sheets: contradictions, forgotten objects, clothes, fluids and injuries, secrets said too freely, player actions the model invented. Changes nothing. |
| `/ooc <question>` | Ask out of character; one short OOC answer, then the scene resumes. |
| `/call [on \| off]` | Voice call: replies are spoken words only (WooJuice SPEECH). |
| `/as <name> <text>` | Say something as a member. |
| `/sys <text>` | Add narration as written. |
| `/note <text>` | Set the note for this chat (empty clears it). |
| `/hide [n]`, `/unhide [n]` | Hide the last message (or the last n) from the model; show them again. |
| `/del [n]` | Delete the last message (or the last n). |
| `/addswipe <text>`, `/delswipe` | Add a version to the last reply as written; delete the version shown. |
| `/impersonate` | Write your next line for you, into the box (not sent). |
| `/sendas <name> <text>` | Same as `/as`. |
| `/comment <text>` | A note in the chat that the model never sees. |
| `/renamechat <name>` | Rename this chat. |
| `/tokens [text]` | Estimate the tokens of a text, or of this chat. |
| `/branch`, `/checkpoint <name>` | Branch from the end; name this point. |
| `/persona <name>` | Be a saved persona or a codex character. |
| `/member add \| remove \| mute \| unmute <name>` | Change who is in the chat. |
| `/go <place>` | Move the scene. |
| `/time <hh:mm \| +2h \| +30m>` | Set the time or move it on. |
| `/roll <dice>` | Roll dice (`2d6+1`); the result goes into the chat. |
| `/imagine <what>` | Paint this moment or what you describe. |
| `/outfit <name> <outfit>` | What someone wears in this chat (pictures follow it). |
| `/setvar <name> <value>`, `/getvar <name>` | Chat variables (`{{getvar::name}}`). |
| `/help` | The list. |

## Regex scripts

Find-and-replace rules, as SillyTavern's Regex extension has them. A script finds text with a
regular expression (`/pattern/flags`, or plain text) and replaces it; `$1`, `$<name>` and
`{{match}}` paste what was found, and macros such as `{{char}}` and `{{user}}` work.

- **Runs on**: what you send, replies, reasoning, lore entries, slash-command text.
- **What it changes**: the text itself (when it is sent or written, and when you edit it if "Also
  when a message is edited" is on), **only what is shown**, or **only what the model sees**.
- **From depth / to depth**: how far back it reaches (0 is the newest message).
- **Macros in Find**: no, raw, or escaped (so a name with a dot matches only that name).
- **Trim**: strings removed from what `$1` pastes.

Where they live, in the order they run: Settings > Chat (every world), the world's own (Chat
settings), the chat's prompt stack (Presets; SillyTavern's preset scope) and the speaking
character's card (Chat settings, under the character). A stack's or a card's scripts came from
someone else, so they run only after you switch on "Let these scripts run". The box under each
script tries it on a sample as you type. Import and export use SillyTavern's own files.


- **Faces**: each reply gets an expression from its words (or, if you switch it on, from one tiny
  model call); the character's sprite for that expression shows wherever their face is. A face
  speaks (its mouth moves when it has talk frames) while its reply streams or is read aloud.
- **Layouts**: Messages, or **Stage**: the scene picture behind, the members as sprites in front,
  one line at a time in a text box. Tap (or Space) to go on, Left to step back.
- **The scene follows the story**: when a reply names a place from the Codex, the background moves
  there, with a line to undo it. `/go` moves it by hand.
- **Pictures on their own**: when the scene moves (the default), every few replies, or off; a scene with no picture yet gets one after the next reply. Never blocks the
  chat; a failure stays quiet.
- **Read aloud**: each character in their own voice (Settings > Voices).
- Typing indicator, streaming, and the soundscape for the place.

## Presets

Chats run on the WooJuice V12.1 preset (Presets > Stacks > WooJuice chat): the main prompt writes
one character's next reply from their perspective only, never the player's, and the Format Lock
after the history keeps every reply in one format:

- `*narration and actions*` in single asterisks, shown in italics;
- bare spoken words, no quotation marks; em dashes for pauses, a single `~` for moans;
- `(inner thoughts)` in parentheses, which no one in the scene hears;
- `VC:` at the start of a line spoken over a phone, radio or call;
- `> written words` (texts, notes, signs), one `>` per line, shown as a note card.

Read aloud follows the format: bare speech is read in the character's voice, narration, thoughts
and notes in the narrator's. A voice call (`/call`) switches the chat to WooJuice SPEECH: spoken
words only, nothing a voice could not carry. The adult-scene writing comes from the content rating
(Unbound by default), so the rating picker still decides. "Enhance definitions" is in the stack,
off by default. Each message's menu has Fix the format and Rewrite; `/check` and `/ooc` are the
other WooJuice tools. Adventures run on the game master stack (WooJuice adapted to a narrator and a
game table), writing on the Story preset. Every block is editable in Presets.

Each mode has its own preset set (Bible > "Presets by mode", 0.4.4; RPG, living-world and
visual-novel lanes added in 0.4.6): the chat stack, chat
sampler and chat style are independent of the writing stack, sampler and prose style, adventures
have their own three, RPG mode has its own three (its game master stack by default), the living
world has its stack, sampler and style for its scenes and direction, visual novels have their own
sampler for their script calls, and a voice call can carry its own sampler. Anything left unset follows the
writing pick, and the stacks fall back to their built-ins (WooJuice chat, game master, RPG game
master, living world, WooJuice speech). The chat style speaks only when its slot is switched on in the chat stack (Presets), so a
default chat carries no prose-style block at all.

## Personas (who you are)

A persona is who you are in a chat: a name, a few lines about you, an optional picture, and
optionally a Codex entry with the full sheet. Make more in Play: the Personas button (the user
icon in the toolbar, or the Personas command) opens the list — **New persona** adds one, and
"Save who I am here" saves the identity typed into a chat's own setup. Each persona can be
locked to a character ("Always with …") so new chats with them start as that persona, and a
persona can point at a Codex character for the long version of who you are. Personas live in
the world (story) they were made in. Separately, any Codex character can be marked **Player
character** on its sheet — that is how SillyTavern personas arrive, as full characters you
play. In a new chat's setup you can also just type a name and a line for that one chat without
saving anything.

## Coming from SillyTavern

| SillyTavern | Story Forge |
| --- | --- |
| Character chat | Play > New > Chat, or "New chat with ..." on a character |
| Group chat | A chat with more than one member |
| Natural / List / Pooled / Manual order | Natural / In turn / Random / I choose (plus Director) |
| Talkativeness | Per member in Chat settings (the card's value is the default) |
| Mute (disable) a group member | Mute (right-click a face) |
| Auto-mode | Keep talking without me |
| Allow self responses | Same one twice in a row |
| Join / swap character cards | Everyone's sheet / Only the speaker's |
| Swipes, alternate greetings | Swipes; greetings are the opening's swipes |
| Edit, delete, delete-to-here | Edit (as a new version), delete, delete this and everything after |
| Continue, impersonate | Keep writing, Write for me |
| Hide message (ghost) | Hide from the model |
| Branch, checkpoint | Branch from here, Checkpoint here |
| Prompt itemization | Why this reply |
| Reasoning blocks (auto-parse, collapsed) | Thoughts, folded / open / hidden; kept per swipe, carried in chat files |
| Message timestamps, model name | The time in each message head, the model on hover |
| Token counter | The meter under the input |
| (no SillyTavern equivalent) | Second opinion: quick checks plus the Backroom model, a badge per reply, Fix with notes |
| Author's note, character author's note | Note for this chat, the character's own note |
| Personas, persona lock | Personas (lock to a character) |
| Quick replies, Quick Reply sets | Quick replies (per chat kind); ST sets import, scripts left out |
| STscript slash commands | The slash commands above (a fixed set, no scripting) |
| Regex extension (global, preset, scoped scripts) | Regex scripts: Settings > Chat, the world, the stack, the card |
| Expressions / classify | Faces from the words, optional model call |
| Visual novel mode | Stage layout |
| Background follows chat | The scene follows the story (with undo) |
| Chat files (.jsonl) | Import in the Chats panel; "Save as a SillyTavern chat" exports one |
| Chat search, rename, pin | Chats panel: search every chat, rename, pin, duplicate, delete |
| Custom CSS (User Settings) | Settings > Interface > Custom CSS, applied after every built-in sheet; `?nocss=1` starts without it |
| Character list: search, favourites, tags, recent chats | Chats on the rail (`#/chats`): every chat in every world, characters with search, tag filter and stars; one tap resumes the last chat |

Exported files keep swipes, hidden messages (`is_system`), narration, the note and the group
members, plus Story Forge's own fields under `extra.storyforge` and `chat_metadata.storyforge`, so
a chat read back is the same chat.
