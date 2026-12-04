// Forge: one line, a picture or nothing at all becomes a world and a first chapter. A large prompt
// box (typed text, pasted or dropped pictures), Surprise me (idea cards), genre chips, options
// (rating, style, POV, tense, length, cast, places, beats, lore/outline/opening), then the live
// forging screen. The result is added to the library and opens in its Bible.

import {
  h, mount as mountNodes, clear, signal, shortcut, Button, IconButton, TextArea, Select, Slider, Toggle, Chips, toast, pickFile, Spinner, Modal
} from '../kit.js';
import { forgeProject, sparkIdeas, linkRelations, linkLocations, titleFromPremise } from '../../core/forge.js';
import { touch } from '../../core/schema.js';
import { sleep } from '../../core/util.js';
import { LLMError } from '../../core/llm.js';
import { POVS, TENSES, LENGTHS, DEFAULT_RATING_ID, DEFAULT_STYLE_ID } from '../../data/index.js';
import { importImage, addToGallery } from '../media.js';
import { stagesFor, applyStageEvent, runningStage, clampCount } from '../forge-model.js';
import { ForgingScreen } from '../forge-run.js';

const MAX_PICTURES = 4;

function shotState(app) {
  if (!app.flags || !app.flags.demo) return '';
  try { return new URLSearchParams(globalThis.location.search).get('shot') || ''; } catch { return ''; }
}

const queueText = (q) => (q && Number.isFinite(q.queuePosition) ? `Queue ${q.queuePosition}${Number.isFinite(q.waitTime) && q.waitTime > 0 ? ` · ~${Math.ceil(q.waitTime)} s` : ''}` : '');

/**
 * @param {HTMLElement} el
 * @param {object} app
 */
export async function mount(el, app) {
  await app.css('view-forge');
  const d = app.settings.defaults || {};
  const disposers = [];
  const shot = shotState(app);

  // Compose state
  const premise = signal('');
  const pictures = signal([]); // [{ id, dataUrl, name }]
  const genreIds = signal([]);
  const ideas = signal(null);
  const ratingId = signal(d.ratingId || DEFAULT_RATING_ID);
  const styleId = signal(d.styleId || DEFAULT_STYLE_ID);
  const pov = signal('third-limited');
  const tense = signal('past');
  const length = signal('medium');
  const cast = signal(4);
  const places = signal(4);
  const beats = signal(8);
  const withLore = signal(true);
  const withOutline = signal(true);
  const withOpening = signal(true);
  const dragging = signal(false);
  const showOptions = signal(false);

  // Forging state
  const phase = signal('compose'); // compose | forging | stopped | failed | saving
  const stages = signal([]);
  const building = signal(null);
  const rev = signal(0);
  const detail = signal('');
  const status = signal('');
  const openingText = signal('');
  let screen = null;
  let skips = {};
  let taskId = null;
  let started = 0;

  // ------------------------------------------------------------------------------------------
  // Pictures
  // ------------------------------------------------------------------------------------------
  const addPictures = async (files) => {
    const imgs = [...(files || [])].filter((f) => f && /^image\//.test(f.type || ''));
    if (!imgs.length) return;
    for (const f of imgs) {
      if (pictures.peek().length >= MAX_PICTURES) { toast(`Up to ${MAX_PICTURES} pictures per forge.`, { tone: 'warn' }); break; }
      try {
        // Not filed in any story yet (project: null): it joins the forged story's gallery at the end.
        const img = await importImage(app, f, { project: null, gallery: false });
        pictures.update((list) => [...list, { id: img.id, dataUrl: img.dataUrl, name: f.name || 'picture' }]);
      } catch (err) {
        app.showError(err);
      }
    }
  };
  const pickPictures = async () => addPictures(await pickFile({ accept: 'image/*', multiple: true }));

  // ------------------------------------------------------------------------------------------
  // Surprise me
  // ------------------------------------------------------------------------------------------
  const surprise = () => app.task('Sparking ideas', async (signal) => {
    ideas.set('loading');
    const list = await sparkIdeas(app.ctx, { genreIds: genreIds.peek(), count: 4, hint: premise.peek().trim(), signal });
    ideas.set(list);
    return list;
  }).then((v) => { if (v === undefined && ideas.peek() === 'loading') ideas.set(null); }, () => ideas.set(null));

  const useIdea = (idea) => {
    premise.set(idea.premise);
    setTimeout(() => { input.focus(); input.resize(); }, 0);
  };

  // ------------------------------------------------------------------------------------------
  // Forge
  // ------------------------------------------------------------------------------------------
  // A forge on a free route can take minutes: the story is written to the library after every
  // finished stage, so a closed tab or a crash keeps what was made. Discard removes the draft.
  let draft = Promise.resolve();
  let draftId = null;
  const saveDraft = (p) => {
    draftId = p.id;
    const copy = JSON.parse(JSON.stringify(p));
    draft = draft.then(() => app.addProject(copy)).catch(() => {});
  };

  const finish = async (project) => {
    phase.set('saving');
    try {
      await draft;
      linkRelations(project);
      linkLocations(project);
      if (!project.title || project.title === 'Untitled story') project.title = titleFromPremise(project.premise || premise.peek());
      project.settings.pov = pov.peek();
      project.settings.tense = tense.peek();
      project.settings.responseLength = length.peek();
      for (const p of pictures.peek()) addToGallery(project, { assetId: p.id, caption: 'Forged from this picture', link: { type: 'cover', id: project.id } });
      if (!project.coverAssetId && pictures.peek()[0]) project.coverAssetId = pictures.peek()[0].id;
      // One picture with one person in it: that picture is their portrait.
      const pictured = project.codex.filter((e) => e.type === 'character' && e.fields && e.fields.ext && Number.isInteger(e.fields.ext.pictured));
      if (pictures.peek().length === 1 && pictured.length === 1 && !pictured[0].imageAssetId) pictured[0].imageAssetId = pictures.peek()[0].id;
      touch(project);
      const saved = await app.addProject(project);
      draftId = null;
      app.navigate(`#/p/${saved.id}/bible?forged=1`);
    } catch (err) {
      phase.set('failed');
      app.showError(err);
    }
  };

  // A ctx that adds AI Horde queue status to every call the forge makes (forgeProject has no
  // onStatus option of its own). Prototype delegation keeps settings and presets live.
  const forgeCtx = (setStatus) => {
    const base = app.ctx;
    let run = (id, o = {}) => base.run(id, { onStatus: (q) => setStatus(queueText(q)), ...o });
    if (shot === 'forging') {
      // Screenshot state: slow calls, and the outline never answers, so the screen stays mid-forge.
      const slow = run;
      run = async (id, o = {}) => {
        if (id === 'forge.outline') await new Promise((_, rej) => o.signal && o.signal.addEventListener('abort', () => rej(new LLMError('aborted'))));
        await sleep(350, o.signal);
        return slow(id, o);
      };
    }
    return Object.create(base, { run: { value: run } });
  };

  // A story from a picture needs a model that can see it. Without one the forge would invent a
  // story the picture has nothing to do with, so the user is told and chooses instead.
  let checking = false;
  const noReader = () => new Promise((resolve) => {
    const words = !!premise.peek().trim();
    let choice = 'cancel';
    Modal({
      title: 'No model here can see pictures', icon: 'image', size: 'sm',
      body: h('div.forge-noreader', null,
        h('p', null, 'The words come from a model that reads text only, so it cannot look at your picture. A story built from it would not match it.'),
        h('p', null, 'Pick a model that reads pictures: sign in to OpenRouter (several free ones), or run a vision model on your own computer (for example a Qwen VL, Gemma 3 or LLaVA model in LM Studio or Ollama). Then choose it in Settings > Models > Who does which job: Eyes (vision).')),
      actions: [
        { label: 'Cancel', variant: 'quiet', onClick: () => { choice = 'cancel'; } },
        { label: words ? 'Forge from my words only' : 'Forge without the picture', variant: 'quiet', onClick: () => { choice = 'words'; } },
        { label: 'Set up a picture reader', variant: 'primary', autofocus: true, onClick: () => { choice = 'settings'; } }
      ],
      onClose: () => resolve(choice)
    });
  });
  const forge = async () => {
    if (phase.peek() !== 'compose' && phase.peek() !== 'stopped' && phase.peek() !== 'failed') return null;
    if (checking) return null;
    let pictureRoute = null;
    let usePictures = pictures.peek().length > 0;
    if (usePictures) {
      checking = true;
      let reader = null;
      try { reader = await app.ctx.pictureReader(); } catch { reader = null; } finally { checking = false; }
      if (reader) {
        pictureRoute = reader.providerId ? { providerId: reader.providerId, model: reader.model } : null;
        toast(`The picture is read by ${reader.label}`, { ms: 2600 });
      } else {
        const choice = await noReader();
        if (choice === 'settings') { app.navigate('#/settings?tab=models'); return null; }
        if (choice !== 'words') return null;
        usePictures = false;
      }
    }
    return forgeWith({ pictureRoute, usePictures });
  };
  const forgeWith = ({ pictureRoute, usePictures }) => {
    const opts = {
      premise: premise.peek().trim(),
      images: usePictures ? pictures.peek().map((p) => p.dataUrl) : [],
      pictureRoute,
      genreIds: [...genreIds.peek()],
      ratingId: ratingId.peek(), styleId: styleId.peek(),
      castCount: clampCount(cast.peek(), 0, 8, 4), placeCount: clampCount(places.peek(), 0, 8, 4),
      withLore: withLore.peek(), withOutline: withOutline.peek(), withOpening: withOpening.peek(),
      beats: clampCount(beats.peek(), 3, 16, 8)
    };
    let streamBuf = '';
    let first = true;
    skips = {};
    draftId = null;
    started = Date.now();
    stages.set(stagesFor({ ...opts, images: opts.images.length }));
    building.set(null);
    detail.set('');
    status.set('');
    openingText.set('');
    phase.set('forging');
    showScreen();
    return app.task('Forging your story', (signal, task) => {
      taskId = task.id;
      const setStatus = (t) => { status.set(t); task.setStatus(t); };
      return forgeProject(forgeCtx(setStatus), {
        ...opts, signal,
        onStage: (ev) => {
          const p = ev.project;
          if (first && p) {
            // The forge builds the project itself; telling choices it has no option for land here,
            // before the first call, so the opening is already written in them.
            p.settings.pov = pov.peek();
            p.settings.tense = tense.peek();
            p.settings.responseLength = length.peek();
            first = false;
          }
          if (ev.skip) skips[ev.stage] = ev.skip;
          if (ev.status === 'start') { streamBuf = ''; detail.set(''); status.set(''); }
          let e = ev;
          if (ev.status === 'failed' && ev.error) {
            const ex = app.explainError(ev.error);
            e = { ...ev, detail: ex.title && ex.title !== ev.detail ? `${ex.title}. ${ev.detail || ''}`.trim() : ev.detail };
          }
          if (ev.stage === 'opening' && ev.status === 'done' && p) {
            const ch = p.story.chapters[0];
            const b = ch && ch.blocks.find((x) => x.kind === 'prose');
            if (b) openingText.set(b.versions[b.active]?.text || '');
          }
          if (p && ev.status === 'done' && (p.logline || p.world.summary || p.codex.length)) saveDraft(p);
          stages.update((list) => applyStageEvent(list, e));
          building.set(p || null);
          rev.update((n) => n + 1);
        },
        onDelta: (chunk) => {
          streamBuf += chunk;
          const r = runningStage(stages.peek());
          if (r && r.id === 'opening') openingText.set(streamBuf);
          else detail.set(streamBuf);
        }
      });
    }, { retry: false }).then((project) => {
      taskId = null;
      if (project === undefined) { phase.set('stopped'); rev.update((n) => n + 1); return; }
      return finish(project);
    }, () => {
      taskId = null;
      phase.set('failed');
    });
  };

  const stop = () => {
    const rec = app.tasks.peek().find((t) => t.id === taskId);
    if (rec) rec.stop();
  };

  const keep = () => {
    const p = building.peek();
    if (!p) return null;
    return finish(p);
  };

  const discard = () => {
    const id = draftId;
    draftId = null;
    if (id) draft = draft.then(() => app.deleteProject(id, { confirm: false })).catch(() => {});
    building.set(null);
    phase.set('compose');
    showCompose();
  };

  // ------------------------------------------------------------------------------------------
  // Compose screen
  // ------------------------------------------------------------------------------------------
  const input = TextArea({
    value: premise, rows: 4, maxRows: 14, autosize: true, read: true, class: 'forge-input', ariaLabel: 'Your story idea',
    placeholder: 'A line, a scene, a feeling. Or drop a picture here and let it tell you.'
  });

  const thumbs = () => {
    const list = pictures.get();
    if (!list.length) return null;
    return h('div.forge-thumbs', null, list.map((p) => h('figure.forge-thumb', null,
      h('img', { src: p.dataUrl, alt: p.name }),
      IconButton({ icon: 'x', title: 'Remove picture', size: 'sm', class: 'forge-thumb-x', onClick: () => pictures.update((l) => l.filter((x) => x !== p)) }))));
  };

  const box = h('div.forge-box', {
    class: () => ({ 'is-dragging': dragging.get() }),
    onDragover: (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); dragging.set(true); } },
    onDragleave: (e) => { if (!box.contains(e.relatedTarget)) dragging.set(false); },
    onDrop: (e) => { e.preventDefault(); dragging.set(false); addPictures(e.dataTransfer?.files); },
    onPaste: (e) => {
      const files = [...(e.clipboardData?.items || [])].filter((i) => i.kind === 'file' && /^image\//.test(i.type)).map((i) => i.getAsFile()).filter(Boolean);
      if (files.length) { e.preventDefault(); addPictures(files); }
    }
  },
  input, thumbs,
  h('div.forge-box-row', null,
    IconButton({ icon: 'image', title: 'Add a picture (or paste / drop one)', class: 'forge-add-picture', onClick: pickPictures }),
    Button({ label: 'Surprise me', icon: 'dice', variant: 'quiet', class: 'forge-surprise', onClick: surprise }),
    h('span.grow'),
    h('span.forge-hint', null, () => (pictures.get().length && !premise.get().trim() ? 'The picture becomes the premise' : premise.get().trim() ? '' : 'Empty is fine: the forge invents one')),
    Button({ label: 'Forge', icon: 'forge', variant: 'primary', size: 'lg', kbd: 'ctrl+enter', class: 'forge-go', onClick: forge })),
  h('div.forge-drop', { 'aria-hidden': 'true' }, 'Drop the picture'));

  const ideaCards = () => {
    const list = ideas.get();
    if (!list) return null;
    if (list === 'loading') return h('div.forge-ideas.is-loading', null, Spinner({ size: 16, label: 'Sparking ideas' }), h('span', null, 'Sparking ideas…'));
    return h('div.forge-ideas', { role: 'list', 'aria-label': 'Ideas' },
      list.map((idea) => h('button.forge-idea', {
        type: 'button', role: 'listitem', 'aria-pressed': () => String(premise.get() === idea.premise),
        onClick: () => useIdea(idea)
      }, h('strong.forge-idea-title', null, idea.title), h('span.forge-idea-premise', null, idea.premise))),
      IconButton({ icon: 'refresh', title: 'More ideas', size: 'sm', tipPos: 'left', class: 'forge-ideas-more', onClick: surprise }));
  };

  const opt = (label, control, cls = '') => h('label.forge-opt', { class: cls }, h('span.forge-opt-label', null, label), control);
  const options = () => h('div.forge-options', null,
    h('div.forge-opt-row', null,
      opt('Rating', Select({ value: ratingId, size: 'sm', ariaLabel: 'Rating', options: app.presets.list('rating').map((r) => ({ value: r.id, label: r.name })) })),
      opt('Prose style', Select({ value: styleId, size: 'sm', ariaLabel: 'Prose style', options: app.presets.list('style').map((r) => ({ value: r.id, label: r.name })) })),
      opt('Point of view', Select({ value: pov, size: 'sm', ariaLabel: 'Point of view', options: POVS.map((p) => ({ value: p.id, label: p.name })) })),
      opt('Tense', Select({ value: tense, size: 'sm', ariaLabel: 'Tense', options: TENSES.map((p) => ({ value: p.id, label: p.name })) })),
      opt('Length', Select({ value: length, size: 'sm', ariaLabel: 'Passage length', options: LENGTHS.map((p) => ({ value: p.id, label: p.name })) }))),
    h('div.forge-opt-row.forge-opt-row--more', { hidden: () => !showOptions.get() },
      opt('Cast', Slider({ value: cast, min: 0, max: 8, step: 1, ariaLabel: 'Cast size', format: (v) => String(v) }), 'forge-cast'),
      opt('Places', Slider({ value: places, min: 0, max: 8, step: 1, ariaLabel: 'Places', format: (v) => String(v) }), 'forge-places'),
      opt('Outline beats', Slider({ value: beats, min: 3, max: 16, step: 1, ariaLabel: 'Outline beats', format: (v) => String(v) }), 'forge-beats'),
      h('div.forge-toggles', null,
        Toggle({ checked: withLore, label: 'Lore', class: 'forge-lore' }),
        Toggle({ checked: withOutline, label: 'Outline', class: 'forge-outline' }),
        Toggle({ checked: withOpening, label: 'Opening', class: 'forge-opening' }))),
    h('button.forge-more', { type: 'button', 'aria-expanded': () => String(showOptions.get()), onClick: () => showOptions.update((v) => !v) },
      () => (showOptions.get() ? 'Fewer options' : `Cast ${cast.get()} · places ${places.get()} · ${beats.get()} beats · ${[withLore.get() && 'lore', withOutline.get() && 'outline', withOpening.get() && 'opening'].filter(Boolean).join(', ') || 'concept only'}`)));

  const compose = () => h('div.forge', null,
    h('header.forge-hero', null,
      h('p.forge-kicker', null, 'Forge'),
      h('h1.forge-h', null, 'What’s the story?'),
      h('p.forge-lede', null, 'One line is enough. The forge builds the world, the people in it, the places, an outline and the first scene.')),
    box,
    ideaCards,
    h('section.forge-section', null,
      h('h2.forge-section-h', null, 'Genres', h('span.faint', null, ' · pick any, or none')),
      Chips({
        multiple: true, size: 'sm', value: genreIds, ariaLabel: 'Genres', class: 'forge-genres',
        options: app.presets.list('genre').map((g) => ({ value: g.id, label: g.name, accent: g.accent, hint: g.blurb || '' })),
        onChange: (v) => { const g = v[0] && app.presets.get('genre', v[0]); app.accent(g && g.accent ? g.accent : null); }
      })),
    h('section.forge-section', null, h('h2.forge-section-h', null, 'Options'), options()));

  const showCompose = () => {
    if (screen) { screen.dispose(); screen = null; }
    mountNodes(el, compose());
  };
  const showScreen = () => {
    if (screen) screen.dispose();
    screen = ForgingScreen(app, {
      stages, project: building, rev, detail, status, phase, started, premise: premise.peek().trim(), genreIds: genreIds.peek(), openingText,
      onSkip: (id) => { if (skips[id]) skips[id](); },
      onStop: stop, onKeep: keep, onDiscard: discard
    });
    mountNodes(el, screen.el);
  };

  showCompose();

  disposers.push(shortcut('ctrl+enter', () => { if (phase.peek() === 'compose') forge(); }, { scope: el }));
  disposers.push(app.commands.register({ id: 'forge.go', title: 'Forge the story', hint: 'Forge', icon: 'forge', run: forge, when: () => phase.peek() === 'compose' }));
  disposers.push(app.commands.register({ id: 'forge.surprise', title: 'Surprise me with ideas', hint: 'Forge', icon: 'dice', run: surprise, when: () => phase.peek() === 'compose' }));

  if (shot === 'forging') {
    premise.set('A lighthouse keeper finds letters from her future self washed up in bottles, each one warning her about a different visitor.');
    genreIds.set(['mystery', 'fantasy'].filter((id) => app.presets.has('genre', id)));
    setTimeout(forge, 0);
  } else if (shot === 'ideas') {
    setTimeout(surprise, 0);
  }

  return () => {
    for (const off of disposers) off();
    if (taskId !== null) stop();
    if (screen) screen.dispose();
    app.accent(null);
    clear(el);
  };
}
