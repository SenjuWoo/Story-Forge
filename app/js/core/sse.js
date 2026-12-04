// Server-Sent Events parsing for streamed chat completions.
// Follows the WHATWG event-stream rules that matter for LLM providers: comment lines are ignored,
// CR, LF and CRLF all end a line (even when CR and LF arrive in different chunks), multiple `data:`
// lines join with '\n', and a blank line dispatches the event.

/**
 * Incremental SSE parser.
 * `feed()` accepts strings or raw bytes (Uint8Array); bytes are decoded with a streaming UTF-8
 * decoder, so a chunk may end in the middle of a multi-byte character. `end()` flushes a final
 * event that was not followed by a blank line (several providers close the stream that way).
 * Comment lines (`: text`) are not events; pass `onComment(text)` (or `{ onComment }`) to see
 * them (AI Horde reports its queue as `: horde queue_position=3 wait_time=40`). The text has
 * the colon and one following space removed.
 * @param {(ev: { event: string, data: string, id?: string }) => void} onEvent
 * @param {((text: string) => void) | { onComment?: (text: string) => void }} [onComment]
 * @returns {{ feed(chunk: string|Uint8Array): void, end(): void }}
 */
export function createSSEParser(onEvent, onComment) {
  const commentFn = typeof onComment === 'function' ? onComment
    : (onComment && typeof onComment.onComment === 'function' ? onComment.onComment : null);
  let buf = '';
  let skipLF = false; // previous chunk ended with CR; a leading LF belongs to that line ending
  let first = true;
  let decoder = null;
  let dataLines = [];
  let eventName = '';
  let lastId = undefined;

  const dispatch = () => {
    if (dataLines.length) {
      const ev = { event: eventName || 'message', data: dataLines.join('\n') };
      if (lastId !== undefined) ev.id = lastId;
      onEvent(ev);
    }
    dataLines = [];
    eventName = '';
  };

  const line = (l) => {
    if (l === '') {
      dispatch();
      return;
    }
    if (l[0] === ':') { // comment, e.g. ": OPENROUTER PROCESSING"
      if (commentFn) commentFn(l[1] === ' ' ? l.slice(2) : l.slice(1));
      return;
    }
    const colon = l.indexOf(':');
    let field = l;
    let value = '';
    if (colon >= 0) {
      field = l.slice(0, colon);
      value = l.slice(colon + 1);
      if (value[0] === ' ') value = value.slice(1);
    }
    if (field === 'data') dataLines.push(value);
    else if (field === 'event') eventName = value;
    else if (field === 'id') lastId = value;
    // `retry` and unknown fields are ignored.
  };

  const drain = () => {
    let start = 0;
    for (let i = 0; i < buf.length; i++) {
      const ch = buf.charCodeAt(i);
      if (ch === 10 || ch === 13) {
        line(buf.slice(start, i));
        if (ch === 13) {
          if (i + 1 < buf.length) {
            if (buf.charCodeAt(i + 1) === 10) i++;
          } else {
            skipLF = true;
          }
        }
        start = i + 1;
      }
    }
    buf = buf.slice(start);
  };

  return {
    feed(chunk) {
      let text;
      if (typeof chunk === 'string') {
        text = chunk;
      } else {
        if (!decoder) decoder = new TextDecoder('utf-8');
        text = decoder.decode(chunk, { stream: true });
      }
      if (!text) return;
      if (skipLF) {
        skipLF = false;
        if (text.charCodeAt(0) === 10) text = text.slice(1);
      }
      if (first) {
        first = false;
        if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
      }
      buf += text;
      drain();
    },
    end() {
      if (decoder) {
        const tail = decoder.decode();
        if (tail) {
          buf += tail;
          drain();
        }
      }
      if (buf) {
        line(buf);
        buf = '';
      }
      dispatch();
    }
  };
}

/**
 * Async generator of `data` strings from a fetch Response body. Yields every event's data,
 * including the literal '[DONE]' sentinel (the consumer decides when to stop). Cancels the body
 * reader when the consumer stops early.
 * @param {Response} response
 * @returns {AsyncGenerator<string>}
 */
export async function* readSSE(response) {
  if (!response || !response.body) return;
  const reader = response.body.getReader();
  const queue = [];
  const parser = createSSEParser((ev) => queue.push(ev.data));
  let done = false;
  try {
    while (!done) {
      const r = await reader.read();
      if (r.done) {
        done = true;
        parser.end();
      } else {
        parser.feed(r.value);
      }
      while (queue.length) yield queue.shift();
    }
  } finally {
    if (!done) {
      try {
        await reader.cancel();
      } catch {
        /* the body may already be errored */
      }
    }
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }
}
