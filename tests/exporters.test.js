import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as exp from '../app/js/core/exporters.js';
import {
  storyToMarkdown, storyToText, storyToHtml, projectToJson, projectFromJson, zipStore, makeEpub, makeCbz, ExportError
} from '../app/js/core/exporters.js';
import { newProject, newChapter, newBlock, newEntry, SchemaError } from '../app/js/core/schema.js';
import { crc32, utf8Decode, utf8Encode } from '../app/js/core/cards.js';
import { VERSION } from '../app/js/version.js';

test('exports the frozen names', () => {
  for (const n of ['storyToMarkdown', 'storyToText', 'storyToHtml', 'projectToJson', 'projectFromJson', 'zipStore', 'makeEpub', 'makeCbz']) {
    assert.equal(typeof exp[n], 'function', n);
  }
});

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';

function sample() {
  return newProject({
    title: 'The <Harbor> & "Bell"',
    logline: 'A smuggler returns home.',
    coverAssetId: 'cover1',
    settings: { language: 'Japanese' },
    codex: [newEntry('character', { name: 'Mara', summary: 'Captain.', fields: { age: '34', personality: 'Bold' } }), newEntry('lore', { name: 'Bell', body: 'Rings thrice.' })],
    story: {
      chapters: [
        newChapter({ title: 'Arrival', blocks: [newBlock('prose', 'Rain fell on *Lantern Row*.\n\nShe said: "<run> & hide".'), newBlock('note', 'secret note'), newBlock('image', 'The harbor', { assetId: 'img1' })] }),
        newChapter({ title: '', blocks: [newBlock('direction', 'tense'), newBlock('prose', '夜が来た。🙂')] })
      ]
    }
  });
}

/** Minimal zip reader (central directory) used to inspect our own archives. */
function readZip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = bytes.length - 22;
  assert.equal(dv.getUint32(eocd, true), 0x06054b50, 'EOCD signature');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = [];
  for (let i = 0; i < count; i++) {
    assert.equal(dv.getUint32(p, true), 0x02014b50);
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const size = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = utf8Decode(bytes.subarray(p + 46, p + 46 + nameLen));
    assert.equal(dv.getUint32(local, true), 0x04034b50);
    const lNameLen = dv.getUint16(local + 26, true);
    const lExtra = dv.getUint16(local + 28, true);
    const flags = dv.getUint16(local + 6, true);
    const start = local + 30 + lNameLen + lExtra;
    const data = bytes.subarray(start, start + size);
    assert.equal(crc32(data), crc, `crc of ${name}`);
    out.push({ name, method, data, local, flags, extra: lExtra, text: () => utf8Decode(data) });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function python(code, input) {
  const r = spawnSync('python', ['-I', '-c', code], { input, maxBuffer: 64 * 1024 * 1024 });
  if (r.error && r.error.code === 'ENOENT') return null;
  return r;
}

test('storyToMarkdown with and without codex', () => {
  const p = sample();
  const md = storyToMarkdown(p);
  assert.match(md, /^# The <Harbor> & "Bell"\n\n\*A smuggler returns home\.\*\n\n## Arrival\n\nRain fell on \*Lantern Row\*\./);
  assert.match(md, /## Chapter 2\n\n夜が来た。🙂\n$/);
  assert.equal(md.includes('secret note'), false, 'notes never exported');
  assert.equal(md.includes('tense'), false, 'directions not exported');
  assert.equal(md.includes('## Codex'), false);
  const withCodex = storyToMarkdown(p, { includeCodex: true });
  assert.match(withCodex, /## Codex\n\n### Characters\n\n#### Mara\n\nCaptain\.\n\n- \*\*Age:\*\* 34\n- \*\*Personality:\*\* Bold/);
  assert.match(withCodex, /### Lore\n\n#### Bell\n\nRings thrice\./);
});

test('storyToText', () => {
  const t = storyToText(sample());
  assert.match(t, /^The <Harbor> & "Bell"\n=+\n\nA smuggler returns home\.\n\nArrival\n-------\n\nRain fell/);
  assert.match(t, /Chapter 2\n---------\n\n夜が来た。🙂\n$/);
});

test('storyToHtml: standalone, escaped, true black for oled, images embedded', () => {
  const p = sample();
  const html = storyToHtml(p, { assets: { img1: PIXEL, cover1: { id: 'cover1', mime: 'image/png', dataUrl: PIXEL } } });
  assert.match(html, /^<!DOCTYPE html>/);
  assert.match(html, /<html lang="ja">/);
  assert.match(html, /<title>The &lt;Harbor&gt; &amp; &quot;Bell&quot;<\/title>/);
  assert.match(html, /background:#000000/);
  assert.match(html, /<style>/);
  assert.equal(/<link |<script|src="http/.test(html), false, 'no external resources');
  assert.match(html, /<p>Rain fell on <em>Lantern Row<\/em>\.<\/p>/);
  assert.match(html, /She said: &quot;&lt;run&gt; &amp; hide&quot;\./);
  assert.equal(html.includes('<run>'), false);
  assert.equal(html.includes('secret note'), false);
  assert.match(html, /<img class="cover" src="data:image\/png;base64,/);
  assert.match(html, /<figcaption>The harbor<\/figcaption>/);
  const light = storyToHtml(p, { theme: 'light' });
  assert.equal(light.includes('background:#000000'), false);
  assert.equal(light.includes('<img'), false, 'missing assets are skipped');
});

test('projectToJson / projectFromJson round-trip; bare projects; errors', () => {
  const p = sample();
  const assets = [{ id: 'img1', kind: 'asset', mime: 'image/png', dataUrl: PIXEL }];
  const text = projectToJson(p, { assets });
  const bundle = JSON.parse(text);
  assert.equal(bundle.format, 'storyforge');
  assert.equal(bundle.version, VERSION);
  const back = projectFromJson(text);
  assert.deepEqual(back.project, p);
  assert.deepEqual(back.assets, assets);
  const bare = projectFromJson(JSON.stringify({ schema: 1, kind: 'project', title: 'Bare' }));
  assert.equal(bare.project.title, 'Bare');
  assert.deepEqual(bare.assets, []);
  assert.deepEqual(bare.project.codex, [], 'migrated');
  assert.equal(projectFromJson({ format: 'storyforge', project: { title: 'Obj' } }).project.title, 'Obj');
  assert.throws(() => projectFromJson('{nope'), (e) => e instanceof ExportError && e.code === 'bad_json');
  assert.throws(() => projectFromJson('{"hello": 1}'), (e) => e.code === 'not_project');
  assert.throws(() => projectFromJson('{"format":"storyforge","project":{"schema":9}}'), (e) => e instanceof SchemaError && e.code === 'too_new');
});

test('zipStore: valid store-only zip (own reader + Python zipfile)', (t) => {
  const files = [
    { name: 'a.txt', bytes: 'hello' },
    { name: 'dir/日本.txt', bytes: utf8Encode('こんにちは 🙂') },
    { name: 'empty.bin', bytes: new Uint8Array(0) },
    { name: 'bin.dat', bytes: Uint8Array.from({ length: 1000 }, (_, i) => i % 256) }
  ];
  const zip = zipStore(files, { date: new Date(2026, 0, 2, 3, 4, 6) });
  const entries = readZip(zip);
  assert.deepEqual(entries.map((e) => e.name), ['a.txt', 'dir/日本.txt', 'empty.bin', 'bin.dat']);
  assert.ok(entries.every((e) => e.method === 0));
  assert.equal(entries[1].text(), 'こんにちは 🙂');
  assert.equal(entries[1].flags & 0x800, 0x800, 'UTF-8 name flag');
  assert.throws(() => zipStore([{ name: 'x', bytes: '' }, { name: 'x', bytes: '' }]), /Duplicate/);

  const r = python([
    'import sys, io, zipfile, json',
    'z = zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))',
    'bad = z.testzip()',
    'print(json.dumps({"bad": bad, "names": z.namelist(), "t": z.read("dir/日本.txt".encode("utf-8").decode("utf-8")).decode("utf-8"), "date": list(z.getinfo("a.txt").date_time)}))'
  ].join('\n'), zip);
  if (r === null) {
    t.diagnostic('python not on PATH: skipped the zipfile cross-check');
    return;
  }
  assert.equal(r.status, 0, r.stderr.toString());
  const out = JSON.parse(r.stdout.toString());
  assert.equal(out.bad, null);
  assert.deepEqual(out.names, ['a.txt', 'dir/日本.txt', 'empty.bin', 'bin.dat']);
  assert.equal(out.t, 'こんにちは 🙂');
  assert.deepEqual(out.date, [2026, 1, 2, 3, 4, 6]);
});

test('makeEpub: mimetype first and uncompressed, container, OPF, nav, escaped chapters', (t) => {
  const p = sample();
  const epub = makeEpub(p, { assets: { img1: PIXEL, cover1: PIXEL }, date: new Date('2026-12-04T10:20:30.456Z') });
  // mimetype: first entry, stored, exact bytes at offset 38, no extra field, no data descriptor
  assert.equal(utf8Decode(epub.subarray(30, 38)), 'mimetype');
  assert.equal(utf8Decode(epub.subarray(38, 58)), 'application/epub+zip');
  const entries = readZip(epub);
  const mt = entries[0];
  assert.equal(mt.name, 'mimetype');
  assert.equal(mt.method, 0);
  assert.equal(mt.extra, 0);
  assert.equal(mt.flags & 0x8, 0);
  assert.equal(mt.text(), 'application/epub+zip');
  const byName = Object.fromEntries(entries.map((e) => [e.name, e]));
  assert.ok(byName['META-INF/container.xml'].text().includes('full-path="OEBPS/content.opf"'));
  const opf = byName['OEBPS/content.opf'].text();
  assert.match(opf, /<package xmlns="http:\/\/www\.idpf\.org\/2007\/opf" version="3\.0" unique-identifier="bookid"/);
  assert.match(opf, /<meta property="dcterms:modified">2026-12-04T10:20:30Z<\/meta>/);
  assert.match(opf, /<dc:language>ja<\/dc:language>/);
  assert.match(opf, /<dc:title>The &lt;Harbor&gt; &amp; &quot;Bell&quot;<\/dc:title>/);
  assert.match(opf, /<item id="nav" href="nav\.xhtml" media-type="application\/xhtml\+xml" properties="nav"\/>/);
  assert.match(opf, /properties="cover-image"/);
  assert.match(opf, /<itemref idref="ch1"\/>\n<itemref idref="ch2"\/>/);
  const nav = byName['OEBPS/nav.xhtml'].text();
  assert.match(nav, /<nav epub:type="toc"/);
  assert.match(nav, /<a href="chapter-001\.xhtml">Arrival<\/a>/);
  assert.match(nav, /<a href="chapter-002\.xhtml">Chapter 2<\/a>/);
  const ch1 = byName['OEBPS/chapter-001.xhtml'].text();
  assert.match(ch1, /^<\?xml version="1\.0" encoding="utf-8"\?>/);
  assert.match(ch1, /She said: &quot;&lt;run&gt; &amp; hide&quot;\./);
  assert.match(ch1, /<img src="images\/img-2\.png" alt="The harbor"\/>/);
  assert.equal(ch1.includes('secret note'), false);
  assert.ok(byName['OEBPS/chapter-002.xhtml'].text().includes('夜が来た。🙂'));
  assert.ok(byName['OEBPS/images/img-1.png'].data.length > 0, 'cover image bytes');
  assert.ok(byName['OEBPS/toc.ncx']);

  // Every XHTML/XML document must be well-formed: check with Python's XML parser when available.
  const r = python([
    'import sys, io, zipfile',
    'import xml.dom.minidom as m',
    'z = zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))',
    'assert z.testzip() is None',
    'assert z.infolist()[0].filename == "mimetype" and z.infolist()[0].compress_type == 0',
    'for n in z.namelist():',
    '    if n.endswith((".xhtml", ".opf", ".xml", ".ncx")): m.parseString(z.read(n))',
    'print("ok")'
  ].join('\n'), epub);
  if (r === null) {
    t.diagnostic('python not on PATH: skipped the XML well-formedness check');
    return;
  }
  assert.equal(r.status, 0, r.stderr.toString());
  assert.equal(r.stdout.toString().trim(), 'ok');
});

test('makeEpub with no chapters still has a title page in the spine', () => {
  const epub = makeEpub(newProject({ title: 'Empty' }));
  const names = readZip(epub).map((e) => e.name);
  assert.equal(names[0], 'mimetype');
  assert.ok(names.includes('OEBPS/title.xhtml'));
});

test('makeCbz keeps page order and bytes', () => {
  const pages = [{ name: 'p001.png', bytes: Uint8Array.of(1, 2, 3) }, { name: 'p002.png', bytes: Uint8Array.of(4) }];
  const entries = readZip(makeCbz(pages));
  assert.deepEqual(entries.map((e) => e.name), ['p001.png', 'p002.png']);
  assert.deepEqual([...entries[0].data], [1, 2, 3]);
});
