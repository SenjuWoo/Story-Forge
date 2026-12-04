// Tools panel of the Write view: Beats (outline, write this beat), Brainstorm (topics or free
// text), Twists, and Assist (feedback, illustrate the scene, finish the chapter, custom tools).
// Results live on the Write controller, so they survive the panel moving into a drawer.

import { h, clear, signal, onCleanup, Tabs, Button, IconButton, Select, TextInput, Drawer, StreamText, toast, copyText, EmptyState } from './kit.js';
import { brainstorm, twists, feedback, runTool, writeBeat } from '../core/write.js';
import { genOutline } from '../core/forge.js';
import { chapterText } from '../core/schema.js';
import { BRAINSTORM_TOPICS } from '../data/index.js';
import { BeatsEditor } from './write-beats.js';
import { finishChapterTask } from './write-chapters.js';
import { chapterWords, wordsLabel, readingTime, tailText } from './write-model.js';

/**
 * Write a beat as prose at the end of the current chapter (streams like Continue).
 * @param {object} W
 * @param {object} beat
 */
export function writeBeatTask(W, beat) {
  const { app } = W;
  const ch = W.chapter();
  W.writingBeat.set(beat.id);
  return app.task(`Writing “${beat.title || 'the beat'}”`, async (signal, task) => {
    const ghost = W.ghost(`Writing the beat: ${beat.title || ''}`);
    try {
      const block = await writeBeat(app.ctx, W.project, {
        beatId: beat.id, chapterId: ch.id, words: W.words(), signal,
        onDelta: (d) => ghost.push(d), onStatus: (q) => task.setStatus(W.queueText(q))
      });
      W.save();
      return block;
    } finally {
      ghost.remove();
      W.refresh();
      W.writingBeat.set(null);
    }
  }).catch(() => null);
}

/**
 * Editorial feedback on the selection (or the chapter), streamed into a drawer.
 * @param {object} W
 */
export function feedbackTask(W) {
  const { app } = W;
  const sel = W.selection.peek();
  return app.task('Reading it as an editor', async (signal) => {
    const st = StreamText({ typewriter: W.typewriter(), className: 'read read-sm no-lead write-feedback-text' });
    const what = sel ? `On the selected passage (${wordsLabel(sel.text.split(/\s+/).filter(Boolean).length)})` : `On ${W.chapter().title || 'this chapter'}`;
    Drawer({ side: 'right', title: 'Feedback', size: 'min(560px, 100vw)', class: 'write-feedback', body: [h('p.write-feedback-what', null, what), st.el] });
    const text = await feedback(app.ctx, W.project, { text: sel ? sel.text : '', chapterId: W.chapter().id, signal, onDelta: (d) => st.push(d) });
    st.set(text);
    st.done();
    return text;
  }).catch(() => null);
}

/**
 * Run a custom tool on the end of the chapter and show the result in a drawer.
 * @param {object} W
 * @param {object} tool preset
 */
export function toolTask(W, tool) {
  const { app } = W;
  const sel = W.selection.peek();
  if (tool.needsSelection && !(sel && sel.text)) {
    toast(`Select some text first: "${tool.name || 'This tool'}" works on a selection.`, { tone: 'warn' });
    return Promise.resolve(null);
  }
  return app.task(tool.name || 'Running a tool', async (signal) => {
    const st = StreamText({ typewriter: W.typewriter(), className: 'read read-sm no-lead' });
    let result = '';
    const actions = h('div.write-drawer-actions');
    const d = Drawer({ side: 'right', title: tool.name || 'Custom tool', size: 'min(560px, 100vw)', body: [st.el, actions] });
    result = await runTool(app.ctx, W.project, { tool, text: sel ? sel.text : '', chapterId: W.chapter().id, signal, onDelta: (x) => st.push(x) });
    st.set(result);
    st.done();
    actions.append(
      Button({ label: 'Add as a passage', icon: 'plus', size: 'sm', variant: 'primary', onClick: () => { W.addBlock('prose', result); d.close(); } }),
      Button({ label: 'Add as a note', icon: 'pin', size: 'sm', onClick: () => { W.addBlock('note', result); d.close(); } }),
      Button({ label: 'Copy', icon: 'copy', size: 'sm', variant: 'quiet', onClick: () => copyText(result).then((ok) => ok && toast('Copied', { ms: 1500 })) }));
    return result;
  }).catch(() => null);
}

const ideaActions = (W, text) => h('div.write-idea-actions', null,
  Button({ label: 'Steer with this', icon: 'arrow-right', size: 'sm', variant: 'quiet', class: 'write-idea-steer', onClick: () => W.steer(text) }),
  IconButton({ icon: 'pin', title: 'Add as a note', size: 'sm', onClick: () => W.addBlock('note', text) }),
  IconButton({ icon: 'copy', title: 'Copy', size: 'sm', tipPos: 'left', onClick: () => copyText(text).then((ok) => ok && toast('Copied', { ms: 1500 })) }));

function beatsTab(W) {
  const { app } = W;
  const generate = () => app.task('Sketching the outline', async (signal) => {
    const beats = await genOutline(app.ctx, W.project, { count: 8, signal });
    if (!beats.length) throw new Error('The outline came back empty');
    const outline = W.project.story.outline;
    const done = outline.filter((b) => b.done);
    outline.splice(0, outline.length, ...done, ...beats);
    W.save();
    W.tick.update((n) => n + 1);
    return beats;
  }).catch(() => null);
  return h('div.write-tab', null, () => {
    W.tick.get();
    return BeatsEditor(app, {
      project: W.project,
      onWrite: (beat) => writeBeatTask(W, beat),
      writing: W.writingBeat,
      chapterTitle: (id) => (W.project.story.chapters.find((c) => c.id === id) || {}).title || '',
      emptyAction: { label: 'Sketch an outline', icon: 'sparkles', onClick: generate }
    });
  });
}

function brainstormTab(W) {
  const { app } = W;
  const topic = signal(BRAINSTORM_TOPICS[1] || BRAINSTORM_TOPICS[0]);
  const free = signal('');
  const run = () => app.task('Brainstorming', async (signal) => {
    const t = free.peek().trim() || topic.peek();
    const items = await brainstorm(app.ctx, W.project, { topic: t, count: 8, signal });
    W.ideas.set({ topic: t, items });
    return items;
  }).catch(() => null);
  return h('div.write-tab.write-brainstorm', null,
    h('p.write-tab-lede', null, 'Ask for options. Keep what sparks, steer with it, or pin it as a note.'),
    Select({ value: topic, size: 'sm', ariaLabel: 'Topic', options: BRAINSTORM_TOPICS.map((t) => ({ value: t, label: t[0].toUpperCase() + t.slice(1) })) }),
    TextInput({ value: free, size: 'sm', placeholder: 'Or ask for anything', ariaLabel: 'Your own topic', onEnter: run }),
    Button({ label: 'Brainstorm', icon: 'sparkles', size: 'sm', variant: 'ghost', class: 'write-brainstorm-go', onClick: run }),
    () => {
      const res = W.ideas.get();
      if (!res) return null;
      return h('div.write-ideas', null,
        h('h3.write-ideas-h', null, res.topic),
        h('ul.write-idea-list', null, res.items.map((text) => h('li.write-idea', null, h('p', null, text), ideaActions(W, text)))));
    });
}

function twistsTab(W) {
  const { app } = W;
  const run = () => app.task('Looking for twists', async (signal) => {
    const list = await twists(app.ctx, W.project, { chapterId: W.chapter().id, signal });
    W.twists.set(list);
    return list;
  }).catch(() => null);
  return h('div.write-tab', null,
    h('p.write-tab-lede', null, 'Turns the story could take from here, with what to set up and what it costs.'),
    Button({ label: 'Find twists', icon: 'zap', size: 'sm', variant: 'ghost', class: 'write-twist-go', onClick: run }),
    () => {
      const list = W.twists.get();
      if (!list) return null;
      if (!list.length) return h('p.write-tab-lede', null, 'Nothing usable came back. Try again.');
      return h('ul.write-twist-list', null, list.map((t) => h('li.write-twist', null,
        h('p.write-twist-text', null, t.twist),
        t.setup ? h('p.write-twist-row', null, h('span', null, 'Set up'), t.setup) : null,
        t.fallout ? h('p.write-twist-row', null, h('span', null, 'Fallout'), t.fallout) : null,
        ideaActions(W, t.twist))));
    });
}

function assistTab(W) {
  const { app } = W;
  const stat = () => {
    W.tick.get();
    const ch = W.chapterSig.get();
    const w = chapterWords(ch);
    return h('p.write-tab-lede', null, `${ch.title || 'This chapter'}: ${wordsLabel(w)}${w ? `, ${readingTime(w)}` : ''}.`);
  };
  return h('div.write-tab.write-assist', null,
    stat,
    h('div.write-assist-grid', null,
      h('button.write-assist-card', { type: 'button', onClick: () => feedbackTask(W) },
        h('strong', null, 'Feedback'), h('span', null, 'An editor’s read of the selection or the chapter.')),
      h('button.write-assist-card', { type: 'button', onClick: () => W.illustrate() },
        h('strong', null, 'Illustrate the scene'), h('span', null, 'A picture of the selection or the latest scene, alive in the reader.')),
      h('button.write-assist-card', { type: 'button', onClick: () => finishChapterTask(W, W.chapter()) },
        h('strong', null, 'Finish the chapter'), h('span', null, 'Title and summary, so later chapters remember it.'))),
    h('h3.write-ideas-h', null, 'Your tools'),
    () => {
      app.revision.get();
      const tools = app.presets.list('tool').filter((t) => t && t.id);
      if (!tools.length) {
        return EmptyState({
          icon: 'sliders', title: 'No custom tools yet', body: 'A tool is your own instruction, run on the selection or the end of the chapter.',
          action: { label: 'Make one in Presets', icon: 'sliders', onClick: () => app.navigate('#/presets') }, class: 'write-tools-empty'
        });
      }
      return h('div.write-assist-tools', null, tools.map((t) => Button({ label: t.name || 'Custom tool', icon: 'wand', size: 'sm', onClick: () => toolTask(W, t) })));
    });
}

/**
 * The tools panel.
 * @param {object} W
 * @returns {HTMLElement}
 */
export function ToolsPanel(W) {
  const tabs = Tabs({
    active: W.toolTab, size: 'sm', ariaLabel: 'Writing tools', class: 'write-tool-tabs',
    tabs: [{ id: 'beats', label: 'Beats' }, { id: 'brainstorm', label: 'Ideas' }, { id: 'twists', label: 'Twists' }, { id: 'assist', label: 'Assist' }]
  });
  const panel = h('div.write-tool-panel', { role: 'tabpanel' });
  const show = (id) => {
    clear(panel);
    panel.id = tabs.panelId(id);
    panel.setAttribute('aria-labelledby', tabs.tabId(id));
    panel.appendChild(id === 'beats' ? beatsTab(W) : id === 'brainstorm' ? brainstormTab(W) : id === 'twists' ? twistsTab(W) : assistTab(W));
  };
  const el = h('div.write-tools', null, tabs, panel);
  show(W.toolTab.peek());
  onCleanup(el, W.toolTab.subscribe((id) => show(id)));
  return el;
}

/** Excerpt used by "Illustrate the scene" when nothing is selected. */
export function sceneExcerpt(chapter) {
  return tailText(chapterText(chapter), 1200);
}
