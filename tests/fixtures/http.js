// Test helpers: real Response objects with ReadableStream bodies and a recording fake fetch.
// (Not a test file: node --test only runs *.test.js.)

const enc = new TextEncoder();

/**
 * Split text into byte chunks at the given byte offsets (offsets may fall inside a multi-byte
 * UTF-8 character on purpose).
 */
export function splitBytes(text, offsets) {
  const bytes = enc.encode(text);
  const out = [];
  let prev = 0;
  for (const o of [...offsets, bytes.length]) {
    if (o > prev) out.push(bytes.slice(prev, o));
    prev = Math.max(prev, o);
  }
  return out;
}

/** Split bytes into fixed-size chunks. */
export function chunkEvery(text, size) {
  const bytes = enc.encode(text);
  const out = [];
  for (let i = 0; i < bytes.length; i += size) out.push(bytes.slice(i, i + size));
  return out;
}

/**
 * Response whose body streams the given chunks. With `hang: true` the stream never closes after
 * the chunks and errors with AbortError when `signal` aborts (like a real fetch body).
 */
export function streamResponse(chunks, { status = 200, headers = { 'content-type': 'text/event-stream' }, signal, hang = false } = {}) {
  const queue = chunks.map((c) => (typeof c === 'string' ? enc.encode(c) : c));
  const body = new ReadableStream({
    start(controller) {
      if (signal) {
        const fail = () => {
          try {
            controller.error(new DOMException('The operation was aborted.', 'AbortError'));
          } catch {
            /* already closed */
          }
        };
        if (signal.aborted) fail();
        else signal.addEventListener('abort', fail, { once: true });
      }
    },
    async pull(controller) {
      await Promise.resolve(); // each chunk is a separate read, without timer delays
      if (queue.length) {
        controller.enqueue(queue.shift());
      } else if (!hang) {
        controller.close();
      } else {
        await new Promise(() => {}); // never resolves; abort errors the stream instead
      }
    }
  });
  return new Response(body, { status, headers });
}

/** JSON Response. */
export function jsonResponse(obj, status = 200, headers = {}) {
  return new Response(typeof obj === 'string' ? obj : JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json', ...headers }
  });
}

/**
 * Recording fake fetch. `handler(call, index)` returns a Response (or throws / rejects).
 * Every call is recorded as { url, init, headers, body } with the JSON body parsed when possible.
 */
export function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, init = {}) => {
    let body = init.body;
    try {
      body = init.body ? JSON.parse(init.body) : undefined;
    } catch {
      /* not JSON */
    }
    const call = { url: String(url), init, headers: init.headers || {}, body, method: init.method || 'GET' };
    calls.push(call);
    return handler(call, calls.length - 1);
  };
  fn.calls = calls;
  return fn;
}

/** SSE text from a list of JSON objects (or raw strings), each as one `data:` event. */
export function sse(events, { eol = '\n', done = true } = {}) {
  const parts = events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}${eol}${eol}`);
  if (done) parts.push(`data: [DONE]${eol}${eol}`);
  return parts.join('');
}

/** A streamed chat.completion.chunk with a content delta. */
export function delta(content, extra = {}) {
  return { id: 'gen-1', object: 'chat.completion.chunk', model: 'test/model', choices: [{ index: 0, delta: { content }, finish_reason: null }], ...extra };
}
