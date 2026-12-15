// Consistency: what the documents promise exists, and a character is asked for the same way in
// every picture.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STARTERS, EXPRESSIONS, IMAGE_PROFILES, ART_STYLES, IMAGE_FRAMES } from '../app/js/data/index.js';
import { projectFromStarter } from '../app/js/core/forge.js';
import { characterImageRequest, expressionImageRequest, seedFor, composePrompt } from '../app/js/core/images-prompts.js';
import { IMAGE_PROVIDERS, imageCaps, detectImageProfile } from '../app/js/core/images-providers.js';
import { panelImageRequest, normalizePage } from '../app/js/core/manga.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

// ---------- documents ----------

const DOCS = ['README.md', 'AGENTS.md', 'SECURITY.md', 'DECISIONS.md', 'CHANGELOG.md', ...fs.readdirSync(path.join(root, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)];

test('every local link and picture in the documents exists', () => {
  for (const doc of DOCS) {
    const text = read(doc);
    const targets = [
      ...[...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]),
      ...[...text.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1])
    ];
    for (const t of targets) {
      // An absolute link to this repository on GitHub (how the shipped README reaches docs/) names a real file.
      const own = /^https:\/\/(?:github\.com\/SenjuWoo\/Story-Forge\/blob\/main|raw\.githubusercontent\.com\/SenjuWoo\/Story-Forge\/main)\/([^#?]+)/.exec(t);
      if (own) { assert.ok(fs.existsSync(path.join(root, own[1])), `${doc} links to ${t}, which does not exist`); continue; }
      if (/^(https?:|mailto:|#|data:)/.test(t) || /[<>{}*$`'\s]/.test(t) || !/[./]/.test(t)) continue; // not a file link
      const file = t.split('#')[0];
      if (!file) continue;
      // Relative to the document, or (HTML samples in the UI guides) to the app folder.
      const found = fs.existsSync(path.join(root, path.dirname(doc), file)) || fs.existsSync(path.join(root, 'app', file));
      assert.ok(found, `${doc} links to ${t}, which does not exist`);
    }
  }
});

test('README: every picture has alt text that describes it, and every anchor in the menu exists', () => {
  const text = read('README.md');
  const imgs = [...text.matchAll(/<img\s+[^>]*>/g)].map((m) => m[0]);
  assert.ok(imgs.length >= 8, 'the README shows the product');
  for (const tag of imgs) {
    const alt = /alt="([^"]*)"/.exec(tag);
    assert.ok(alt, `no alt text: ${tag.slice(0, 80)}`);
    if (/docs\/presentation\//.test(tag)) assert.ok(alt[1].length >= 60, `alt text too thin to stand in for the picture: ${alt[1]}`);
  }
  const anchors = new Set([...text.matchAll(/^#{1,3}\s+(.+)$/gm)].map((m) => m[1].trim().toLowerCase().replace(/[^\w\s-]/g, '').replace(/\s+/g, '-')));
  for (const m of text.matchAll(/href="#([^"]+)"/g)) assert.ok(anchors.has(m[1]), `menu link #${m[1]} has no heading`);
});

test('README: the commands it lists are commands the launcher has', () => {
  const text = read('README.md');
  const server = read('server/storyforge.py');
  const listed = [...text.matchAll(/^\| `storyforge ([a-z]+)/gm)].map((m) => m[1]);
  assert.ok(listed.length >= 5);
  for (const name of listed) assert.match(server, new RegExp(`['"]${name}['"]`), `README lists "storyforge ${name}"`);
  assert.match(server, /--version/);
  assert.match(server, /--json/);
});

test('README and the image guide name every picture route the app has, and no other', () => {
  const names = IMAGE_PROVIDERS.filter((p) => p.id !== 'none').map((p) => p.name.split(' / ')[0]);
  for (const doc of ['README.md', 'docs/IMAGES.md']) {
    const text = read(doc);
    for (const n of names) assert.ok(text.includes(n), `${doc} does not mention the ${n} route`);
  }
  const table = /\| Pictures \|[\s\S]*?\n\n/.exec(read('README.md'))[0];
  const rows = table.split('\n').filter((l) => /^\| [A-Z]/.test(l) && !l.startsWith('| Pictures')).map((l) => l.split('|')[1].trim().split(' / ')[0]);
  assert.deepEqual(rows.slice().sort(), names.slice().sort());
  // "Paints from a portrait" in the table matches what the code can do.
  for (const l of table.split('\n').filter((x) => /^\| [A-Z]/.test(x) && !x.startsWith('| Pictures'))) {
    const cells = l.split('|').map((c) => c.trim());
    const p = IMAGE_PROVIDERS.find((x) => x.name.split(' / ')[0] === cells[1].split(' / ')[0]);
    assert.equal(/^yes/.test(cells[3]), imageCaps(p.id).img2img, `${p.name}: paints from a portrait`);
    assert.equal(/cut-out/.test(cells[3]), imageCaps(p.id).cutout, `${p.name}: cut-out sprites`);
  }
});

test('the changelog, the version file and the app agree on the version', () => {
  const version = read('VERSION').trim();
  assert.ok(read('CHANGELOG.md').split(/\r?\n/).includes(`## ${version}`), 'the changelog has a heading for this version');
  assert.ok(read('app/js/version.js').includes(`'${version}'`));
  assert.equal(JSON.parse(read('package.json')).version, version);
});

test('no machine path, drive letter or private detail in anything a stranger reads', () => {
  const files = [...DOCS, 'uabs-companion.json', 'app/js/data/starter-art.js', 'tools/build_release.py', 'tools/bump.py'];
  for (const f of files) {
    const text = read(f);
    assert.doesNotMatch(text, /\b[A-Z]:[\\/](?:Users|Backup|Program Files)/, `${f} holds a machine path`);
    assert.doesNotMatch(text, /AppData[\\/]|\\Users\\[a-z]/i, `${f} holds a home folder`);
    assert.doesNotMatch(text, /@gmail\.com|@outlook\.com/i, `${f} holds an email address`);
  }
});

// ---------- the same character in every picture ----------

test('a character is asked for with the same seed and the same visual tags in every picture', () => {
  for (const starter of STARTERS) {
    const project = projectFromStarter(starter);
    for (const entry of project.codex.filter((e) => e.type === 'character')) {
      entry.imageAssetId = `ast_${entry.id}`;
      const visual = entry.fields.visual;
      assert.ok(visual, `${entry.name} has visual tags`);
      const portrait = characterImageRequest(project, null, entry, { frame: 'portrait' });
      assert.equal(portrait.seed, seedFor(entry.id));
      assert.ok(portrait.prompt.includes(visual), `${entry.name}: the portrait carries the visual tags verbatim`);
      for (const ex of EXPRESSIONS) {
        for (const dialect of ['natural', 'tags']) {
          const req = expressionImageRequest(project, null, entry, ex.id, { dialect });
          assert.equal(req.seed, portrait.seed, `${entry.name} ${ex.id}: same seed as the portrait`);
          assert.ok(req.prompt.includes(visual), `${entry.name} ${ex.id} (${dialect}): visual tags verbatim`);
          assert.deepEqual(req.init && req.init.assetId, entry.imageAssetId, `${entry.name} ${ex.id}: painted from the portrait`);
          assert.equal(req.cutout, true, 'sprites ask for a cut-out');
          assert.ok(req.prompt.includes(dialect === 'tags' ? ex.booru.split(',')[0] : ex.tags.split(',')[0]), `${ex.id} is in the prompt`);
          if (dialect === 'tags') assert.ok(req.prompt.startsWith(visual), 'in the tags dialect the character comes first');
          // Recomposing in the other dialect (what generateImage does for the provider) keeps the look.
          assert.ok(composePrompt(req.parts, dialect === 'tags' ? 'natural' : 'tags').includes(visual));
        }
      }
      // Two characters never share a seed.
      for (const other of project.codex.filter((e) => e.type === 'character' && e !== entry)) assert.notEqual(seedFor(other.id), seedFor(entry.id));
    }
  }
});

test('every panel of a manga page that names a character carries that character\'s look', () => {
  const project = projectFromStarter(STARTERS[0]);
  const [a, b] = project.codex.filter((e) => e.type === 'character');
  const page = normalizePage(project, { layout: 'three-tier', panels: [
    { visual: `${a.name} at the bar`, bubbles: [] },
    { visual: 'a glass on the counter', bubbles: [{ kind: 'speech', speaker: a.name, text: 'Sit.' }] },
    { visual: `${a.name} and ${b.name} by the fire`, bubbles: [] }
  ] });
  const reqs = page.panels.map((pn) => panelImageRequest(project, null, page, pn));
  for (const r of reqs) assert.ok(r.prompt.includes(a.fields.visual));
  assert.ok(reqs[2].prompt.includes(b.fields.visual));
  assert.equal(new Set(reqs.map((r) => r.seed)).size, 3, 'each panel has its own seed');
  assert.equal(new Set(reqs.map((r) => r.negative)).size, 1);
});

test('expressions, profiles, frames and art styles are complete for both prompt dialects', () => {
  for (const ex of EXPRESSIONS) assert.ok(ex.tags && ex.booru, `${ex.id} has sentence and tag forms`);
  for (const p of IMAGE_PROFILES) {
    assert.ok(['natural', 'tags'].includes(p.dialect), p.id);
    assert.ok(Array.isArray(p.family), p.id);
    for (const word of p.detect || []) assert.equal(detectImageProfile(`model-${word}-v1`).id, p.id, `"${word}" selects ${p.id}`);
  }
  for (const [id, fr] of Object.entries(IMAGE_FRAMES)) {
    assert.ok(fr.prompt && fr.width % 16 === 0 && fr.height % 16 === 0, `${id} frame`);
  }
  for (const s of ART_STYLES) assert.ok(s.prompt, `${s.id} has a prompt`);
});
