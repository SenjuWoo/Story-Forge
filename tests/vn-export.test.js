import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildVnPlayerHtml, buildPlayerData, collectAssetIds, escapeHtml, jsonForScript } from '../app/js/core/vn-export.js';
import { newProject, newEntry, newVNScene, newVNLine } from '../app/js/core/schema.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function fixture() {
  const p = newProject({ title: 'Harbour <Nights>' });
  const maren = newEntry('character', { name: 'Maren', fields: { expressions: { neutral: 'ast_m_n', happy: 'ast_m_h' } } });
  const tom = newEntry('character', { name: 'Tom' });
  const pub = newEntry('location', { name: 'The Anchor', imageAssetId: 'ast_pub' });
  p.codex.push(maren, tom, pub);
  const scene = newVNScene({ title: 'Night one' });
  const later = newVNLine('narrate', { text: 'Later, the tide.' });
  scene.lines.push(
    newVNLine('bg', { locationId: pub.id, name: pub.name }),
    newVNLine('music', { text: 'rain on the windows' }),
    newVNLine('enter', { charId: maren.id, name: 'Maren', position: 'left', expression: 'neutral' }),
    newVNLine('say', { charId: maren.id, name: 'Maren', text: 'Close it. </script><script>alert(1)</script>', expression: 'happy' }),
    newVNLine('enter', { charId: tom.id, name: 'Tom', position: 'right' }),
    newVNLine('say', { charId: tom.id, name: 'Tom', text: 'Line separator & "quotes"' }),
    newVNLine('choice', { options: [{ text: 'Stay', next: null }, { text: 'Skip ahead', next: later.id }] }),
    newVNLine('narrate', { text: 'You stay.' }),
    later
  );
  return { p, maren, tom, pub, scene };
}

test('escapeHtml and jsonForScript keep markup inert', () => {
  assert.equal(escapeHtml('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  const j = jsonForScript({ t: '</script> &' });
  assert.ok(!j.includes('<') && !j.includes('>') && !j.includes('&') && !j.includes(' '));
  assert.deepEqual(JSON.parse(j), { t: '</script> &' });
});

test('collectAssetIds finds backgrounds and sprites', () => {
  const { p, scene } = fixture();
  const ids = collectAssetIds(p, [scene]);
  assert.ok(ids.includes('ast_pub'));
  assert.ok(ids.includes('ast_m_h'), 'the expression Maren shows');
});

test('buildPlayerData: text lines only, stage precomputed, choices resolved, cues attached', () => {
  const { p, scene } = fixture();
  const data = buildPlayerData(p, [scene], { assets: { ast_pub: PNG, ast_m_h: PNG, ast_m_n: 'https://example.com/x.png' } });
  const lines = data.scenes[0].lines;
  assert.deepEqual(lines.map((l) => l.type), ['say', 'say', 'choice', 'narrate', 'narrate']);
  assert.equal(lines[0].cue, 'Music: rain on the windows');
  assert.equal(lines[0].name, 'Maren');
  assert.ok(lines[0].bg, 'background embedded');
  assert.equal(lines[0].cast[0].on, true);
  assert.ok(lines[0].cast[0].img, 'happy sprite embedded');
  assert.equal(lines[1].cast.length, 2);
  assert.equal(lines[1].cast.find((c) => c.name === 'Maren').on, false);
  assert.equal(lines[2].options[0].next, 3, 'no next: the following line');
  assert.equal(lines[2].options[1].next, 4, 'next resolved to the exported index');
  assert.equal(Object.keys(data.images).length, 2, 'one copy per picture; non-data URLs dropped');
  assert.ok(Object.values(data.images).every((u) => u.startsWith('data:image/')));
});

test('buildVnPlayerHtml: one safe, self-contained document', () => {
  const { p, scene } = fixture();
  const html = buildVnPlayerHtml(p, scene, { assets: { ast_pub: PNG, ast_m_h: 'http://evil.example/x.png' } });
  assert.ok(html.startsWith('<!doctype html>'));
  assert.ok(html.includes('<title>Harbour &lt;Nights&gt;</title>'));
  assert.equal((html.match(/<\/script>/g) || []).length, 2, 'only the two real script end tags');
  assert.ok(!/https?:\/\//.test(html), 'no http(s) references anywhere');
  assert.ok(html.includes("default-src 'none'"), 'CSP blocks requests');
  assert.ok(html.includes('#000000'), 'true black by default');
  const json = html.split('<script type="application/json" id="vn-data">')[1].split('</script>')[0];
  const data = JSON.parse(json);
  assert.equal(data.scenes[0].lines[0].text, 'Close it. </script><script>alert(1)</script>');
  assert.equal(data.scenes[0].lines[1].text, 'Line separator & "quotes"');
});

test('buildVnPlayerHtml: several scenes, themes and accent', () => {
  const { p, scene } = fixture();
  const two = newVNScene({ title: 'Night two', lines: [newVNLine('narrate', { text: 'Morning.' })] });
  const html = buildVnPlayerHtml(p, [scene, two], { title: 'Custom', theme: 'dusk', accent: '#3fb8ff' });
  assert.ok(html.includes('<title>Custom</title>'));
  assert.ok(html.includes('--accent:#3fb8ff'));
  assert.ok(html.includes('Night two') && html.includes('Morning.'));
  const bad = buildVnPlayerHtml(p, scene, { accent: 'red;}body{display:none' });
  assert.ok(!bad.includes('--accent:red') && bad.includes('--accent:#ff7a3d'), 'accent must be a hex colour');
});
