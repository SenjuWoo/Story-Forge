// "Bring my SillyTavern" (core/st-import.js) against the fixture folder in tests/fixtures/st-folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

import {
  runStImport, scanStFiles, filesSource, launcherSource, normalizeScan, personasFromSettings, contentHash,
  defaultSelection, normalizeLedger, scanCounts, ST_KINDS
} from '../app/js/core/st-import.js';
import { pngChunk, writePngText, bytesToBase64, utf8Encode } from '../app/js/core/cards-png.js';
import { deepClone } from '../app/js/core/util.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const USER = join(HERE, 'fixtures', 'st-folder', 'data', 'default-user');

function tinyPng() {
  const ihdr = new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
  const idat = new Uint8Array(deflateSync(Buffer.from([0, 255, 255, 255, 255])));
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const JUNIPER = {
  spec: 'chara_card_v3', spec_version: '3.0',
  data: { name: 'Juniper', description: 'A 28-year-old lamplighter who talks to moths.', personality: 'Bright.', scenario: 'The lighthouse stair.', first_mes: 'Mind the ninth step.', mes_example: '', tags: ['fixture'], extensions: {} }
};

/** The fixture folder as a file map (rel -> bytes) plus the generated pictures. */
function fixtureFiles({ backgrounds = true } = {}) {
  const files = new Map();
  const walk = (dir, rel) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const r = rel ? `${rel}/${name}` : name;
      if (statSync(p).isDirectory()) walk(p, r);
      else files.set(r, new Uint8Array(readFileSync(p)));
    }
  };
  walk(USER, '');
  files.set('characters/Juniper.png', writePngText(tinyPng(), 'chara', bytesToBase64(utf8Encode(JSON.stringify(JUNIPER)))));
  files.set('User Avatars/user-default.png', tinyPng());
  if (backgrounds) files.set('backgrounds/harbour at night.png', tinyPng());
  return files;
}

/** A source shaped like launcherSource over the file map; records every read. */
function fakeSource(files) {
  const reads = [];
  const kinds = {};
  for (const k of ST_KINDS) kinds[k] = [];
  for (const [rel, bytes] of files) {
    const parts = rel.split('/');
    if (parts.length === 3 && parts[0] === 'chats') kinds.chats.push({ name: parts[2], size: bytes.length, folder: parts[1], rel: `default-user/${rel}` });
    else if (parts.length === 2 && kinds[parts[0]]) kinds[parts[0]].push({ name: parts[1], size: bytes.length, rel: `default-user/${rel}` });
  }
  for (const k of ST_KINDS) kinds[k].sort((a, b) => a.name.localeCompare(b.name));
  const scan = { root: '', users: ['default-user'], user: 'default-user', settings: files.has('settings.json'), kinds };
  return {
    reads,
    scan,
    source: {
      type: 'fake',
      async scan() { return scan; },
      async read(item) {
        reads.push(item.rel);
        const bytes = files.get(item.rel.replace(/^default-user\//, ''));
        if (!bytes) throw new Error('missing');
        return bytes;
      },
      async personas() {
        reads.push('default-user/settings.json');
        return personasFromSettings(JSON.parse(new TextDecoder().decode(files.get('settings.json'))));
      }
    }
  };
}

/** An in-memory app: projects and presets as a store would keep them (copies, not live objects). */
function fakeSink() {
  const projects = new Map();
  const presets = new Map();
  let assets = 0;
  return {
    projects, presets,
    get assets() { return assets; },
    sink: {
      saveAsset() { assets += 1; return `ast_${assets}`; },
      async savePreset(kind, draft) { const p = { ...deepClone(draft), id: draft.id || `${kind}-${presets.size + 1}` }; presets.set(`${kind}:${p.id}`, p); return p; },
      hasPreset: (kind, id) => presets.has(`${kind}:${id}`),
      async loadProject(id) { return projects.has(id) ? deepClone(projects.get(id)) : null; },
      async saveProject(project) { projects.set(project.id, deepClone(project)); return project; }
    }
  };
}

const chatIo = () => import('../app/js/core/chat-io.js');
const byName = (p, name) => p.codex.filter((e) => e.name === name);
const statuses = (report) => {
  const out = {};
  for (const it of report.items) out[it.status] = (out[it.status] || 0) + 1;
  return out;
};

test('characters library + one world: cards, lorebooks, personas, groups, chats and presets', async () => {
  const { source, reads } = fakeSource(fixtureFiles());
  const app = fakeSink();
  const report = await runStImport({ source, sink: app.sink, loadChatIo: chatIo });
  assert.equal(report.cancelled, false);
  assert.equal(report.shape, 'library');
  assert.deepEqual(report.regexScripts.map((x) => x.id), ['rx-fixture-1', 'rx-fixture-2'], '0.5.0: global regex scripts are handed to the caller');
  assert.equal(report.projects.length, 2, 'one characters library and one world, never a story per character');
  const lib = report.projects.find((x) => x.libraryKind === 'characters');
  const worldRef = report.projects.find((x) => x.libraryKind !== 'characters');
  assert.ok(lib && worldRef, 'report flags the library project');
  const libP = app.projects.get(lib.id);
  const p = app.projects.get(worldRef.id);
  assert.equal(libP.title, 'Characters');
  const mira = byName(libP, 'Mira Vale')[0];
  assert.ok(mira && byName(libP, 'Old Tom').length === 1 && byName(libP, 'Juniper').length === 1, 'three characters in the library');
  assert.ok(byName(libP, 'Juniper')[0].imageAssetId, 'a PNG card keeps its picture');
  assert.equal(byName(p, 'Mira Vale').length, 1, 'the world holds only the playable copy its chats need');
  assert.notEqual(byName(p, 'Mira Vale')[0].id, mira.id, 'the world copy is a copy');
  // Personas: player characters with the persona tag; the default one first (both projects).
  for (const proj of [libP, p]) {
    const personas = proj.codex.filter((e) => e.tags.includes('persona'));
    assert.deepEqual(personas.map((e) => e.name), ['Wren', 'Captain Ash']);
    assert.ok(personas.every((e) => e.fields.isPlayer));
  }
  const personas = p.codex.filter((e) => e.tags.includes('persona'));
  assert.ok(personas[0].imageAssetId, 'the persona avatar comes along');
  assert.match(personas[0].fields.appearance, /courier/);
  // The linked world belongs to Mira in the library; the global one to the world project.
  const harbor = libP.codex.filter((e) => e.sillytavern && e.sillytavern.file === 'Harbor Town.json');
  assert.ok(harbor.length >= 1 && harbor.every((e) => e.lore.scope === 'character' && e.lore.ownerId === mira.id));
  assert.ok(!p.codex.some((e) => e.sillytavern && e.sillytavern.file === 'Harbor Town.json'), 'the linked book stays with the character');
  const global = p.codex.filter((e) => e.sillytavern && e.sillytavern.file === 'Global Lore.json');
  assert.ok(global.length >= 1 && global.every((e) => !e.lore || e.lore.scope !== 'character'));
  // Group with both members and its chat with the group settings (in the world).
  const groups = p.ext.sillytavern.groups;
  assert.equal(groups.length, 1);
  assert.equal(groups[0].memberIds.length, 2);
  assert.equal(p.play.sessions.length, 2);
  const groupChat = p.play.sessions.find((s) => s.group);
  assert.equal(groupChat.group.order, 'natural');
  assert.equal(groupChat.group.selfReply, false);
  assert.ok(groupChat.castIds.length >= 2);
  const solo = p.play.sessions.find((s) => !s.group);
  assert.ok(solo.castIds.includes(byName(p, 'Mira Vale')[0].id), 'the chat knows its character (the world copy)');
  assert.equal(solo.playerId, personas[0].id, 'the chat\'s user is the imported persona');
  // Presets: a prompt stack + sampler from the chat preset, a sampler from the text settings.
  const kinds = [...app.presets.keys()].map((k) => k.split(':')[0]).sort();
  assert.deepEqual(kinds, ['sampler', 'sampler', 'stack']);
  const textgen = [...app.presets.values()].find((x) => x.name === 'Fixture Sampler');
  assert.deepEqual(textgen.params, { temperature: 1.1, top_p: 0.92, top_k: 40, min_p: 0.05, repetition_penalty: 1.08, max_tokens: 300 });
  // Quick Reply sets land in the world's chat quick replies; scripts and hidden ones are named.
  const qr = p.play.quickReplies.chat.map((q) => q.label);
  assert.ok(qr.includes('Lean in') && qr.includes('Go on'));
  assert.ok(libP.play.quickReplies.chat.some((q) => q.label === 'Lean in'), 'chats started from the Characters shelf get them too');
  for (const gone of ['Secret helper', 'Piped', 'Background']) assert.ok(!qr.includes(gone), gone);
  const qrNote = report.items.find((i) => i.kind === 'QuickReplies');
  assert.equal(qrNote.status, 'imported');
  assert.match(qrNote.reason, /2 added.*left out: Secret helper.*Piped.*Background/);
  // Backgrounds are off by default; secrets.json is never read, settings.json only through personas().
  assert.equal(p.codex.filter((e) => e.type === 'location').length, 0);
  assert.ok(!reads.some((r) => /secrets|backgrounds/.test(r)));
  assert.equal(reads.filter((r) => r.endsWith('settings.json')).length, 1);
  assert.equal(statuses(report).failed, undefined, JSON.stringify(report.items.filter((i) => i.status === 'failed')));
});

test('re-import of the same folder is "already here" and adds nothing', async () => {
  const files = fixtureFiles();
  const app = fakeSink();
  const first = await runStImport({ source: fakeSource(files).source, sink: app.sink, loadChatIo: chatIo });
  const before = new Map([...app.projects.values()].map((p) => [p.id, deepClone(p)]));
  const presetCount = app.presets.size;
  const assets = app.assets;
  const second = await runStImport({ source: fakeSource(files).source, sink: app.sink, ledger: first.ledger, loadChatIo: chatIo });
  assert.equal(second.projects.length, before.size);
  for (const ref of second.projects) {
    const prior = before.get(ref.id);
    assert.ok(prior && !ref.isNew, `${ref.title} found again`);
    const after = app.projects.get(ref.id);
    assert.equal(after.codex.length, prior.codex.length, `${ref.title} codex unchanged`);
    assert.equal(after.play.sessions.length, prior.play.sessions.length, `${ref.title} sessions unchanged`);
  }
  const world = [...app.projects.values()].find((p) => (p.ext.sillytavern.groups || []).length);
  assert.equal(world.ext.sillytavern.groups.length, 1);
  assert.equal(app.presets.size, presetCount);
  assert.equal(world.play.quickReplies.chat.filter((q) => q.label === 'Lean in').length, 1, 'quick replies not added twice');
  assert.equal(second.items.find((i) => i.kind === 'QuickReplies').status, 'already');
  assert.equal(app.assets, assets, 'no picture saved twice');
  const s = statuses(second);
  assert.equal(s.imported, undefined, JSON.stringify(second.items.filter((i) => i.status === 'imported')));
  assert.ok(s.already >= 10);
});

test('a changed card comes in again next to the earlier copy', async () => {
  const files = fixtureFiles();
  const app = fakeSink();
  const first = await runStImport({ source: fakeSource(files).source, sink: app.sink, loadChatIo: chatIo });
  const card = JSON.parse(new TextDecoder().decode(files.get('characters/Old Tom.json')));
  card.description = `${card.description} He has a new boat.`;
  files.set('characters/Old Tom.json', new TextEncoder().encode(JSON.stringify(card)));
  const second = await runStImport({ source: fakeSource(files).source, sink: app.sink, ledger: first.ledger, loadChatIo: chatIo });
  const tom = second.items.find((i) => i.file === 'Old Tom.json');
  assert.equal(tom.status, 'imported');
  assert.match(tom.reason, /earlier copy/);
});

test('the old per-character shape lands in the characters library, never in stories', async () => {
  const { source } = fakeSource(fixtureFiles());
  const app = fakeSink();
  const report = await runStImport({ source, sink: app.sink, shape: 'per-character', loadChatIo: chatIo });
  assert.equal(report.projects.length, 2, 'library + world only');
  const projects = [...app.projects.values()];
  const lib = projects.find((p) => p.ext.libraryKind === 'characters');
  const world = projects.find((p) => p.ext.libraryKind !== 'characters');
  assert.ok(lib && world);
  assert.ok(!projects.some((p) => p.title === 'Mira Vale' || p.title === 'Old Tom'), 'no story named after a character');
  assert.ok(byName(lib, 'Mira Vale')[0] && byName(lib, 'Old Tom').length === 1 && byName(lib, 'Juniper').length === 1);
  assert.ok(lib.codex.some((e) => e.sillytavern && e.sillytavern.file === 'Harbor Town.json'), 'the linked book stays with its character');
  assert.ok(!world.codex.some((e) => e.sillytavern && e.sillytavern.file === 'Harbor Town.json'));
  assert.ok(world.codex.some((e) => e.sillytavern && e.sillytavern.file === 'Global Lore.json'), 'the world has the global book');
  assert.ok(lib.codex.some((e) => e.name === 'Wren' && e.fields.isPlayer), 'the library has the persona');
  assert.equal(world.play.sessions.length, 2, 'solo and group chats play in the world');
  assert.equal(world.ext.sillytavern.groups[0].memberIds.length, 2);
  // Second run: every project found again, nothing new.
  const again = await runStImport({ source: fakeSource(fixtureFiles()).source, sink: app.sink, shape: 'per-character', ledger: report.ledger, loadChatIo: chatIo });
  assert.equal(again.projects.length, 2);
  assert.equal(again.projects.filter((p) => p.isNew).length, 0);
  assert.equal(statuses(again).imported, undefined);
});

test('without chat-io the chats are listed as not imported yet', async () => {
  const { source } = fakeSource(fixtureFiles());
  const app = fakeSink();
  const report = await runStImport({ source, sink: app.sink, loadChatIo: async () => null });
  assert.equal(report.chatsNotImported, 2);
  assert.equal(report.items.filter((i) => i.status === 'not-imported-yet').length, 2);
  assert.equal([...app.projects.values()][0].play.sessions.length, 0);
  assert.equal(report.counts.chats.notYet, 1);
});

test('backgrounds become places with a gallery picture only when ticked', async () => {
  const { source } = fakeSource(fixtureFiles());
  const app = fakeSink();
  const report = await runStImport({ source, sink: app.sink, selection: { ...defaultSelection(), backgrounds: true }, loadChatIo: chatIo });
  const p = app.projects.get(report.projects.find((x) => x.libraryKind !== 'characters').id);
  const place = p.codex.find((e) => e.type === 'location');
  assert.equal(place.name, 'harbour at night');
  assert.ok(place.imageAssetId);
  assert.deepEqual(p.gallery.find((g) => g.assetId === place.imageAssetId).link, { type: 'location', id: place.id });
});

test('cancel stops between files and keeps what came over', async () => {
  const { source, reads } = fakeSource(fixtureFiles());
  const app = fakeSink();
  const ctl = new AbortController();
  const report = await runStImport({
    source, sink: app.sink, signal: ctl.signal, loadChatIo: chatIo,
    onProgress: ({ done }) => { if (done === 3) ctl.abort(); }
  });
  assert.equal(report.cancelled, true);
  const total = fakeSource(fixtureFiles()).scan;
  assert.ok(reads.length < Object.values(total.kinds).reduce((n, l) => n + l.length, 0));
});

test('progress counts every file once', async () => {
  const { source } = fakeSource(fixtureFiles());
  const seen = [];
  await runStImport({ source, sink: fakeSink().sink, loadChatIo: chatIo, onProgress: (p) => seen.push(p) });
  const last = seen[seen.length - 1];
  assert.equal(last.done, last.total);
  assert.ok(seen.every((p, i) => p.done === i + 1));
});

test('dropped files go through the same core (folder drop and loose files)', async () => {
  const files = fixtureFiles();
  const dropped = [...files].map(([rel, bytes]) => ({
    name: rel.split('/').pop(), size: bytes.length, webkitRelativePath: `SillyTavern/data/default-user/${rel}`,
    arrayBuffer: async () => bytes.slice().buffer, text: async () => new TextDecoder().decode(bytes)
  }));
  // A whole picked SillyTavern folder also holds the app itself: never read, never sorted in.
  let touched = 0;
  const noise = ['SillyTavern/node_modules/pkg/package.json', 'SillyTavern/node_modules/x/characters/a.png', 'SillyTavern/public/img/logo.png', 'SillyTavern/default/content/settings.json']
    .map((p) => ({ name: p.split('/').pop(), size: 1, webkitRelativePath: p, arrayBuffer: async () => { touched += 1; return new ArrayBuffer(0); } }));
  const scan = await scanStFiles([...dropped, ...noise]);
  assert.equal(touched, 0, 'no file outside the SillyTavern data folders is read');
  assert.equal(scan.kinds.characters.length, 3);
  assert.equal(scan.kinds.chats.length, 1);
  assert.equal(scan.kinds.chats[0].folder, 'Mira Vale');
  assert.equal(scan.settings, true);
  assert.ok(!Object.values(scan.kinds).flat().some((f) => f.name === 'secrets.json'));
  const app = fakeSink();
  const report = await runStImport({ source: filesSource(scan), scan, sink: app.sink, loadChatIo: chatIo });
  const p = app.projects.get(report.projects.find((x) => x.libraryKind !== 'characters').id);
  const lib = app.projects.get(report.projects.find((x) => x.libraryKind === 'characters').id);
  assert.ok(lib.codex.some((e) => e.name === 'Mira Vale'), 'characters from the dropped folder land in the library');
  assert.ok(p.codex.some((e) => e.name === 'Wren'), 'personas from a dropped settings.json');
  assert.equal(p.play.sessions.length, 2);

  // Loose files without folders: sorted by extension and a look at their keys.
  const loose = ['worlds/Harbor Town.json', 'OpenAI Settings/Fixture Preset.json', 'groups/1700000000000.json', 'characters/Old Tom.json', 'TextGen Settings/Fixture Sampler.json']
    .map((rel) => ({ name: rel.split('/').pop(), size: 1, arrayBuffer: async () => files.get(rel).slice().buffer }));
  const s2 = await scanStFiles(loose);
  assert.deepEqual(['worlds', 'OpenAI Settings', 'groups', 'characters', 'TextGen Settings'].map((k) => s2.kinds[k].length), [1, 1, 1, 1, 1]);
});

test('settings.json: only personas, world selections and regex scripts survive the projection', () => {
  const raw = JSON.parse(readFileSync(join(USER, 'settings.json'), 'utf8'));
  const p = personasFromSettings(raw);
  const text = JSON.stringify(p);
  assert.ok(!/fixture-value|api_key|custom_css|main_api|fixture-regex-extra/.test(text));
  assert.deepEqual(Object.keys(p).sort(), ['default_persona', 'persona_descriptions', 'personas', 'regex', 'world_info']);
  assert.equal(p.regex.length, 2);
  assert.equal(p.personas['user-second.png'], 'Captain Ash');
  assert.deepEqual(p.world_info.globalSelect, ['Global Lore']);
  assert.ok(existsSync(join(USER, 'secrets.json')), 'the decoy is in the fixture');
});

test('launcher source: scan and file reads through the read-only endpoints', async () => {
  const calls = [];
  const serverScan = {
    root: 'X', users: [{ name: 'default-user', settings: true, kinds: {
      characters: { count: 1, files: [{ name: 'Old Tom.json', size: 10 }] },
      chats: { count: 1, folders: [{ name: 'Old Tom', files: [{ name: 'a.jsonl', size: 3 }] }] }
    } }]
  };
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.startsWith('api/st/scan')) return new Response(JSON.stringify(serverScan), { status: 200 });
    if (url.includes('settings.json')) return new Response(JSON.stringify({ personas: { 'a.png': 'Wren' }, persona_descriptions: {}, default_persona: 'a.png', world_info: { globalSelect: [], charLore: [] }, api_key_x: 'no' }));
    return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
  };
  const src = launcherSource({ fetchImpl, path: '/srv/ST folder' });
  const scan = await src.scan();
  assert.equal(scan.kinds.characters[0].rel, 'default-user/characters/Old Tom.json');
  assert.equal(scan.kinds.chats[0].rel, 'default-user/chats/Old Tom/a.jsonl');
  assert.equal(scan.kinds.chats[0].folder, 'Old Tom');
  assert.deepEqual([...(await src.read(scan.kinds.characters[0]))], [1, 2, 3]);
  const personas = await src.personas(scan);
  assert.equal(personas.personas['a.png'], 'Wren');
  assert.ok(!('api_key_x' in personas));
  assert.equal(calls[0], 'api/st/scan?path=%2Fsrv%2FST%20folder');
  assert.ok(calls[1].includes('rel=default-user%2Fcharacters%2FOld%20Tom.json'));
  // An error answer becomes a plain message.
  const bad = launcherSource({ fetchImpl: async () => new Response(JSON.stringify({ message: 'that folder does not exist' }), { status: 404 }), path: '/srv/nope' });
  await assert.rejects(bad.scan(), /does not exist/);
});

test('helpers: hash, ledger, counts, scan normalising', () => {
  assert.equal(contentHash(new Uint8Array([1, 2, 3])), contentHash(new Uint8Array([1, 2, 3])));
  assert.notEqual(contentHash(new Uint8Array([1, 2, 3])), contentHash(new Uint8Array([1, 2, 4])));
  assert.deepEqual(normalizeLedger(null).projects, { world: null, charsLibrary: null, chars: {}, groups: {} });
  assert.equal(normalizeLedger(null).id, 'sillytavern-imports');
  const empty = normalizeScan({}, 'x');
  assert.equal(empty.user, '');
  assert.equal(scanCounts(empty, { personas: { a: 'b' } }).personas, 1);
});
