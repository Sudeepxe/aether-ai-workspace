// PostgreSQL's English full-text search in JavaScript: to_tsvector,
// websearch_to_tsquery, @@ and ts_rank, as chunk_search.py uses them. The app
// leaves this to the database. engine.test.mjs compares it with a real one.
import { stem } from "./stem.js";

const STOP = new Set(
  "i me my myself we our ours ourselves you your yours yourself yourselves he him his himself she her hers herself it its itself they them their theirs themselves what which who whom this that these those am is are was were be been being have has had having do does did doing a an the and but if or because as until while of at by for with about against between into through during before after above below to from up down in out on off over under again further then once here there when where why how all any both each few more most other some such no nor not only own same so than too very s t can will just don should now".split(" "),
);

const L = "\\p{L}";
const A = "\\p{L}\\p{Nd}";
const PART = `(?=\\d*${L})[${A}]+`; // letters and digits, not only digits
const HOST = `(?:[${A}](?:[${A}-]*[${A}])?\\.)+[${A}-]*${L}[${A}]*`;
const PATH = "/[!#-;=?-\\[\\]_a-z~]*";
// Tried in this order at each position. The third field is how the English
// configuration handles the token: stem it, keep it as it is, or drop it.
const TOKENS = [
  ["tag", "</?[a-z][a-z0-9_-]*(?:[\\s/][^<>]*)?>|<!--[^]*?-->|<\\?[^>]*>", "drop"],
  ["entity", "&(?:#\\d+|#x[\\da-f]+|[a-z][a-z0-9]*);", "drop"],
  ["email", `[${A}][${A}._+-]*@${HOST}`, "keep"],
  ["protocol", "[a-z][a-z0-9]*://", "drop"],
  ["url", `(${HOST}(?::\\d+)?)(${PATH})`, "url"],
  ["sfloat", `[-+]?\\d+(?:\\.\\d+)?e[-+]?\\d+(?![${A}])`, "keep"],
  ["version", `\\d+(?:\\.\\d+){2,}(?![${A}])`, "keep"],
  ["float", "[-+]?\\d+\\.\\d+", "keep"],
  ["host", `(?![${A}]+-\\d+\\.(?:\\d|[${A}]+(?![${A}.])))${HOST}(?::\\d+)?`, "keep"],
  ["file", `/\\.\\.(?![a-z0-9_./-])|~?/[a-z0-9_.](?:[a-z0-9_./-]*[a-z0-9_])?|[a-z0-9][a-z0-9.]*/[a-z0-9_./-]*[a-z0-9_]|[a-z0-9]+_[a-z0-9_-]*(?:\\.[a-z0-9_-]*[a-z0-9_])+(?::\\d+)?|[a-z][a-z0-9]*(?:\\.[a-z0-9_-]*[a-z0-9_])+`, "keep"],
  ["int", `[-+]\\d+|\\d+(?![${A}])`, "keep"],
  ["hword", `${PART}(?:-${PART})+(?:-(?=\\d))?`, "compound"],
  ["word", `[${A}]+`, "stem"],
].map(([name, source, action]) => [name, new RegExp(source, "iuy"), action]);

/** "half-open" is indexed as "half-open", "half" and "open". */
function compoundParts(text) {
  const parts = text.split("-").filter(Boolean);
  return [parts.join("-"), ...parts];
}

/** Words as [lexeme, position]. Dropped stop words still use up a position. */
export function lexemes(text) {
  const found = [];
  let position = 0;
  const add = (word, plain) => {
    position += 1;
    const lower = word.toLowerCase();
    if (plain || /\p{Nd}/u.test(lower)) found.push([lower, position]);
    else if (!STOP.has(lower)) found.push([stem(lower), position]);
  };
  for (let at = 0; at < text.length; ) {
    let match;
    for (const [, pattern, action] of TOKENS) {
      pattern.lastIndex = at;
      match = pattern.exec(text);
      if (!match) continue;
      if (action === "keep") add(match[0], true);
      else if (action === "stem") add(match[0]);
      else if (action === "url") match.slice(0, 3).forEach((part) => add(part, true));
      else if (action === "compound") compoundParts(match[0]).forEach((part) => add(part));
      break;
    }
    at += match ? match[0].length : text.codePointAt(at) > 0xffff ? 2 : 1;
  }
  return found;
}

/** Lexeme to sorted positions. */
export function toVector(text) {
  const vector = new Map();
  for (const [lexeme, position] of lexemes(text)) {
    if (!vector.has(lexeme)) vector.set(lexeme, []);
    vector.get(lexeme).push(Math.min(position, 16383));
  }
  for (const [lexeme, all] of vector) vector.set(lexeme, [...new Set(all)].slice(0, 255));
  return vector;
}

/**
 * Alternatives ("or") of parts that must all match. A part is a phrase: words
 * with their distance from the first one. An empty list matches nothing.
 */
export function parseQuery(text) {
  const alternatives = [[]];
  const pattern = /\s*(?:(-)(?=[^\s-]))?(?:"([^"]*)(?:"|$)|([^\s"|&!()<>:*]+)|[^])/gy;
  let match;
  while (pattern.lastIndex < text.length && (match = pattern.exec(text))) {
    const [, minus, quoted, bare] = match;
    if (!minus && bare?.toLowerCase() === "or" && alternatives.at(-1).length && /\S/.test(text.slice(pattern.lastIndex))) {
      alternatives.push([]);
      continue;
    }
    const words = lexemes(quoted ?? bare ?? "");
    if (!words.length) continue;
    alternatives.at(-1).push({ exclude: Boolean(minus), words: words.map(([word, position]) => [word, position - words[0][1]]) });
  }
  return alternatives.filter((parts) => parts.length);
}

function hasPhrase(vector, words) {
  const [first, ...rest] = words.map(([word]) => vector.get(word));
  if (!first || rest.some((positions) => !positions)) return false;
  return first.some((start) => rest.every((positions, i) => positions.includes(start + words[i + 1][1])));
}

export function matches(vector, query) {
  return query.some((parts) => parts.every((part) => hasPhrase(vector, part.words) !== part.exclude));
}

const WEIGHT = 0.1; // the default weight of a word without a label
const f = Math.fround;

function rankAny(vector, words) {
  let sum = 0;
  for (const word of words) {
    const count = vector.get(word)?.length ?? 0;
    if (!count) continue;
    let series = 0;
    for (let i = 1; i <= count; i++) series = f(series + f(WEIGHT) / (i * i));
    sum = f(sum + f(f(WEIGHT) + series - f(WEIGHT)) / 1.64493406685);
  }
  return words.length ? f(sum / words.length) : 0;
}

function rankAll(vector, words) {
  if (words.length < 2) return rankAny(vector, words);
  let result = -1;
  words.forEach((word, i) => {
    for (const other of words.slice(0, i)) {
      for (const a of vector.get(word) ?? []) {
        for (const b of vector.get(other) ?? []) {
          const distance = Math.abs(a - b);
          if (!distance) continue;
          const closeness = distance > 100 ? 1e-30 : 1 / (1.005 + 0.05 * Math.exp(distance / 1.5 - 2));
          const weight = f(Math.sqrt(f(WEIGHT) * f(WEIGHT) * f(closeness)));
          result = result < 0 ? weight : f(1 - (1 - result) * (1 - weight));
        }
      }
    }
  });
  return result;
}

/** ts_rank with its default settings. */
export function rank(vector, query) {
  const all = query.flat();
  const words = [...new Set(all.flatMap((part) => part.words.map(([word]) => word)))].sort(byBytes);
  const joined = query.length === 1 && (all.length > 1 || all[0].words.length > 1);
  const result = joined ? rankAll(vector, words) : rankAny(vector, words);
  return result < 0 ? f(1e-20) : result;
}

/** The order of PostgreSQL's sorted word list: shorter first, then by bytes. */
function byBytes(a, b) {
  const [x, y] = [a, b].map((word) => new TextEncoder().encode(word));
  if (x.length !== y.length) return x.length - y.length;
  const i = x.findIndex((byte, at) => byte !== y[at]);
  return i < 0 ? 0 : x[i] - y[i];
}
