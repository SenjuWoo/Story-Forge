// Separating model "thinking" (<think>..</think>, <thinking>..</thinking>) from the answer.
// stripThinking works on finished text; createThinkSplitter routes a live stream so the UI never
// shows reasoning as prose. Re-exported by llm.js.

const BLOCK_RE = /<(think|thinking)>([\s\S]*?)<\/\1>/gi;
const OPEN_RE = /<(think|thinking)>/i;
const ORPHAN_CLOSE_RE = /<\/(think|thinking)>/gi;

/**
 * Split thinking from the answer. Handles complete blocks, an unclosed opening tag (everything
 * after it is thinking, e.g. output cut off while reasoning) and an orphan closing tag with no
 * opening (templates that put `<think>` in the prompt: everything before it is thinking).
 * When nothing was removed the text is returned unchanged (no trimming).
 * @param {string} text
 * @returns {{ text: string, thinking: string }}
 */
export function stripThinking(text) {
  const src = text === null || text === undefined ? '' : String(text);
  const thoughts = [];
  let out = src.replace(BLOCK_RE, (_, _tag, inner) => {
    thoughts.push(inner.trim());
    return '';
  });
  const open = OPEN_RE.exec(out);
  if (open) {
    thoughts.push(out.slice(open.index + open[0].length).trim());
    out = out.slice(0, open.index);
  }
  let lastClose = -1;
  let closeLen = 0;
  let m;
  ORPHAN_CLOSE_RE.lastIndex = 0;
  while ((m = ORPHAN_CLOSE_RE.exec(out))) {
    lastClose = m.index;
    closeLen = m[0].length;
  }
  if (lastClose >= 0) {
    thoughts.unshift(out.slice(0, lastClose).replace(ORPHAN_CLOSE_RE, '').trim());
    out = out.slice(lastClose + closeLen);
  }
  if (out === src) return { text: src, thinking: '' };
  return { text: out.trim(), thinking: thoughts.filter(Boolean).join('\n\n') };
}

const OPEN_TAGS = ['<think>', '<thinking>'];

/** Length of the longest suffix of `s` that is a proper prefix of one of `tags` (case-insensitive). */
function partialTagSuffix(s, tags) {
  const lower = s.slice(-12).toLowerCase();
  for (let len = Math.min(lower.length, 11); len > 0; len--) {
    const tail = lower.slice(lower.length - len);
    if (tags.some((t) => t.length > len && t.startsWith(tail))) return len;
  }
  return 0;
}

/**
 * Streaming splitter: `push(chunk)` routes text outside think tags to `onText` and text inside to
 * `onThink`; tags split across chunks are held back until they resolve. `end()` flushes.
 * An orphan closing tag cannot be undone once its preceding text was streamed; the final result
 * text (stripThinking of the whole output) is authoritative.
 * @param {{ onText: (s: string) => void, onThink: (s: string) => void }} sinks
 * @returns {{ push(chunk: string): void, end(): void }}
 */
export function createThinkSplitter({ onText, onThink }) {
  let buf = '';
  let inThink = false;
  let closeTag = '';
  let trimNext = false; // drop the whitespace a model puts right after </think>

  const emitText = (s) => {
    if (trimNext) {
      s = s.replace(/^\s+/, '');
      if (!s) return;
      trimNext = false;
    }
    if (s) onText(s);
  };

  const run = (final) => {
    for (;;) {
      if (!inThink) {
        const m = OPEN_RE.exec(buf);
        if (m) {
          emitText(buf.slice(0, m.index));
          inThink = true;
          closeTag = `</${m[1].toLowerCase()}>`;
          buf = buf.slice(m.index + m[0].length);
          continue;
        }
        const hold = final ? 0 : partialTagSuffix(buf, OPEN_TAGS);
        emitText(buf.slice(0, buf.length - hold));
        buf = buf.slice(buf.length - hold);
        return;
      }
      const idx = buf.toLowerCase().indexOf(closeTag);
      if (idx >= 0) {
        if (idx > 0) onThink(buf.slice(0, idx));
        buf = buf.slice(idx + closeTag.length);
        inThink = false;
        trimNext = true;
        continue;
      }
      const hold = final ? 0 : partialTagSuffix(buf, [closeTag]);
      const out = buf.slice(0, buf.length - hold);
      if (out) onThink(out);
      buf = buf.slice(buf.length - hold);
      return;
    }
  };

  return {
    push(chunk) {
      if (!chunk) return;
      buf += chunk;
      run(false);
    },
    end() {
      run(true);
    }
  };
}
