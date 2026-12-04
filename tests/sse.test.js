import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as sseMod from '../app/js/core/sse.js';
import { createSSEParser, readSSE } from '../app/js/core/sse.js';
import { splitBytes, streamResponse, chunkEvery } from './fixtures/http.js';

test('exports the frozen names', () => {
  assert.equal(typeof sseMod.createSSEParser, 'function');
  assert.equal(typeof sseMod.readSSE, 'function');
});

function collect(chunks) {
  const events = [];
  const p = createSSEParser((e) => events.push(e));
  for (const c of chunks) p.feed(c);
  p.end();
  return events;
}

test('basic events, comments ignored, event names and ids', () => {
  const text = ': OPENROUTER PROCESSING\n\ndata: {"a":1}\n\nevent: ping\nid: 7\ndata: x\n\n';
  const ev = collect([text]);
  assert.deepEqual(ev, [{ event: 'message', data: '{"a":1}' }, { event: 'ping', data: 'x', id: '7' }]);
});

test('CRLF, lone CR and CR/LF split across chunks', () => {
  assert.deepEqual(collect(['data: a\r\n\r\ndata: b\r\rdata: c\n\n']).map((e) => e.data), ['a', 'b', 'c']);
  // CR at the end of one chunk, LF at the start of the next must count as one line ending
  assert.deepEqual(collect(['data: a\r', '\n\r', '\ndata: b\r\n\r\n']).map((e) => e.data), ['a', 'b']);
});

test('multi-line data joins with \\n; no space after colon is fine', () => {
  assert.deepEqual(collect(['data:line1\ndata: line2\n\n']).map((e) => e.data), ['line1\nline2']);
});

test('chunks split anywhere, including mid-codepoint (bytes)', () => {
  const text = 'data: {"t":"héllo 世界 🙂"}\n\ndata: [DONE]\n\n';
  const bytes = new TextEncoder().encode(text);
  // every possible single split point
  for (let i = 1; i < bytes.length; i++) {
    const ev = collect([bytes.slice(0, i), bytes.slice(i)]);
    assert.deepEqual(ev.map((e) => e.data), ['{"t":"héllo 世界 🙂"}', '[DONE]'], `split at ${i}`);
  }
  // one byte at a time
  assert.equal(collect(chunkEvery(text, 1)).length, 2);
});

test('end() flushes a final event without a trailing blank line; BOM stripped', () => {
  assert.deepEqual(collect(['﻿data: last']).map((e) => e.data), ['last']);
});

test('readSSE yields data strings from a Response body', async () => {
  const text = ': keepalive\n\ndata: one\n\ndata: tw' + 'o\n\ndata: [DONE]\n\n';
  const res = streamResponse(splitBytes(text, [3, 17, 25]));
  const out = [];
  for await (const d of readSSE(res)) out.push(d);
  assert.deepEqual(out, ['one', 'two', '[DONE]']);
});

test('readSSE cancels the body when the consumer stops early', async () => {
  const res = streamResponse(['data: a\n\n', 'data: b\n\n'], { hang: true });
  for await (const d of readSSE(res)) {
    assert.equal(d, 'a');
    break;
  }
  assert.equal(res.bodyUsed, true);
});

test('onComment receives comment lines (SPEC 6.15), events are unaffected', () => {
  const events = [];
  const comments = [];
  const p = createSSEParser((e) => events.push(e.data), (c) => comments.push(c));
  p.feed(': horde queue_position=3 wait_time=40\n\n:keepalive\r\ndata: {"a":1}\n\n');
  p.end();
  assert.deepEqual(comments, ['horde queue_position=3 wait_time=40', 'keepalive']);
  assert.deepEqual(events, ['{"a":1}']);
  const viaObject = [];
  const q = createSSEParser(() => {}, { onComment: (c) => viaObject.push(c) });
  q.feed(': OPENROUTER PROCESSING\n\n');
  assert.deepEqual(viaObject, ['OPENROUTER PROCESSING']);
});
