# Voices

Story Forge reads aloud with a voice per character and a narrator voice. It can use the browser's
own voices or a local speech server, and the faces on screen move their mouths with the sound. A
microphone button turns speech into text where the browser can do that.

| File | Role |
|---|---|
| `app/js/core/voice.js` | DOM-free: settings, who gets which voice, splitting a reply, sentence queues, speech server requests |
| `app/js/ui/voice.js` | Browser side: `app.speak`, levels for talking portraits, `micButton` |
| `app/js/data/voices.js` | Data: known servers, voice names, defaults, language tags, preview lines |
| `app/js/ui/settings-ui.js` | Settings > Interface > Voices (`voicesSection`) |
| `tests/voice.test.js` | `node --test` suite |

## Settings > Voices

- **Read aloud** turns narration on (`settings.ui.tts`; narration and visual novel lines are read).
- **Voices from**: *This browser* (speechSynthesis, nothing to install) or *A voice server*.
- **Voice server**: address, kind, model, key, **Find voice servers** (asks the usual local ports),
  **Test** (speaks one line and reports the size of the answer). The key is stored with the other keys.
- **Narrator** voice, with Preview and Stop.
- **Who reads a reply**: *Narrator reads the rest* (quoted dialogue in the speaker's voice, the rest
  in the narrator's) or *One voice per message* (the whole message in the speaker's voice).
- **Speed**.
- **Character voices**: one row per character of the open story. *Automatic* gives each character a
  voice that fits their pronouns and is not used by another character while there are enough
  voices. Choosing a voice stores it on the character.
- **Speech input**: the microphone button to try, or a sentence saying why the browser cannot.

## Speech servers

Any server with an OpenAI-compatible speech endpoint works (`POST {base}/v1/audio/speech` with
`{ model, voice, input, response_format[, speed][, instructions] }`). xtts-api-server has its own
routes (`POST /tts_to_audio/` with `{ text, speaker_wav, language }`). **Find** asks these ports with
read-only GETs on their voice lists:

| Server | Address | Kind | Status |
|---|---|---|---|
| Kokoro-FastAPI | `http://127.0.0.1:8880` | openai | unverified |
| AllTalk TTS | `http://127.0.0.1:7851` | openai | unverified |
| XTTS API server | `http://127.0.0.1:8020` | xtts | unverified |

*Unverified* means the routes come from each project's documentation and the app's tests use fake
servers. None of these servers had been run against this version when it shipped. A server that
cannot list its voices is offered the six OpenAI voice names.

Local servers rarely send CORS headers, so under the launcher a loopback address goes through
`/api/proxy` (turn this off per server with `useProxy: false`). A direct call that fails with a
network error is tried once more through the proxy. When the server fails while reading, a toast
says so once and the browser voice reads the rest.

## Reading aloud

`app.speak(text, opts)` builds a plan with `speechPlan`: with an `entry` and the *narrator* split,
`splitSpeakers` cuts the text into narration and quoted dialogue (straight and curly double quotes,
guillemets, corner brackets; nested quotes stay inside, `*actions*` are narration). Each piece is cut
into a sentence queue (the first sentence alone, so speech starts quickly). Server audio is fetched
one sentence ahead while the current one plays. A newer `speak`, `app.stopSpeaking()` or the signal
stops it.

```js
app.speak(text, {
  entry,             // the speaking character; quoted dialogue takes their voice
  split: '',         // '' = the setting, 'one' = all of it in the entry's voice, 'narrator'
  voice, rate,       // older callers: a browser voice name and speed for the narrator
  onStart, onEnd,    // onEnd(finished: boolean)
  onLevel,           // 0..1: AnalyserNode RMS on server audio (~30 Hz), word boundaries on browser voices
  signal
}); // -> Promise<boolean>: true when it finished, false when stopped or nothing can speak
```

Also on the app: `app.stopSpeaking()`, `app.listVoices(engine)` (`[{ id, name, lang, gender }]`),
`app.refreshServerVoices()`, `app.findVoiceServers()`, `app.speechSettings()`.

`voiceFor(app, entry)` returns `{ engine, voiceId, rate, pitch, style, auto }`: the character's own
choice, else the automatic one (`assignVoices` over the story's characters, the story's language
first, the narrator's voice used last). `voiceFor(app, null)` is the narrator.

## Mouths follow the voice

A talking portrait (`docs/LIVING.md`, "Talking portraits") takes the level from `onLevel` through
`setLevel(v)`. A streaming reply calls `pulse(text)`, which gives a syllable rhythm for as long as
the text would take to say. `setSpeaking(true)` gives the rhythm with no audio. The visual novel
reads each line in the speaker's voice when Read aloud is on, and the bust's mouth follows it.

## Speech input

`micButton(app, { onText, onPartial, lang, label, class })` returns `{ el, start, stop, listening,
destroy }`. Tap to start and tap again to stop, or hold it down and let go (push to talk). Enter and
Space toggle it. The language is the story's, else the browser's. The button is hidden when the
browser has no SpeechRecognition (Firefox), and `speechInputNote()` says why in plain words. Chrome
and Edge send the audio to their own speech service; the app sends it nowhere itself.

## Data shapes

```js
// character entry
entry.fields.speechVoice = { engine: ''|'browser'|'server', voiceId, rate, pitch, style }
// '' engine = the app's engine; '' voiceId = automatic. Absent = all automatic.

settings.speech = {
  engine: 'browser'|'server', split: 'narrator'|'one', rate,
  narrator: { engine, voiceId, rate, pitch, style },
  mic: 'toggle'|'hold'
}
settings.speechProviders = { server: { kind: 'openai'|'xtts', baseUrl, model, format, useProxy } }
// key: the key store, id 'speech-server' (localStorage storyforge.key.speech-server)
```

`normSpeech` and `normSpeechProviders` run in `migrateSettings`, so a missing or broken block becomes
the defaults and a key placed in the settings by mistake is dropped. `fields.voice` stays what it
was: prose about how a character sounds, used in prompts. The speech key never enters settings,
projects, exports or logs.

## Not done

- No voice cloning, no model download, no bundled voices.
- Browser voices differ by system. Edge has the most natural voices on Windows.
