// Chapters panel of the Write view: the chapter list with word counts and summaries, add, rename,
// reorder, finish (title + summary), turn into a visual novel or a manga page, delete.

import { h, IconButton, Button, Menu, confirmDialog, promptDialog, toast } from './kit.js';
import { finishChapter, newChapter } from '../core/write.js';
import { chapterWords, storyWords, wordsLabel, readingTime, chapterBlurb, moveItem } from './write-model.js';

/**
 * Rename a chapter through a prompt. Resolves true when the title changed.
 * @param {object} W
 * @param {object} ch
 */
export async function renameChapter(W, ch) {
  const title = await promptDialog({ title: 'Rename chapter', label: 'Title', value: ch.title || '', confirmLabel: 'Rename' });
  if (title === null || !title.trim() || title.trim() === ch.title) return false;
  ch.title = title.trim().slice(0, 160);
  W.save();
  W.tick.update((n) => n + 1);
  return true;
}

/**
 * Title and summarise a chapter with the model (memory.chapter). The summary feeds later chapters.
 * @param {object} W
 * @param {object} ch
 */
export function finishChapterTask(W, ch) {
  const { app } = W;
  return app.task('Summing up the chapter', async (signal) => {
    const done = await finishChapter(app.ctx, W.project, ch.id, { signal });
    W.save();
    W.tick.update((n) => n + 1);
    toast(`${done.title || 'Chapter'} is summed up. Later chapters remember it.`, { tone: 'ok' });
    return done;
  }).catch(() => null);
}

/**
 * Add a chapter after the current one's list and switch to it.
 * @param {object} W
 */
export function addChapter(W) {
  const ch = newChapter(W.project);
  W.save();
  W.setChapter(ch.id);
  return ch;
}

/**
 * Chapter actions menu items (shared by the panel and the Write header).
 * @param {object} W
 * @param {object} ch
 * @returns {object[]}
 */
export function chapterMenuItems(W, ch) {
  const { app, project } = W;
  const list = project.story.chapters;
  const i = list.indexOf(ch);
  return [
    { label: 'Rename', icon: 'edit', onClick: () => renameChapter(W, ch) },
    { label: 'Finish chapter', icon: 'check', hint: 'title + summary', onClick: () => finishChapterTask(W, ch) },
    { divider: true },
    { label: 'Move up', icon: 'arrow-up', disabled: i <= 0, onClick: () => { if (moveItem(list, i, i - 1)) { W.save(); W.tick.update((n) => n + 1); } } },
    { label: 'Move down', icon: 'arrow-down', disabled: i < 0 || i >= list.length - 1, onClick: () => { if (moveItem(list, i, i + 1)) { W.save(); W.tick.update((n) => n + 1); } } },
    { divider: true },
    { label: 'Turn into a visual novel', icon: 'theater', onClick: () => app.navigate(`#/p/${project.id}/vn?from=chapter:${ch.id}`) },
    { label: 'Turn into a manga page', icon: 'grid', onClick: () => app.navigate(`#/p/${project.id}/manga?from=chapter:${ch.id}`) },
    { divider: true },
    {
      label: 'Delete chapter', icon: 'trash', danger: true, disabled: list.length <= 1,
      hint: list.length <= 1 ? 'the only chapter' : '',
      onClick: async () => {
        const ok = await confirmDialog({
          title: `Delete “${ch.title || 'this chapter'}”?`,
          body: `Its ${wordsLabel(chapterWords(ch))} and every version go with it. This cannot be undone.`,
          confirmLabel: 'Delete chapter', danger: true
        });
        if (!ok) return;
        const at = list.indexOf(ch);
        if (at < 0) return;
        list.splice(at, 1);
        for (const b of project.story.outline) if (b.chapterId === ch.id) b.chapterId = null;
        const next = list[Math.max(0, at - 1)];
        project.story.activeChapterId = next ? next.id : null;
        W.save();
        if (next) W.setChapter(next.id);
      }
    }
  ];
}

/**
 * The chapters panel.
 * @param {object} W
 * @returns {HTMLElement}
 */
export function ChaptersPanel(W) {
  const { project } = W;
  const row = (ch, i) => {
    const current = W.chapterSig.get() === ch;
    const words = chapterWords(ch);
    const blurb = chapterBlurb(ch, 96);
    return h('li.write-chapter', { dataset: { chapterId: ch.id }, 'aria-current': current ? 'true' : null },
      h('button.write-chapter-open', { type: 'button', onClick: () => W.setChapter(ch.id) },
        h('span.write-chapter-num', null, String(i + 1)),
        h('span.write-chapter-text', null,
          h('span.write-chapter-title', null, ch.title || `Chapter ${i + 1}`),
          h('span.write-chapter-meta', null, words ? wordsLabel(words) : 'empty', ch.summary ? h('span.write-chapter-done', { title: 'Summed up' }, ' · summed up') : null),
          blurb ? h('span.write-chapter-blurb', null, blurb) : null)),
      IconButton({ icon: 'more', title: 'Chapter actions', size: 'sm', tipPos: 'left', class: 'write-chapter-more', onClick: (e) => Menu(e.currentTarget, chapterMenuItems(W, ch), { align: 'end', label: ch.title || 'Chapter' }) }));
  };
  return h('div.write-chapters', null,
    h('header.write-panel-head', null,
      h('h2.write-panel-title', null, 'Chapters'),
      IconButton({ icon: 'plus', title: 'New chapter', size: 'sm', tipPos: 'left', class: 'write-chapter-add', onClick: () => addChapter(W) })),
    h('ol.write-chapter-list', null, () => {
      W.tick.get();
      W.chapterSig.get();
      return project.story.chapters.map(row);
    }),
    h('footer.write-panel-foot', null, () => {
      W.tick.get();
      const w = storyWords(project);
      return [
        h('span', null, `${project.story.chapters.length} ${project.story.chapters.length === 1 ? 'chapter' : 'chapters'} · ${wordsLabel(w)}`),
        w ? h('span.faint', null, readingTime(w)) : null
      ];
    }),
    Button({ label: 'New chapter', icon: 'plus', size: 'sm', variant: 'quiet', class: 'write-chapter-new', onClick: () => addChapter(W) }));
}
