// The manuscript of the Write view: one node per block, keyed by block id and patched in place (a
// save never tears down the passage being edited). Prose blocks read as typeset text and turn into
// a textarea on click; directions are a slim steer line, notes are author-only cards, pictures are
// living frames. Every block has its tools: versions, regenerate, edit, insert after, delete.

import { h, clear, prose, StreamText, IconButton, TextArea, Menu, toast, copyText, pickFile } from './kit.js';
import { blockText, newBlock } from '../core/schema.js';
import { regenerateBlock } from '../core/write.js';
import { LivingFrame, importImage } from './media.js';
import { versionLabel, stepVersion, applyEdit, mapNodesToRaw, activeIndex } from './write-model.js';

const LIVING_CAP = 6; // living image blocks per chapter; the rest show as still pictures

const KIND_LABEL = { prose: 'Passage', direction: 'Direction', note: 'Note', image: 'Picture' };

/** Re-render key: changes whenever what the block shows changes. */
function keyOf(b) {
  return `${b.kind}|${activeIndex(b)}|${(b.versions || []).length}|${b.assetId || ''}`;
}

/** Text nodes of a rendered prose body, in document order. */
function textNodes(root) {
  const out = [];
  const walk = root.ownerDocument.createTreeWalker(root, 4 /* SHOW_TEXT */);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) out.push(n);
  return out;
}

/**
 * Raw-text offset of a DOM point inside a rendered prose body, or -1 when it cannot be placed.
 * @param {HTMLElement} body element carrying `__map` ({ nodes, starts, raw })
 * @param {Node} node
 * @param {number} offset
 * @returns {number}
 */
export function pointToRaw(body, node, offset) {
  const map = body && body.__map;
  if (!map || !body.contains(node)) return -1;
  if (node.nodeType === 3) {
    const i = map.nodes.indexOf(node);
    if (i < 0 || map.starts[i] < 0) return -1;
    return map.starts[i] + Math.min(offset, node.data.length);
  }
  const r = body.ownerDocument.createRange();
  try {
    r.setStart(node, offset);
  } catch {
    return -1;
  }
  for (let i = 0; i < map.nodes.length; i++) {
    if (r.comparePoint(map.nodes[i], 0) >= 0) return map.starts[i];
  }
  return map.raw.length;
}

/**
 * Build the manuscript controller.
 * @param {object} W the Write view controller (see views/write.js)
 * @returns {object}
 */
export function createManuscript(W) {
  const { app } = W;
  const list = h('div.write-blocks', { role: 'list' });
  const recs = new Map(); // blockId -> rec
  let editing = null; // { id, ta, kind }

  const chapter = () => W.chapter();
  const findBlock = (id) => chapter().blocks.find((b) => b.id === id) || null;

  // ------------------------------------------------------------------------------------------
  // Bodies
  // ------------------------------------------------------------------------------------------
  const proseBody = (b, first) => {
    const raw = blockText(b);
    const body = h('div.write-prose.read', { class: { 'no-lead': !first }, dataset: { blockId: b.id } });
    if (raw.trim()) body.appendChild(prose(raw));
    else body.appendChild(h('p.write-prose-empty', null, 'Empty passage. Click to write.'));
    const nodes = textNodes(body);
    body.__map = { raw, nodes, starts: mapNodesToRaw(raw, nodes.map((n) => n.data)) };
    // Click without dragging: start editing at that spot.
    body.addEventListener('click', (e) => {
      if (e.target.closest('a, button')) return;
      const sel = globalThis.getSelection?.();
      if (sel && !sel.isCollapsed) return;
      let at = -1;
      if (sel && sel.rangeCount) at = pointToRaw(body, sel.anchorNode, sel.anchorOffset);
      beginEdit(b.id, at < 0 ? raw.length : at);
    });
    // Touch swipe between versions.
    let start = null;
    body.addEventListener('pointerdown', (e) => { start = e.pointerType === 'touch' ? { x: e.clientX, y: e.clientY } : null; });
    body.addEventListener('pointerup', (e) => {
      if (!start) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      start = null;
      if (Math.abs(dx) > 70 && Math.abs(dy) < 40) switchVersion(b.id, dx < 0 ? 1 : -1);
    });
    return body;
  };

  const directionBody = (b) => h('div.write-direction', { dataset: { blockId: b.id } },
    h('span.write-direction-mark', { 'aria-hidden': 'true' }, 'Steer'),
    h('button.write-direction-text', { type: 'button', title: 'Edit this direction', onClick: () => beginEdit(b.id) },
      blockText(b) || 'Empty direction'));

  const noteBody = (b) => h('div.write-note', { dataset: { blockId: b.id } },
    h('span.write-note-mark', null, 'Note', h('span.faint', null, ' · only you see this')),
    h('button.write-note-text', { type: 'button', onClick: () => beginEdit(b.id) },
      blockText(b) || 'Empty note. Click to write.'));

  const imageBody = (b, living, rec) => {
    const caption = blockText(b);
    const frame = LivingFrame(app, {
      assetId: b.assetId, preset: b.livingPresetId || undefined, hint: caption, ratio: '16 / 9', label: caption || 'Scene illustration',
      living: living ? undefined : false, class: 'write-figure-frame'
    });
    rec.frame = frame;
    return h('figure.write-figure', { dataset: { blockId: b.id } }, frame.el,
      caption ? h('figcaption.write-figure-cap', null, caption) : null);
  };

  // ------------------------------------------------------------------------------------------
  // Tools
  // ------------------------------------------------------------------------------------------
  const keepFocus = (e) => e.preventDefault();

  const moreMenu = (b) => (e) => Menu(e.currentTarget, [
    { label: 'Insert a note after', icon: 'pin', onClick: () => insertNew(b.id, 'note') },
    { label: 'Insert a direction after', icon: 'arrow-right', onClick: () => insertNew(b.id, 'direction') },
    { label: 'Illustrate this passage', icon: 'image', disabled: b.kind !== 'prose' || !blockText(b).trim(), onClick: () => W.illustrate(blockText(b), b.id) },
    { label: 'Insert a picture from file', icon: 'upload', onClick: () => uploadPicture(b.id) },
    { divider: true },
    b.kind === 'image'
      ? { label: 'Use as the story cover', icon: 'star', disabled: !b.assetId, onClick: () => { W.project.coverAssetId = b.assetId; W.save(); toast('Cover updated', { tone: 'ok', ms: 2000 }); } }
      : { label: 'Copy text', icon: 'copy', onClick: () => copyText(blockText(b)).then((ok) => ok && toast('Copied', { ms: 1500 })) },
    { divider: true },
    { label: `Delete ${KIND_LABEL[b.kind] ? KIND_LABEL[b.kind].toLowerCase() : 'block'}`, icon: 'trash', danger: true, onClick: () => removeBlock(b.id) }
  ], { align: 'end', label: KIND_LABEL[b.kind] || 'Block' });

  const tools = (b) => {
    const label = versionLabel(b);
    const items = [];
    if (b.kind === 'prose' && label) {
      items.push(h('div.write-ver', { role: 'group', 'aria-label': 'Versions' },
        IconButton({ icon: 'chevron-left', title: 'Previous version', size: 'sm', class: 'write-ver-prev', disabled: activeIndex(b) === 0, onClick: () => switchVersion(b.id, -1) }),
        h('span.write-ver-label', { 'aria-live': 'polite' }, label),
        IconButton({ icon: 'chevron-right', title: 'Next version', size: 'sm', class: 'write-ver-next', disabled: activeIndex(b) >= b.versions.length - 1, onClick: () => switchVersion(b.id, 1) })));
    }
    if (b.kind === 'prose') items.push(IconButton({ icon: 'refresh', title: 'Regenerate (keeps this version)', size: 'sm', class: 'write-regen', onClick: () => regenerate(b.id) }));
    if (b.kind !== 'image') items.push(IconButton({ icon: 'edit', title: 'Edit', size: 'sm', class: 'write-edit-btn', onClick: () => beginEdit(b.id) }));
    items.push(IconButton({ icon: 'more', title: 'More', size: 'sm', tipPos: 'left', class: 'write-more', onClick: moreMenu(b) }));
    const bar = h('div.write-block-tools', { class: { 'has-versions': !!label } }, items);
    bar.addEventListener('pointerdown', keepFocus);
    return bar;
  };

  // ------------------------------------------------------------------------------------------
  // Render
  // ------------------------------------------------------------------------------------------
  const build = (b, index, living) => {
    const rec = { id: b.id, key: keyOf(b), el: null, body: null, frame: null, extra: h('div.write-block-extra') };
    const firstProse = chapter().blocks.findIndex((x) => x.kind === 'prose') === index;
    rec.body = b.kind === 'prose' ? proseBody(b, firstProse)
      : b.kind === 'direction' ? directionBody(b)
        : b.kind === 'note' ? noteBody(b)
          : imageBody(b, living, rec);
    rec.el = h('div.write-block', {
      role: 'listitem', dataset: { blockId: b.id, kind: b.kind },
      onFocusin: () => W.current.set(b.id),
      onPointerdown: () => W.current.set(b.id)
    }, tools(b), rec.body, rec.extra);
    return rec;
  };

  const drop = (rec, keepExtra = false) => {
    if (rec.frame) rec.frame.destroy();
    if (keepExtra) rec.extra.remove(); // detach first so clear() does not dispose a preview we keep
    clear(rec.el);
    rec.el.remove();
  };

  /**
   * Patch the list to the current chapter. `force` (Set of block ids, or true for all) rebuilds
   * those nodes even when their key did not change.
   */
  const render = (force) => {
    const blocks = chapter().blocks;
    const keep = new Set(blocks.map((b) => b.id));
    for (const [id, rec] of recs) {
      if (!keep.has(id)) { drop(rec); recs.delete(id); }
    }
    let images = 0;
    blocks.forEach((b, i) => {
      const living = b.kind === 'image' ? images++ < LIVING_CAP : false;
      let rec = recs.get(b.id);
      const forced = force === true || (force instanceof Set && force.has(b.id));
      if (editing && editing.id === b.id && !forced) {
        // Never rebuild the block being edited.
      } else if (!rec || rec.key !== keyOf(b) || forced) {
        // Release the edit first: removing a focused textarea may fire blur, which commits.
        if (editing && editing.id === b.id) editing = null;
        const extra = rec ? rec.extra : null;
        if (rec) drop(rec, true);
        rec = build(b, i, living);
        // A preview open under this block survives a re-render of the block itself.
        if (extra && extra.firstChild) {
          rec.extra.replaceWith(extra);
          rec.extra = extra;
        }
        recs.set(b.id, rec);
      }
      if (list.children[i] !== rec.el) list.insertBefore(rec.el, list.children[i] || null);
    });
    while (list.children.length > blocks.length) list.lastChild.remove();
  };

  /** Throw away every node (chapter switch). */
  const reset = () => {
    if (editing) commitEdit();
    for (const rec of recs.values()) drop(rec);
    recs.clear();
    clear(list);
    render();
  };

  // ------------------------------------------------------------------------------------------
  // Edit in place
  // ------------------------------------------------------------------------------------------
  const commitEdit = () => {
    if (!editing) return false;
    const { id, ta } = editing;
    editing = null;
    const b = findBlock(id);
    if (!b) return false;
    const value = ta.value;
    let changed = false;
    if (!value.trim() && (b.kind === 'note' || b.kind === 'direction') && !blockText(b).trim()) {
      // An empty new note/direction is dropped rather than kept as a stub.
      chapter().blocks.splice(chapter().blocks.indexOf(b), 1);
      changed = true;
    } else {
      changed = applyEdit(b, value);
    }
    render(new Set([id]));
    if (changed) W.save();
    W.tick.update((n) => n + 1);
    return changed;
  };

  /**
   * Turn a text block into a textarea with the caret at `offset` (raw text offset).
   * @param {string} id
   * @param {number} [offset]
   */
  const beginEdit = (id, offset) => {
    if (editing && editing.id === id) return editing.ta;
    if (editing) commitEdit();
    const b = findBlock(id);
    const rec = recs.get(id);
    if (!b || !rec || b.kind === 'image') return null;
    const text = blockText(b);
    const ta = TextArea({
      value: text, autosize: true, rows: b.kind === 'prose' ? 3 : 1, maxRows: 400, read: b.kind === 'prose',
      ariaLabel: `Edit ${KIND_LABEL[b.kind].toLowerCase()}`, class: ['write-edit', `write-edit--${b.kind}`],
      placeholder: b.kind === 'note' ? 'A note for yourself. Never sent to the model.' : b.kind === 'direction' ? 'What should happen next' : 'Write'
    });
    ta.addEventListener('blur', () => { if (editing && editing.ta === ta) commitEdit(); });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ta.blur(); }
    });
    W.watchTextarea(ta, id);
    const wrap = h('div.write-editing', null, ta, h('div.write-edit-hint', null, 'Click outside or press Esc to keep it. Every edit is kept as a version.'));
    rec.body.replaceWith(wrap);
    rec.body = wrap;
    rec.el.classList.add('is-editing');
    editing = { id, ta, kind: b.kind };
    ta.resize();
    const at = Math.max(0, Math.min(text.length, Number.isFinite(offset) ? offset : text.length));
    try {
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(at, at);
    } catch { /* not focusable yet */ }
    return ta;
  };

  // ------------------------------------------------------------------------------------------
  // Block actions
  // ------------------------------------------------------------------------------------------
  const switchVersion = (id, dir) => {
    const b = findBlock(id);
    if (!b || !stepVersion(b, dir)) return;
    if (editing && editing.id === id) editing = null;
    render(new Set([id]));
    W.save();
    W.tick.update((n) => n + 1);
  };

  const regenerate = (id) => {
    if (editing) commitEdit();
    const ch = chapter();
    return app.task('Rewriting this passage', async (signal, task) => {
      const rec = recs.get(id);
      const st = StreamText({ typewriter: W.typewriter(), className: 'read no-lead write-stream' });
      if (rec) {
        rec.body.replaceWith(st.el);
        rec.body = st.el;
        rec.el.classList.add('is-streaming');
      }
      try {
        const b = await regenerateBlock(app.ctx, W.project, {
          chapterId: ch.id, blockId: id, signal,
          onDelta: (d) => st.push(d), onStatus: (q) => task.setStatus(W.queueText(q))
        });
        st.done();
        W.save();
        return b;
      } finally {
        if (W.chapter() === ch) render(new Set([id]));
        W.tick.update((n) => n + 1);
      }
    }).catch(() => null);
  };

  const insertBlock = (afterId, block) => {
    const blocks = chapter().blocks;
    const at = afterId ? blocks.findIndex((b) => b.id === afterId) : blocks.length - 1;
    blocks.splice(at < 0 ? blocks.length : at + 1, 0, block);
    render();
    W.tick.update((n) => n + 1);
    return block;
  };

  const insertNew = (afterId, kind) => {
    const block = insertBlock(afterId, newBlock(kind, ''));
    beginEdit(block.id);
  };

  const uploadPicture = async (afterId) => {
    const [file] = await pickFile({ accept: 'image/*' });
    if (!file) return;
    try {
      const img = await importImage(app, file, { project: W.project, caption: 'Uploaded picture', link: { type: 'chapter', id: chapter().id } });
      insertBlock(afterId, newBlock('image', '', { assetId: img.id }));
      W.save();
    } catch (err) {
      app.showError(err);
    }
  };

  const removeBlock = (id) => {
    if (editing && editing.id === id) editing = null;
    const ch = chapter();
    const at = ch.blocks.findIndex((b) => b.id === id);
    if (at < 0) return;
    const [gone] = ch.blocks.splice(at, 1);
    render();
    W.save();
    W.tick.update((n) => n + 1);
    toast(`${KIND_LABEL[gone.kind] || 'Block'} deleted`, {
      action: {
        label: 'Undo',
        onClick: () => {
          ch.blocks.splice(Math.min(at, ch.blocks.length), 0, gone);
          if (W.chapter() === ch) render();
          W.save();
          W.tick.update((n) => n + 1);
        }
      }
    });
  };

  return {
    el: list,
    render,
    reset,
    beginEdit,
    commitEdit,
    regenerate,
    insertBlock,
    removeBlock,
    switchVersion,
    editingId: () => (editing ? editing.id : null),
    rec: (id) => recs.get(id) || null,
    destroy: () => {
      if (editing) commitEdit();
      for (const rec of recs.values()) drop(rec);
      recs.clear();
    }
  };
}
