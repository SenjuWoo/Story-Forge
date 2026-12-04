// Defects found by the 0.2.0 review, each pinned by a test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STARTERS, IMAGE_FRAMES, ART_STYLES } from '../app/js/data/index.js';
import { projectFromStarter } from '../app/js/core/forge.js';
import { repeatImageRequest, characterImageRequest, expressionImageRequest, ruleSceneRequest, composePrompt } from '../app/js/core/images-prompts.js';
import { detectImageProfile } from '../app/js/core/images-providers.js';
import { nameTokens } from '../app/js/core/images-net.js';
import { panelImageRequest, normalizePage } from '../app/js/core/manga.js';

test('"Same again" keeps a sprite a cut-out', () => {
  const asset = { meta: { provider: 'swarmui', prompt: 'a', negative: 'b', seed: 5, width: 512, height: 768, cutout: true } };
  assert.equal(repeatImageRequest(asset, { providerId: 'swarmui' }).cutout, true);
  assert.equal('cutout' in repeatImageRequest({ meta: { prompt: 'a', seed: 5 } }), false);
});

test('a model profile is chosen from whole words of the model name', () => {
  assert.deepEqual(nameTokens('waiNSFWIllustrious_v140.safetensors'), ['wai', 'nsfw', 'illustrious', 'v', '140', 'safetensors']);
  assert.equal(detectImageProfile('woomixAnima_v180').id, 'anima-tags');
  assert.equal(detectImageProfile('Anima/Anime/woomixAnima_v180.safetensors').id, 'anima-tags');
  assert.equal(detectImageProfile('flux1-dev').id, 'flux-natural');
  assert.equal(detectImageProfile('ponyDiffusionV6XL').id, 'sdxl-tags');
  for (const name of ['animalfurXL', 'animatediffMotion', 'Reflux-v2', 'AnimaPencil-XL', 'sd_xl_base_1.0']) {
    const p = detectImageProfile(name);
    assert.ok(!p || !['anima-tags', 'flux-natural'].includes(p.id), `${name} is neither Anima nor Flux`);
  }
});

test('a request built in sentences and recomposed in tags equals one built in tags', () => {
  const project = projectFromStarter(STARTERS[0]);
  const cast = project.codex.filter((e) => e.type === 'character').slice(0, 2);
  const bare = JSON.parse(JSON.stringify(cast[0]));
  bare.fields.visual = ''; // no visual tags: the line is derived, and differs by dialect
  for (const entry of [cast[0], bare]) {
    for (const [a, b] of [['natural', 'tags'], ['tags', 'natural']]) {
      const built = characterImageRequest(project, null, entry, { frame: 'portrait', dialect: a });
      const direct = characterImageRequest(project, null, entry, { frame: 'portrait', dialect: b });
      assert.equal(composePrompt(built.parts, b), direct.prompt);
      const ex = expressionImageRequest(project, null, entry, 'happy', { dialect: a });
      assert.equal(composePrompt(ex.parts, b), expressionImageRequest(project, null, entry, 'happy', { dialect: b }).prompt);
    }
  }
  const scene = ruleSceneRequest(project, null, { text: 'They meet at the bar.', cast: [bare, cast[1]] });
  assert.equal(composePrompt(scene.parts, 'tags'), ruleSceneRequest(project, null, { text: 'They meet at the bar.', cast: [bare, cast[1]], dialect: 'tags' }).prompt);
  assert.match(composePrompt(characterImageRequest(project, null, bare, {}).parts, 'tags'), /^1(girl|boy|other)/);
  const page = normalizePage(project, { layout: 'splash', panels: [{ visual: `${bare.name} waits`, bubbles: [] }] });
  const p2 = { ...project, codex: project.codex.map((e) => (e.id === bare.id ? bare : e)) };
  assert.equal(composePrompt(panelImageRequest(p2, null, page, page.panels[0]).parts, 'tags'), panelImageRequest(p2, null, page, page.panels[0], { dialect: 'tags' }).prompt);
});

test('the panel negative does not fight the comic art style', () => {
  const tags = IMAGE_FRAMES.panel.negative.split(', ');
  assert.ok(!tags.includes('comic'));
  assert.ok(tags.includes('multiple panels'));
  assert.ok(ART_STYLES.some((s) => s.id === 'comic'));
});
