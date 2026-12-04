# Macros

Every prompt text Story Forge sends goes through one expander, `app/js/core/macros.js`
(re-exported as `renderMacros` / `expandMacros` from `core/util.js`). It understands the
SillyTavern 1.19 macro set, so text pasted from a SillyTavern card, preset or lorebook works as
written. Macros work in prompt-stack blocks, slot headings, task instructions, your own directive,
codex entries, lore, card fields (system prompt, post-history instructions, character note,
greetings) and recall labels. Recalled story text and chat history are sent as written.

## Rules

- `{{name}}` is replaced once. A value that itself contains `{{...}}` is not expanded again.
- Values the app fills come first, then the built-in macros below. Task variables (for example a
  simulation task's `{{time}}` or `{{scenario}}`) therefore win over a built-in of the same name.
- Names are matched exactly, then case-insensitively, then through the SillyTavern aliases
  (`{{charDescription}}` = `{{description}}`, `{{charJailbreak}}` = `{{charInstruction}}`...).
- Macros nest and resolve inside-out: `{{random::{{user}}::{{char}}}}`.
- An unknown macro stays exactly as written.
- `{{// a comment}}` is removed before anything runs. As in SillyTavern, a comment ends at the
  first `}}`.
- Arguments use `::` (`{{setvar::mood::calm}}`). The older forms `{{random:a,b}}`, `{{roll:2d6}}`
  and `{{datetimeformat YYYY}}` work too.

## Names and story

| Macro | Value |
|---|---|
| `{{user}}`, `{{player}}` | The reader's name (played character, else persona name, else "You"). |
| `{{char}}` | The character: the lead of a chat or scene; inside a character sheet, that character. |
| `{{group}}`, `{{groupNotMuted}}` | Every character in the scene, comma separated. |
| `{{notChar}}` | Everyone in the scene except `{{char}}`, the reader included. |
| `{{persona}}` | Who the reader plays (persona text or the played character's sheet). |
| `{{title}}`, `{{world}}`, `{{language}}` | Story title, world name, writing language. |
| `{{model}}` | The model id of the request. |
| `{{input}}` | The reader's input for this turn (empty when the task has none). |
| `{{authorsNote}}`, `{{charAuthorsNote}}` | In Play replies: the note for this chat and the speaking character's own note (docs/CHAT.md), whether or not they are due this turn (empty when unset). Outside Play replies they are unknown and stay as written. |
| `{{lastMessage}}`, `{{lastUserMessage}}`, `{{lastCharMessage}}`, `{{lastMessageId}}` | From the history being sent. |
| `{{lastSwipeId}}`, `{{currentSwipeId}}` | In a chat: how many versions the last message has, and which one is shown (1-based). |
| `{{allChatRange}}` | In a chat: `0-N` over every message; empty for an empty chat. |
| `{{firstIncludedMessageId}}` | In a chat: the first message not folded into the summary. `{{firstDisplayedMessageId}}` is `0`. |
| `{{lastGenerationType}}` | `normal`, or what the caller passes (`swipe`, `regenerate`, `continue`, `impersonate`, `quiet`). |
| `{{isMobile}}`, `{{hasExtension::name}}` | Always `false`: Story Forge has no mobile layout switch and no SillyTavern extensions. |
| `{{maxPrompt}}`, `{{maxContext}}`, `{{maxResponse}}` | Prompt budget, context size and reply size in tokens. |

## Character card

These read the lead character (`{{char}}`).

| Macro | Value |
|---|---|
| `{{description}}` | The card description (Story Forge's fields as labelled lines). |
| `{{personality}}`, `{{scenario}}` | Card personality and scenario. |
| `{{charPrompt}}` | The card's own system prompt. |
| `{{charInstruction}}` | The card's post-history instructions. |
| `{{charDepthPrompt}}` | The card's character note (depth prompt). |
| `{{charCreatorNotes}}` | Creator notes. |
| `{{charFirstMessage}}` | First message. |
| `{{charVersion}}`, `{{version}}` | Card version. |
| `{{mesExamples}}` | Example dialogue, each block after a `<START>` line. |
| `{{mesExamplesRaw}}` | Example dialogue without the `<START>` lines. |
| `{{original}}` | Inside a card's system prompt: the stack text it replaces. Inside post-history instructions: the closing instruction it replaces. |

## Text

| Macro | Result |
|---|---|
| `{{newline}}`, `{{newline::2}}` | One or N line breaks. |
| `{{space}}`, `{{space::3}}` | One or N spaces. |
| `{{trim}}` | Removes the line breaks around it. |
| `{{noop}}` | Nothing. |
| `{{reverse::text}}` | The text reversed. |

## Chance

| Macro | Result |
|---|---|
| `{{random::a::b::c}}`, `{{random:a,b,c}}` | One item, new each time. |
| `{{pick::a::b::c}}` | One item, stable for the same chat and the same place in the text. |
| `{{roll::2d6+1}}`, `{{roll::20}}` | Dice total (`20` means `1d20`). |

## Time

| Macro | Result |
|---|---|
| `{{time}}`, `{{date}}`, `{{weekday}}` | `3:04 PM`, `March 7, 2026`, `Saturday`. |
| `{{isotime}}`, `{{isodate}}` | `15:04`, `2026-03-07`. |
| `{{time_UTC+2}}` | The time at that UTC offset. |
| `{{datetimeformat DD.MM.YYYY [at] HH:mm}}` | moment.js-style format: `YYYY YY MMMM MMM MM M Do DD D dddd ddd dd d HH H hh h mm m ss s A a`, `[literal]`. |
| `{{idleDuration}}` | Time since the reader's last message ("3 hours"). |
| `{{timeDiff::a::b}}` | "in a day" / "2 hours ago" between two dates. |

## Variables

Local variables belong to the chat (or to the story outside a chat); global variables belong to
the project. They are kept after a turn that succeeds.

| Macro | Effect |
|---|---|
| `{{setvar::name::value}}`, `{{getvar::name}}` | Set, read. |
| `{{addvar::name::n}}` | Add a number, append text, or push onto a JSON list. |
| `{{incvar::name}}`, `{{decvar::name}}` | Plus or minus one; returns the new value. |
| `{{hasvar::name}}`, `{{deletevar::name}}` | `true`/`false`; remove. |
| `{{setvarkey::name::key::value}}`, `{{getvarkey::name::key}}` | One key of a JSON object, or one index of a JSON list (a number). Setting a missing variable makes a list for a number key, an object otherwise. Aliases `setvarindex`, `getvarindex`. |
| `{{setglobalvar::...}}` and the rest with `global` | The same on the project store. |

## Conditions

```
{{if .mood}}They are {{getvar::mood}}.{{else}}Nobody knows how they feel.{{/if}}
{{if !$night}}Daylight.{{/if}}
{{if::{{user}}::Hello {{user}}.::Hello.}}
```

The condition is a value name (`user`), a local variable (`.name`), a global variable (`$name`)
or plain text; `!` negates it. Empty, `false`, `off` and `0` are false. Blocks nest.

## Prompt helpers

| Macro | Effect |
|---|---|
| `{{banned "word"}}` | Adds the word to the request's banned list (shown in the context inspector). |
| `{{outlet::name}}` | The text of every lore entry placed in that outlet. |

## Not carried over

`{{systemPrompt}}` (SillyTavern's instruct-mode system prompt) has no counterpart: Story Forge has
no instruct templates, and the first text block of the prompt stack is the system prompt. Inside a
card's system prompt use `{{original}}` for it. An unknown macro stays as written, so such text is
visible in the context inspector rather than silently dropped.
