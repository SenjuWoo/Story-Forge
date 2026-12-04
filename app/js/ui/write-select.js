// Selection tools of the Write view: a toolbar that appears over text selected inside one prose
// block (typeset or being edited) with Rewrite (modes and your own instruction), Describe (five
// senses), Expand, Shorten, custom tools and Illustrate. Results arrive as a preview under the
// block with Replace / Insert after / Copy / Discard; nothing is ever overwritten silently.

import { h, clear, Button, IconButton, Menu, StreamText, toast, copyText, promptDialog } from './kit.js';
import { blockText } from '../core/schema.js';
import { rewriteSelection, expandSelection, shortenSelection, describeSelection, runTool } from '../core/write.js';
import { REWRITE_MODES } from '../data/index.js';
import { pointToRaw } from './write-blocks.js';
import { normalizeRange, rangeStillValid, replaceRange, insertAfter, applyEdit, findPassage } from './write-model.js';

const SENSES = [
  { id: 'sight', label: 'Sight' }, { id: 'sound', label: 'Sound' }, { id: 'smell', label: 'Smell' },
  { id: 'taste', label: 'Taste' }, { id: 'touch', label: 'Touch' }, { id: 'metaphor', label: 'Figurative' }
];

/**
 * Selection controller.
 * @param {object} W Write view controller
 * @param {object} manuscript from createManuscript
 * @param {HTMLElement} page positioned container the toolbar floats in
 */
export function createSelection(W, manuscript, page) {
  const { app } = W;
  let range = null; // { blockId, start, end, text }
  let preview = null; // { blockId, el }

  const keepFocus = (e) => e.preventDefault();
  const block = (id) => W.chapter().blocks.find((b) => b.id === id) || null;

  // ------------------------------------------------------------------------------------------
  // Toolbar
  // ------------------------------------------------------------------------------------------
  const btn = (label, iconName, cls, onClick, title) => Button({ label, icon: iconName, size: 'sm', variant: 'quiet', class: cls, onClick, title });
  const toolbar = h('div.write-sel', { role: 'toolbar', 'aria-label': 'Selection tools', hidden: true },
    btn('Rewrite', 'wand', 'write-sel-rewrite', (e) => rewriteMenu(e.currentTarget)),
    btn('Describe', 'eye', 'write-sel-describe', () => describe()),
    btn('Expand', 'expand', 'write-sel-expand', () => runText('Expanding', 'Expand', (signal, r, onDelta) => expandSelection(app.ctx, W.project, { text: r.text, chapterId: W.chapter().id, signal, onDelta }))),
    btn('Shorten', 'shrink', 'write-sel-shorten', () => runText('Shortening', 'Shorten', (signal, r, onDelta) => shortenSelection(app.ctx, W.project, { text: r.text, chapterId: W.chapter().id, signal, onDelta }))),
    btn('Tools', 'sliders', 'write-sel-tools', (e) => toolsMenu(e.currentTarget)),
    h('span.write-sel-sep', { 'aria-hidden': 'true' }),
    IconButton({ icon: 'image', title: 'Illustrate this', size: 'sm', class: 'write-sel-illustrate', onClick: () => { const r = take(); if (r) W.illustrate(r.text, r.blockId); } }),
    IconButton({ icon: 'copy', title: 'Copy', size: 'sm', tipPos: 'left', onClick: () => { if (range) copyText(range.text).then((ok) => ok && toast('Copied', { ms: 1500 })); } }));
  toolbar.addEventListener('pointerdown', keepFocus);

  // Centred over the selection, kept inside the page, and flipped below it when the sticky bar
  // would cover it (a selection on the first visible line).
  const place = (rect) => {
    const pr = page.getBoundingClientRect();
    const half = Math.min(pr.width / 2, (toolbar.offsetWidth || 240) / 2 + 8);
    const x = Math.max(half, Math.min(pr.width - half, rect.left + rect.width / 2 - pr.left));
    const bar = page.parentElement && page.parentElement.querySelector('.write-bar');
    const ceiling = bar ? bar.getBoundingClientRect().bottom : pr.top;
    const below = rect.top - (toolbar.offsetHeight || 36) - 14 < ceiling;
    toolbar.classList.toggle('is-below', below);
    toolbar.style.left = `${x}px`;
    toolbar.style.top = `${Math.max(0, (below ? rect.top + rect.height : rect.top) - pr.top)}px`;
  };

  const show = (r, rect) => {
    range = r;
    W.selection.set(r);
    toolbar.hidden = false;
    place(rect);
  };

  const hide = () => {
    toolbar.hidden = true;
    range = null;
    W.selection.set(null);
  };

  /** The current range, committing an open edit first so offsets refer to the stored text. */
  const take = () => {
    if (!range) return null;
    const r = range;
    if (manuscript.editingId() === r.blockId) manuscript.commitEdit();
    const b = block(r.blockId);
    if (!b || !rangeStillValid(blockText(b), r)) {
      // The text moved under the selection: find the passage again.
      const again = b && findPassage(blockText(b), r.text);
      if (!again) { hide(); toast('That passage changed. Select it again.', { tone: 'warn' }); return null; }
      Object.assign(r, again, { text: blockText(b).slice(again.start, again.end) });
    }
    toolbar.hidden = true;
    return r;
  };

  // Typeset text: map the DOM selection back to raw offsets.
  const fromDocument = () => {
    const sel = globalThis.getSelection?.();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
    const a = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)?.closest('.write-prose');
    const f = sel.focusNode && (sel.focusNode.nodeType === 1 ? sel.focusNode : sel.focusNode.parentElement)?.closest('.write-prose');
    if (!a || a !== f || !manuscript.el.contains(a)) return false;
    const raw = a.__map ? a.__map.raw : '';
    let s = pointToRaw(a, sel.anchorNode, sel.anchorOffset);
    let e = pointToRaw(a, sel.focusNode, sel.focusOffset);
    if (s < 0 || e < 0) {
      const found = findPassage(raw, sel.toString());
      if (!found) return false;
      s = found.start;
      e = found.end;
    }
    const r = normalizeRange(raw, s, e);
    if (!r) return false;
    show({ blockId: a.dataset.blockId, ...r }, sel.getRangeAt(0).getBoundingClientRect());
    return true;
  };

  const onPageUp = (e) => {
    if (toolbar.contains(e.target) || (e.target.closest && e.target.closest('.write-edit, .write-preview'))) return;
    setTimeout(() => { if (!fromDocument() && !toolbar.contains(globalThis.document.activeElement)) hide(); }, 0);
  };
  const onPageDown = (e) => {
    if (!toolbar.hidden && !toolbar.contains(e.target)) hide();
  };
  page.addEventListener('mouseup', onPageUp);
  page.addEventListener('keyup', (e) => { if (e.shiftKey && !e.target.closest('textarea, input')) onPageUp(e); });
  page.addEventListener('pointerdown', onPageDown);

  /** Selection inside the edit textarea (exact offsets). */
  const watchTextarea = (ta, blockId) => {
    const check = (e) => {
      // setSelectionRange queues a native select event that can land after the edit closed.
      if (!ta.isConnected) return;
      const r = normalizeRange(ta.value, ta.selectionStart, ta.selectionEnd);
      if (!r) { if (range && range.blockId === blockId) hide(); return; }
      const rect = ta.getBoundingClientRect();
      const y = e && Number.isFinite(e.clientY) && e.type === 'mouseup' ? e.clientY - 12 : rect.top;
      const x = e && Number.isFinite(e.clientX) && e.type === 'mouseup' ? e.clientX : rect.left + rect.width / 2;
      show({ blockId, ...r }, { left: x, top: y, width: 0, height: 0 });
    };
    ta.addEventListener('select', check);
    ta.addEventListener('mouseup', check);
    ta.addEventListener('keyup', (e) => { if (e.shiftKey || e.key === 'Shift') check(e); });
  };

  // ------------------------------------------------------------------------------------------
  // Preview
  // ------------------------------------------------------------------------------------------
  const closePreview = () => {
    if (!preview) return;
    clear(preview.el);
    preview.el.remove();
    preview = null;
  };

  const slot = (blockId) => {
    const rec = manuscript.rec(blockId);
    return rec ? rec.extra : null;
  };

  const openPreview = (r, title) => {
    closePreview();
    const st = StreamText({ typewriter: W.typewriter(), className: 'read no-lead write-preview-text' });
    let result = '';
    const actions = h('div.write-preview-actions');
    const el = h('section.write-preview', { 'aria-label': title, 'aria-busy': 'true' },
      h('header.write-preview-head', null, h('span.write-preview-kicker', null, title),
        h('span.write-preview-src', null, `“${r.text.length > 90 ? `${r.text.slice(0, 88)}…` : r.text}”`)),
      st.el, actions);
    const target = slot(r.blockId);
    if (target) target.appendChild(el);
    preview = { blockId: r.blockId, el };

    const apply = (mode) => {
      const b = block(r.blockId);
      if (!b || !result) return;
      const text = blockText(b);
      const valid = rangeStillValid(text, r);
      if (mode === 'replace' && !valid) { toast('The passage changed since you selected it. Use Insert after or Copy.', { tone: 'warn' }); return; }
      const next = mode === 'replace' ? replaceRange(text, r.start, r.end, result) : insertAfter(text, valid ? r.end : text.length, result);
      closePreview();
      if (applyEdit(b, next)) {
        manuscript.render(new Set([b.id]));
        W.save();
        W.tick.update((n) => n + 1);
      }
      hide();
    };
    const finish = (text) => {
      result = String(text || '').trim();
      st.set(result);
      st.done();
      el.setAttribute('aria-busy', 'false');
      const b = block(r.blockId);
      const valid = b && rangeStillValid(blockText(b), r);
      clear(actions);
      actions.append(
        Button({ label: 'Replace', icon: 'check', variant: 'primary', size: 'sm', class: 'write-preview-replace', disabled: !valid || !result, onClick: () => apply('replace') }),
        Button({ label: 'Insert after', icon: 'plus', size: 'sm', class: 'write-preview-insert', disabled: !result, onClick: () => apply('insert') }),
        Button({ label: 'Copy', icon: 'copy', size: 'sm', variant: 'quiet', onClick: () => copyText(result).then((ok) => ok && toast('Copied', { ms: 1500 })) }),
        h('span.grow'),
        Button({ label: 'Discard', icon: 'x', size: 'sm', variant: 'quiet', class: 'write-preview-discard', onClick: closePreview }));
      // A long block can leave the preview below the fold (phones): bring the result and its buttons into view.
      if (el.isConnected) el.scrollIntoView({ block: 'nearest' });
    };
    const stopped = (why) => {
      st.done();
      el.setAttribute('aria-busy', 'false');
      clear(actions);
      actions.append(h('span.write-preview-note', null, why), h('span.grow'),
        Button({ label: 'Discard', icon: 'x', size: 'sm', variant: 'quiet', class: 'write-preview-discard', onClick: closePreview }));
    };
    actions.append(h('span.write-preview-note', null, 'Writing…'));
    return { st, finish, stopped, el };
  };

  /**
   * Run a text tool on the current selection and show the result as a preview.
   * @param {string} label task label
   * @param {string} title preview title
   * @param {(signal: AbortSignal, r: object, onDelta: Function) => Promise<string>} call
   */
  const runText = (label, title, call) => {
    const r = take();
    if (!r) return null;
    let pv = null;
    return app.task(label, async (signal) => {
      pv = openPreview(r, title);
      const text = await call(signal, r, (d) => pv.st.push(d));
      pv.finish(text);
      return text;
    }).then((text) => {
      if (text === undefined && pv) pv.stopped('Stopped.');
      return text;
    }, () => {
      if (pv) pv.stopped('That did not work. The error has the details.');
      return null;
    });
  };

  const rewrite = (modeId, how) => {
    const mode = REWRITE_MODES.find((m) => m.id === modeId);
    const title = how ? 'Rewrite · your instruction' : `Rewrite · ${mode ? mode.name : 'rewrite'}`;
    return runText('Rewriting', title, (signal, r, onDelta) => rewriteSelection(app.ctx, W.project, { text: r.text, modeId, how, chapterId: W.chapter().id, signal, onDelta }));
  };

  const rewriteMenu = (anchor) => {
    const saved = range;
    Menu(anchor, [
      ...REWRITE_MODES.map((m) => ({ label: m.name, hint: '', onClick: () => { range = saved; rewrite(m.id); } })),
      { divider: true },
      {
        label: 'Your own instruction…', icon: 'edit',
        onClick: async () => {
          const how = await promptDialog({ title: 'Rewrite with your own instruction', label: 'How should it change?', multiline: true, placeholder: 'Make her colder. Cut the adverbs. Put it in the rain.', confirmLabel: 'Rewrite' });
          if (how && how.trim()) { range = saved; rewrite(null, how.trim()); }
        }
      }
    ], { label: 'Rewrite modes' });
  };

  const toolsMenu = (anchor) => {
    const saved = range;
    const list = app.presets.list('tool').filter((t) => t && t.id);
    Menu(anchor, list.length
      ? list.map((t) => ({
        label: t.name || 'Custom tool', hint: t.needsSelection ? '' : '',
        onClick: () => { range = saved; runText(t.name || 'Running a tool', t.name || 'Custom tool', (signal, r, onDelta) => runTool(app.ctx, W.project, { tool: t, text: r.text, chapterId: W.chapter().id, signal, onDelta })); }
      }))
      : [{ label: 'No custom tools yet', disabled: true }, { divider: true }, { label: 'Make one in Presets', icon: 'sliders', onClick: () => app.navigate('#/presets') }],
    { label: 'Custom tools' });
  };

  // ------------------------------------------------------------------------------------------
  // Describe: the five senses
  // ------------------------------------------------------------------------------------------
  const describe = () => {
    const r = take();
    if (!r) return null;
    let pv = null;
    return app.task('Describing the moment', async (signal) => {
      closePreview();
      const body = h('div.write-senses', null, h('p.write-preview-note', null, 'Looking closer…'));
      const el = h('section.write-preview.write-preview--senses', { 'aria-label': 'Describe' },
        h('header.write-preview-head', null, h('span.write-preview-kicker', null, 'Describe'),
          h('span.write-preview-src', null, 'Click a line to insert it after the selection.')),
        body,
        h('div.write-preview-actions', null, h('span.grow'),
          Button({ label: 'Done', icon: 'check', size: 'sm', variant: 'quiet', class: 'write-preview-discard', onClick: closePreview })));
      const target = slot(r.blockId);
      if (target) target.appendChild(el);
      preview = { blockId: r.blockId, el };
      pv = body;
      const d = await describeSelection(app.ctx, W.project, { text: r.text, chapterId: W.chapter().id, signal });
      let at = r.end;
      clear(body);
      const groups = SENSES.filter((s) => (d[s.id] || []).length).map((s) => h('div.write-sense', null,
        h('h4.write-sense-h', null, s.label),
        h('ul.write-sense-list', null, d[s.id].map((line) => h('li', null, h('button.write-sense-line', {
          type: 'button',
          onClick: (e) => {
            const b = block(r.blockId);
            if (!b) return;
            const text = blockText(b);
            const pos = Math.min(at, text.length);
            const next = insertAfter(text, pos, line);
            const found = next.indexOf(line, Math.max(0, pos - 1));
            at = found >= 0 ? found + line.length : next.length;
            if (applyEdit(b, next)) {
              manuscript.render(new Set([b.id]));
              W.save();
              W.tick.update((n) => n + 1);
            }
            e.currentTarget.classList.add('is-used');
          }
        }, line))))));
      body.append(...(groups.length ? groups : [h('p.write-preview-note', null, 'Nothing came back. Try a longer passage.')]));
      return d;
    }).catch(() => {
      if (pv) { clear(pv); pv.append(h('p.write-preview-note', null, 'That did not work. The error has the details.')); }
      return null;
    });
  };

  return {
    toolbar,
    watchTextarea,
    hide,
    rewrite,
    closePreview,
    hasPreview: () => !!preview,
    isOpen: () => !toolbar.hidden,
    destroy: () => {
      page.removeEventListener('mouseup', onPageUp);
      page.removeEventListener('pointerdown', onPageDown);
      closePreview();
    }
  };
}
