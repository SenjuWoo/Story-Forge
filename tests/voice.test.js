// Voices (core/voice.js): the speaker splitter and the sentence queue, automatic voice assignment
// (stable, distinct, by pronouns), voiceFor and the narrator, the reading plan, the speech server
// request shape (OpenAI-compatible and XTTS) through the launcher proxy, voice lists and the
// read-only server probe, and keys that never reach saved settings.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  splitSpeakers, sentenceQueue, speechChunks, assignVoices, pronounGender, voiceGender, voiceFor, narratorVoice, setCharacterVoice,
  speechPlan, speechRequest, synthesize, listServerVoices, findVoiceServers, parseVoiceList, normSpeech, normSpeechProviders, languageTag,
  SPEECH_KEY_ID
} from '../app/js/core/voice.js';
import { newAppSettings } from '../app/js/core/schema.js';
import { saveSettings, getKey, setKey } from '../app/js/core/settings.js';
import { speechChunks as fromApp } from '../app/js/ui/app.js';
import { VOICE_SERVERS, OPENAI_VOICES } from '../app/js/data/voices.js';

const char = (id, name, pronouns = '', extra = {}) => ({ id, type: 'character', name, fields: { pronouns, ...extra } });
const fakeApp = ({ speech = {}, ui = {}, codex = [], voices = [], language = '' } = {}) => {
  const project = { codex, settings: { language } };
  return {
    settings: { speech: normSpeech(speech), ui },
    project: { peek: () => project },
    listVoices: () => voices
  };
};
const BROWSER = [
  { id: 'Microsoft Aria Online (Natural) - English (United States)', name: 'Microsoft Aria Online (Natural) - English (United States)', lang: 'en-US' },
  { id: 'Microsoft Guy Online (Natural) - English (United States)', name: 'Microsoft Guy Online (Natural) - English (United States)', lang: 'en-US' },
  { id: 'Microsoft Jenny Online (Natural) - English (United States)', name: 'Microsoft Jenny Online (Natural) - English (United States)', lang: 'en-US' },
  { id: 'Microsoft Davis Online (Natural) - English (United States)', name: 'Microsoft Davis Online (Natural) - English (United States)', lang: 'en-US' },
  { id: 'Google Deutsch', name: 'Google Deutsch', lang: 'de-DE' }
];

// ---------- splitter and queue ----------

test('splitSpeakers: straight and curly quotes, asterisk actions, nested quotes, unclosed quotes', () => {
  assert.deepEqual(splitSpeakers('She smiled. "Come in," she said. "The kettle is on."'), [
    { kind: 'narration', text: 'She smiled.' },
    { kind: 'dialogue', text: 'Come in,' },
    { kind: 'narration', text: 'she said.' },
    { kind: 'dialogue', text: 'The kettle is on.' }
  ]);
  assert.deepEqual(splitSpeakers('*leans closer* “You heard him say ‘never’, didn’t you?” *grins*'), [
    { kind: 'narration', text: 'leans closer' },
    { kind: 'dialogue', text: 'You heard him say ‘never’, didn’t you?' },
    { kind: 'narration', text: 'grins' }
  ]);
  assert.deepEqual(splitSpeakers('He wrote: «Stay» and left.'), [
    { kind: 'narration', text: 'He wrote:' }, { kind: 'dialogue', text: 'Stay' }, { kind: 'narration', text: 'and left.' }
  ]);
  assert.deepEqual(splitSpeakers('"Wait — don\'t go'), [{ kind: 'dialogue', text: 'Wait — don\'t go' }], 'unclosed runs to the end');
  assert.deepEqual(splitSpeakers('"Hi." "Hello."'), [{ kind: 'dialogue', text: 'Hi. Hello.' }], 'adjacent dialogue joined, punctuation-only gaps dropped');
  assert.deepEqual(splitSpeakers(''), []);
});

test('splitSpeakers: the WooJuice chat format reads bare speech as dialogue', () => {
  const reply = [
    '*She grips the door handle, then stops.*',
    'I—uh—didn\'t say that! Your "expert" opinion?',
    '(He definitely heard me.)',
    '',
    '> Be there soon.',
    '',
    'VC: Hey, can you hear me?',
    '*Her hand falls.*'
  ].join('\n');
  assert.deepEqual(splitSpeakers(reply), [
    { kind: 'narration', text: 'She grips the door handle, then stops.' },
    { kind: 'dialogue', text: 'I—uh—didn\'t say that! Your "expert" opinion?' },
    { kind: 'narration', text: '(He definitely heard me.) Be there soon.' },
    { kind: 'dialogue', text: 'Hey, can you hear me?' },
    { kind: 'narration', text: 'Her hand falls.' }
  ]);
  assert.deepEqual(splitSpeakers('*leans in* "Quoted speech stays classic." *grins*').map((p) => p.kind), ['narration', 'dialogue', 'narration']);
  // classic prose with an italic word, a leading action or an italic thought stays classic
  assert.deepEqual(splitSpeakers('She was *really* angry. "Go," she said. The door slammed.'), [
    { kind: 'narration', text: 'She was really angry.' }, { kind: 'dialogue', text: 'Go,' }, { kind: 'narration', text: 'she said. The door slammed.' }
  ]);
  assert.deepEqual(splitSpeakers('*She smiled.* He said, "Hello there."').map((p) => p.kind), ['narration', 'dialogue']);
  assert.deepEqual(splitSpeakers('He walked in. "Hi," he said. *Not again,* he thought.').map((p) => p.kind), ['narration', 'dialogue', 'narration']);
  assert.deepEqual(splitSpeakers('*She smiled.*\n"I told you this would happen, didn\'t I?"').map((p) => p.kind), ['narration', 'dialogue'], 'a quoted sentence keeps it classic');
});

test('sentenceQueue: the first sentence alone so playback starts quickly, the rest joined', () => {
  const q = sentenceQueue('One. Two is here! Three? *Four* follows.');
  assert.equal(q[0], 'One.');
  assert.equal(q[1], 'Two is here! Three? Four follows.');
  assert.deepEqual(sentenceQueue('   '), []);
  const long = Array.from({ length: 30 }, (_, i) => `Sentence number ${i} is here.`).join(' ');
  assert.ok(sentenceQueue(long).every((c) => c.length <= 220));
  assert.equal(fromApp, speechChunks, 'app.js re-exports the same speechChunks');
});

// ---------- voices ----------

test('pronounGender and voiceGender: pronouns and voice names', () => {
  assert.equal(pronounGender(char('a', 'A', 'she/her')), 'female');
  assert.equal(pronounGender(char('b', 'B', 'he/him')), 'male');
  assert.equal(pronounGender(char('c', 'C', 'they/them')), '');
  assert.equal(voiceGender({ id: 'af_bella' }), 'female');
  assert.equal(voiceGender({ id: 'am_adam' }), 'male');
  assert.equal(voiceGender(BROWSER[0]), 'female');
  assert.equal(voiceGender(BROWSER[1]), 'male');
  assert.equal(voiceGender({ id: 'alloy' }), '');
});

test('assignVoices: distinct while there are enough, by pronouns, stable when characters are added', () => {
  const voices = BROWSER.slice(0, 4);
  const cast = [char('c1', 'Ines', 'she/her'), char('c2', 'Oswin', 'he/him'), char('c3', 'Edda', 'she/her')];
  const a = assignVoices(cast, voices, { lang: 'en' });
  assert.equal(new Set(a.values()).size, 3, 'distinct');
  assert.equal(voiceGender(voices.find((v) => v.id === a.get('c1'))), 'female');
  assert.equal(voiceGender(voices.find((v) => v.id === a.get('c2'))), 'male');
  const b = assignVoices([...cast, char('c4', 'Dex', 'he/him')], voices, { lang: 'en' });
  for (const id of ['c1', 'c2', 'c3']) assert.equal(b.get(id), a.get(id), `${id} keeps its voice`);
  assert.deepEqual(assignVoices(cast, voices, { lang: 'en' }), a, 'deterministic');
  // The story's language first; the narrator's voice last.
  const de = assignVoices([char('x', 'X')], BROWSER, { lang: 'de' });
  assert.equal(de.get('x'), 'Google Deutsch');
  const ex = assignVoices([char('y', 'Y', 'she/her')], voices, { exclude: [voices[0].id, voices[2].id] });
  assert.ok(![voices[0].id, voices[2].id].includes(ex.get('y')));
  assert.equal(assignVoices(cast, []).size, 0);
});

test('voiceFor: own choice first, else automatic; the narrator for null; Settings engine and speed', () => {
  const ines = char('c1', 'Ines', 'she/her');
  const oswin = char('c2', 'Oswin', 'he/him', { speechVoice: { voiceId: 'am_adam', engine: 'server', rate: 1.2 } });
  const app = fakeApp({ speech: { engine: 'browser', rate: 0.9, narrator: { voiceId: BROWSER[3].id } }, codex: [ines, oswin], voices: BROWSER.slice(0, 4) });
  const v = voiceFor(app, ines);
  assert.equal(v.engine, 'browser');
  assert.equal(v.auto, true);
  assert.ok(v.voiceId && v.voiceId !== BROWSER[3].id, 'automatic, not the narrator');
  assert.equal(v.rate, 0.9, 'Settings speed');
  assert.deepEqual(voiceFor(app, ines), v, 'stable');
  const o = voiceFor(app, oswin);
  assert.deepEqual([o.engine, o.voiceId, o.rate, o.auto], ['server', 'am_adam', 1.2, false]);
  const n = voiceFor(app, null);
  assert.equal(n.voiceId, BROWSER[3].id);
  assert.deepEqual(n, { ...narratorVoice(app), auto: false });
  // Older settings: the narrator falls back to ui.ttsVoice.
  assert.equal(narratorVoice(fakeApp({ ui: { ttsVoice: 'Old Voice' } })).voiceId, 'Old Voice');
  // setCharacterVoice stores and clears.
  const e = char('c9', 'Nine');
  setCharacterVoice(e, { voiceId: 'nova' });
  assert.equal(e.fields.speechVoice.voiceId, 'nova');
  setCharacterVoice(e, null);
  assert.equal(e.fields.speechVoice, undefined);
});

test('speechPlan: quoted lines in the character voice, the rest in the narrator; one voice per message; split override', () => {
  const ines = char('c1', 'Ines', 'she/her', { speechVoice: { voiceId: 'af_bella' } });
  const app = fakeApp({ speech: { narrator: { voiceId: 'bm_george' } }, codex: [ines] });
  const text = 'She looked up. "You came back." Then nothing.';
  const plan = speechPlan(app, text, { entry: ines });
  assert.deepEqual(plan.map((p) => [p.kind, p.voice.voiceId, p.text]), [
    ['narration', 'bm_george', 'She looked up.'], ['dialogue', 'af_bella', 'You came back.'], ['narration', 'bm_george', 'Then nothing.']
  ]);
  const one = speechPlan(fakeApp({ speech: { split: 'one', narrator: { voiceId: 'bm_george' } }, codex: [ines] }), text, { entry: ines });
  assert.ok(one.every((p) => p.voice.voiceId === 'af_bella'));
  assert.ok(speechPlan(app, text, { entry: ines, split: 'one' }).every((p) => p.voice.voiceId === 'af_bella'), 'per-call override');
  assert.ok(speechPlan(app, text).every((p) => p.voice.voiceId === 'bm_george'), 'no entry: the narrator');
});

// ---------- speech servers ----------

test('speechRequest: OpenAI-compatible and XTTS request shapes', () => {
  const o = speechRequest({ kind: 'openai', baseUrl: 'http://127.0.0.1:8880/', model: 'kokoro' }, { text: 'Hello.', voice: 'af_bella', speed: 1.25, style: 'warm, low', key: 'sk-1' });
  assert.equal(o.url, 'http://127.0.0.1:8880/v1/audio/speech');
  assert.equal(o.init.method, 'POST');
  assert.equal(o.init.headers.Authorization, 'Bearer sk-1');
  assert.deepEqual(JSON.parse(o.init.body), { model: 'kokoro', voice: 'af_bella', input: 'Hello.', response_format: 'mp3', speed: 1.25, instructions: 'warm, low' });
  const plain = JSON.parse(speechRequest({ kind: 'openai', baseUrl: 'http://x:1' }, { text: 'Hi' }).init.body);
  assert.equal(plain.speed, undefined, 'speed 1 is left out');
  assert.equal(speechRequest({ baseUrl: 'http://x:1' }, { text: 'Hi' }).init.headers.Authorization, undefined, 'no key, no header');
  const x = speechRequest({ kind: 'xtts', baseUrl: 'http://127.0.0.1:8020' }, { text: 'Hallo.', voice: 'female_01', language: 'de-DE' });
  assert.equal(x.url, 'http://127.0.0.1:8020/tts_to_audio/');
  assert.deepEqual(JSON.parse(x.init.body), { text: 'Hallo.', speaker_wav: 'female_01', language: 'de' });
});

test('synthesize: a local server goes through the launcher proxy; errors carry the status', async () => {
  const calls = [];
  const env = {
    proxyBase: '/api/proxy', key: 'sk-9',
    fetchImpl: async (url, init) => { calls.push({ url, init }); return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'audio/mpeg' } }); }
  };
  const out = await synthesize(env, { kind: 'openai', baseUrl: 'http://127.0.0.1:8880', model: 'kokoro' }, { text: 'One.', voice: 'af_bella' });
  assert.equal(calls[0].url, '/api/proxy/http/127.0.0.1:8880/v1/audio/speech');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer sk-9');
  assert.equal(out.mime, 'audio/mpeg');
  assert.equal(out.bytes.byteLength, 3);
  const direct = [];
  await synthesize({ fetchImpl: async (url) => { direct.push(url); return new Response(new Uint8Array([1]), { status: 200 }); } }, { baseUrl: 'http://127.0.0.1:8880' }, { text: 'x' });
  assert.equal(direct[0], 'http://127.0.0.1:8880/v1/audio/speech', 'no launcher: direct');
  await assert.rejects(synthesize({ fetchImpl: async () => new Response('no such voice', { status: 400 }) }, { baseUrl: 'http://h:1' }, { text: 'x' }), (e) => e.status === 400 && /no such voice/.test(e.message));
});

test('listServerVoices and parseVoiceList: the server list, else the OpenAI names; XTTS speakers', async () => {
  assert.deepEqual(parseVoiceList({ voices: ['a', 'b', 'a'] }), ['a', 'b']);
  assert.deepEqual(parseVoiceList({ data: [{ id: 'x' }, { name: 'y' }] }), ['x', 'y']);
  assert.deepEqual(parseVoiceList([{ voice_id: 'z' }]), ['z']);
  assert.deepEqual(parseVoiceList(null), []);
  const kokoro = { fetchImpl: async (url) => (String(url).endsWith('/v1/audio/voices') ? Response.json({ voices: ['af_bella', 'am_adam'] }) : new Response('', { status: 404 })) };
  assert.deepEqual(await listServerVoices(kokoro, { baseUrl: 'http://127.0.0.1:8880' }), { voices: ['af_bella', 'am_adam'], listed: true });
  const silent = { fetchImpl: async () => new Response('', { status: 404 }) };
  assert.deepEqual(await listServerVoices(silent, { baseUrl: 'http://127.0.0.1:7851' }), { voices: OPENAI_VOICES, listed: false });
  const xtts = { fetchImpl: async (url) => (String(url).endsWith('/speakers_list') ? Response.json(['female_01', 'male_02']) : new Response('', { status: 404 })) };
  assert.deepEqual(await listServerVoices(xtts, { kind: 'xtts', baseUrl: 'http://127.0.0.1:8020' }), { voices: ['female_01', 'male_02'], listed: true });
});

test('findVoiceServers: read-only GETs on the known ports; only servers that answer are listed', async () => {
  const seen = [];
  const env = {
    fetchImpl: async (url, init = {}) => {
      seen.push({ url: String(url), method: init.method || 'GET' });
      if (String(url).startsWith('http://127.0.0.1:8880/v1/audio/voices')) return Response.json({ voices: ['af_bella'] });
      throw new TypeError('fetch failed');
    }
  };
  const found = await findVoiceServers(env);
  assert.equal(found.length, 1);
  assert.equal(found[0].id, 'kokoro');
  assert.deepEqual(found[0].voices, ['af_bella']);
  assert.ok(seen.every((c) => c.method === 'GET'), 'never POST');
  assert.ok(VOICE_SERVERS.every((s) => s.verified === false), 'shipped as unverified');
});

test('keys: the speech server key lives in the key store, never in settings or what is saved', async () => {
  const clean = normSpeechProviders({ server: { baseUrl: 'http://127.0.0.1:8880/', apiKey: 'sk-SECRET', key: 'k', token: 't' } });
  assert.deepEqual(Object.keys(clean.server).sort(), ['baseUrl', 'format', 'kind', 'model', 'useProxy']);
  assert.equal(clean.server.baseUrl, 'http://127.0.0.1:8880');
  const s = newAppSettings({ speechProviders: { server: { baseUrl: 'http://h:1', apiKey: 'sk-SECRET' } } });
  assert.equal(JSON.stringify(s).includes('sk-SECRET'), false);
  assert.equal(s.speech.engine, 'browser', 'defaults');
  const doc = await saveSettings(null, { speechProviders: { server: { baseUrl: 'http://h:1', token: 'sk-SECRET' } } });
  assert.equal(JSON.stringify(doc).includes('sk-SECRET'), false);
  const mem = new Map();
  const storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  setKey(SPEECH_KEY_ID, 'sk-voice', storage);
  assert.equal(getKey(SPEECH_KEY_ID, storage), 'sk-voice');
  assert.deepEqual([...mem.keys()], ['storyforge.key.speech-server']);
});

test('languageTag: story language names and tags', () => {
  assert.equal(languageTag('English'), 'en-US');
  assert.equal(languageTag('de-DE'), 'de-DE');
  assert.equal(languageTag(''), '');
  assert.equal(languageTag('Klingon'), '');
});
