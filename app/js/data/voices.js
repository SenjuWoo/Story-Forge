// Voices (0.3.0, core/voice.js, ui/voice.js, docs/VOICE.md). Plain data.

// Local speech servers the app knows by their usual port. kind 'openai' = an OpenAI-compatible
// speech endpoint (POST {base}/v1/audio/speech, voices from {base}/v1/audio/voices or /v1/voices);
// kind 'xtts' = xtts-api-server's own routes (POST /tts_to_audio/, GET /speakers_list).
// verified: false = from the project's documentation, not from a run against a server here.
export const VOICE_SERVERS = [
  { id: 'kokoro', name: 'Kokoro-FastAPI', kind: 'openai', baseUrl: 'http://127.0.0.1:8880', model: 'kokoro', voice: 'af_bella', verified: false },
  { id: 'alltalk', name: 'AllTalk TTS', kind: 'openai', baseUrl: 'http://127.0.0.1:7851', model: 'tts-1', voice: 'nova', verified: false },
  { id: 'xtts', name: 'XTTS API server', kind: 'xtts', baseUrl: 'http://127.0.0.1:8020', model: '', voice: '', verified: false }
];

// Voice names an OpenAI-compatible server is asked for when it cannot list its own.
export const OPENAI_VOICES = ['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer'];

// Words in a voice name that say how it sounds (whole words, or a name prefix ending in '_' such as
// Kokoro's af_ / am_). Used only to give she/he characters a fitting voice automatically.
export const VOICE_GENDER_WORDS = {
  female: ['female', 'woman', 'girl', 'aria', 'jenny', 'zira', 'samantha', 'sonia', 'libby', 'michelle', 'emma', 'ava', 'ana',
    'natasha', 'clara', 'sara', 'susan', 'hazel', 'heera', 'catherine', 'karen', 'moira', 'tessa', 'fiona', 'victoria', 'allison',
    'jane', 'nancy', 'amber', 'ashley', 'cora', 'elizabeth', 'monica', 'nova', 'shimmer', 'coral', 'sage', 'af_', 'bf_', 'ef_', 'ff_', 'hf_', 'if_', 'jf_', 'pf_', 'zf_'],
  male: ['male', 'man', 'boy', 'david', 'guy', 'mark', 'ryan', 'george', 'james', 'william', 'christopher', 'eric', 'roger', 'steffan',
    'thomas', 'daniel', 'alex', 'fred', 'oliver', 'arthur', 'davis', 'andrew', 'brian', 'tony', 'jason', 'brandon', 'onyx', 'echo', 'fable', 'ash', 'ballad', 'am_', 'bm_', 'em_', 'hm_', 'im_',
    'jm_', 'pm_', 'zm_']
};

// Speech defaults (settings.speech). engine: 'browser' (speechSynthesis) or 'server' (the speech
// server in settings.speechProviders.server). split: 'narrator' = quoted dialogue in the speaker's
// voice and the rest in the narrator's; 'one' = the whole message in one voice.
export const SPEECH_DEFAULTS = {
  engine: 'browser', split: 'narrator', rate: 1,
  narrator: { engine: '', voiceId: '', rate: 1, pitch: 1 },
  mic: 'toggle'
};

// The speech server entry (settings.speechProviders.server). The key is never here: it lives with
// the other keys under `storyforge.key.speech-server`.
export const SPEECH_SERVER_DEFAULTS = { kind: 'openai', baseUrl: '', model: '', format: 'mp3', useProxy: true };

// Story language names (project.settings.language) to speech language tags, for speech input and for
// preferring voices of the story's language.
export const LANGUAGE_CODES = {
  english: 'en-US', german: 'de-DE', deutsch: 'de-DE', french: 'fr-FR', 'français': 'fr-FR', spanish: 'es-ES', 'español': 'es-ES',
  italian: 'it-IT', portuguese: 'pt-BR', dutch: 'nl-NL', polish: 'pl-PL', russian: 'ru-RU', ukrainian: 'uk-UA', czech: 'cs-CZ',
  swedish: 'sv-SE', norwegian: 'nb-NO', danish: 'da-DK', finnish: 'fi-FI', turkish: 'tr-TR', greek: 'el-GR', japanese: 'ja-JP',
  chinese: 'zh-CN', korean: 'ko-KR', hindi: 'hi-IN', arabic: 'ar-SA', hebrew: 'he-IL', indonesian: 'id-ID', vietnamese: 'vi-VN', thai: 'th-TH'
};

// Lines the Settings screen reads to preview a voice.
export const VOICE_LINES = {
  preview: 'The tide came in under the lighthouse, and the lamp, dark for eleven years, flickered once.',
  character: '"You came back," she said. "I told them you would."',
  mixed: 'The door creaked open. "Who is there?" she whispered, and nobody answered.'
};
