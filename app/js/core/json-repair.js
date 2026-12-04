// Lenient JSON parser for model output. Used by json.js; not part of the frozen API.
//
// Parses directly instead of rewriting text, so every repair is local and predictable:
// comments, trailing or missing commas, single/smart/backtick quotes, unquoted keys, bare-word
// values, Python literals, raw newlines in strings, unescaped inner quotes (by lookahead), and
// truncation (open strings are closed, open containers are closed, a dangling key or a
// half-written literal is dropped).

const OPEN_TO_CLOSE = { '"': ['"'], "'": ["'"], '`': ['`'], '“': ['”', '“'], '”': ['”'], '‘': ['’', '‘'], '’': ['’'] };
const QUOTES = Object.keys(OPEN_TO_CLOSE);
const LITERALS = { true: true, false: false, null: null, True: true, False: false, None: null, undefined: null, NaN: null, Infinity: null };

class ParseFail extends Error {}

// Marker for a value that was cut off before it became meaningful (dropped by the container).
const DROP = Symbol('drop');

/**
 * Parse `text` starting at `start` (which must be '{' or '['), tolerating the damage listed above.
 * @param {string} text
 * @param {number} start
 * @returns {{ value: unknown, end: number, truncated: boolean }}
 * @throws {Error} when the text cannot be read as a JSON container
 */
export function lenientParse(text, start) {
  const s = text;
  let i = start;
  let truncated = false;

  const eof = () => i >= s.length;

  function skip() {
    for (;;) {
      while (i < s.length && /\s/.test(s[i])) i++;
      if (s[i] === '/' && s[i + 1] === '/') {
        while (i < s.length && s[i] !== '\n') i++;
      } else if (s[i] === '/' && s[i + 1] === '*') {
        const end = s.indexOf('*/', i + 2);
        i = end < 0 ? s.length : end + 2;
      } else if (s[i] === '#' && /^#[^\S\n]/.test(s.slice(i, i + 2))) {
        while (i < s.length && s[i] !== '\n') i++; // YAML/Python-style comment line
      } else {
        return;
      }
    }
  }

  // Next non-space character after position p on the same logical stretch (spaces/tabs only;
  // a newline counts as a delimiter so a missing comma at a line end still closes a string).
  function closesAt(p) {
    let k = p;
    while (k < s.length && (s[k] === ' ' || s[k] === '\t')) k++;
    if (k >= s.length) return true;
    const c = s[k];
    return c === ',' || c === '}' || c === ']' || c === ':' || c === '\n' || c === '\r' || (c === '/' && (s[k + 1] === '/' || s[k + 1] === '*'));
  }

  function parseString() {
    const open = s[i];
    const closers = OPEN_TO_CLOSE[open];
    i++;
    let out = '';
    let firstCandidate = -1;
    let outAtCandidate = '';
    while (i < s.length) {
      const c = s[i];
      if (c === '\\') {
        const n = s[i + 1];
        if (n === undefined) {
          i++;
          break;
        }
        i += 2;
        if (n === 'n') out += '\n';
        else if (n === 't') out += '\t';
        else if (n === 'r') out += '\r';
        else if (n === 'b') out += '\b';
        else if (n === 'f') out += '\f';
        else if (n === 'u') {
          const hex = s.slice(i, i + 4);
          if (/^[0-9a-fA-F]{4}$/.test(hex)) {
            out += String.fromCharCode(parseInt(hex, 16));
            i += 4;
          } else if (i >= s.length || hex.length < 4) {
            i = s.length; // truncated escape
          } else {
            out += 'u';
          }
        } else out += n;
        continue;
      }
      if (closers.includes(c)) {
        if (closesAt(i + 1)) {
          i++;
          return { value: out, cut: false };
        }
        // Possibly an unescaped quote inside the text; remember it in case nothing better comes.
        if (firstCandidate < 0) {
          firstCandidate = i;
          outAtCandidate = out;
        }
      }
      out += c;
      i++;
    }
    if (firstCandidate >= 0) {
      i = firstCandidate + 1;
      return { value: outAtCandidate, cut: false };
    }
    truncated = true;
    return { value: out, cut: true };
  }

  function parseNumberOrWord(inArray) {
    const m = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(s.slice(i, i + 64));
    if (m) {
      const after = s[i + m[0].length];
      if (after === undefined || /[\s,\]}\/]/.test(after)) {
        i += m[0].length;
        if (i >= s.length && /[eE.+-]$/.test(m[0]) && !/\d$/.test(m[0])) truncated = true;
        const n = Number(m[0].replace(/^\+/, '').replace(/\.$/, '').replace(/[eE][+-]?$/, ''));
        return Number.isFinite(n) ? n : DROP;
      }
    }
    // Bare word: a literal, or (inside objects only) an unquoted string running to the delimiter.
    const w = /^[^,\]}\n\r]*/.exec(s.slice(i))[0];
    const word = w.trim();
    const bare = word.replace(/\s*\/[/*].*$/, '');
    if (Object.prototype.hasOwnProperty.call(LITERALS, bare)) {
      i += w.indexOf(bare) + bare.length;
      return LITERALS[bare];
    }
    if (i + w.length >= s.length) {
      // Cut off mid-word: a partial literal or number is meaningless, drop it.
      truncated = true;
      i = s.length;
      if (!bare || /^[+-]?\.?$/.test(bare) || Object.keys(LITERALS).some((k) => k.startsWith(bare))) return DROP;
      if (inArray) throw new ParseFail('bare word in array');
      return bare;
    }
    if (inArray || !bare) throw new ParseFail(`unexpected text at ${i}`);
    i += w.length;
    return bare;
  }

  function parseValue(inArray) {
    skip();
    if (eof()) {
      truncated = true;
      return DROP;
    }
    const c = s[i];
    if (c === '{') return parseObject();
    if (c === '[') return parseArray();
    if (QUOTES.includes(c)) return parseString().value;
    return parseNumberOrWord(inArray);
  }

  function parseKey() {
    const c = s[i];
    if (QUOTES.includes(c)) {
      const r = parseString();
      return r.cut ? DROP : r.value;
    }
    const m = /^[^:\s,{}\[\]"']+/.exec(s.slice(i));
    if (!m) throw new ParseFail(`bad key at ${i}`);
    i += m[0].length;
    if (eof()) {
      truncated = true;
      return DROP;
    }
    return m[0];
  }

  function parseObject() {
    i++; // {
    const obj = {};
    for (;;) {
      skip();
      if (eof()) {
        truncated = true;
        return obj;
      }
      const c = s[i];
      if (c === '}') {
        i++;
        return obj;
      }
      if (c === ']') return obj; // mismatched closer: let the parent consume it
      if (c === ',' || c === ';') {
        i++;
        continue;
      }
      const key = parseKey();
      if (key === DROP) return obj;
      skip();
      if (eof()) {
        truncated = true;
        return obj;
      }
      if (s[i] === ':' || s[i] === '=') i++;
      const value = parseValue(false);
      if (value === DROP) return obj;
      obj[key] = value;
    }
  }

  function parseArray() {
    i++; // [
    const arr = [];
    for (;;) {
      skip();
      if (eof()) {
        truncated = true;
        return arr;
      }
      const c = s[i];
      if (c === ']') {
        i++;
        return arr;
      }
      if (c === '}') return arr;
      if (c === ',') {
        i++;
        continue;
      }
      const value = parseValue(true);
      if (value === DROP) return arr;
      arr.push(value);
    }
  }

  const ch = s[i];
  if (ch !== '{' && ch !== '[') throw new ParseFail('not a container');
  const value = ch === '{' ? parseObject() : parseArray();
  return { value, end: i, truncated };
}

/**
 * End index (exclusive) of the balanced container starting at `start`, or -1 when it never
 * closes. Respects double-quoted strings and escapes; used to try a strict parse first.
 * @param {string} s
 * @param {number} start
 * @returns {number}
 */
export function balancedEnd(s, start) {
  let depth = 0;
  let inStr = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (c === '\\') i++;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}
