// Aether's document and retrieval pipeline in JavaScript. Each part names the
// Python file it repeats, under apps/api/src/aether/. engine.test.mjs requires
// the same passages, rankings, scores and prompts as the Python code.
import { matches, parseQuery, rank, toVector } from "./fts.js";
import { sha256 } from "./sha256.js";

// ---- Parsing: app/ingestion/parsers/ -----------------------------------------

const heading = (text, level) => ({ kind: "heading", text, level });
const paragraph = (text) => ({ kind: "paragraph", text });

/** `parser` is markdown-it with its "commonmark" preset. */
export function parseMarkdown(text, parser) {
  const nodes = [];
  let level = null;
  for (const token of parser.parse(text, {})) {
    if (token.type === "heading_open") level = Number(token.tag.slice(1));
    if (token.type !== "inline") continue;
    const plain = token.children
      .map((child) => (["softbreak", "hardbreak"].includes(child.type) ? " " : child.content)).join("").trim();
    if (!plain) continue;
    nodes.push(level === null ? paragraph(plain) : heading(plain, level));
    level = null;
  }
  return nodes;
}

export function parseText(text) {
  return text.split("\n\n").map((block) => block.trim()).filter(Boolean).map(paragraph);
}

// ---- Splitting into passages: app/ingestion/chunking.py -------------------------

const TARGET_TOKENS = 512;
const MAX_TOKENS = 800;
const OVERLAP = 0.125;

export function chunkDocument(nodes, countTokens) {
  const chunks = [];
  let buffer = [];
  const size = (sentences) => sentences.reduce((sum, s) => sum + s.tokens, 0);
  const flush = () => {
    if (!buffer.length) return;
    chunks.push({ content: buffer.map((s) => s.text).join(" "), section: buffer.at(-1).section, tokens: size(buffer) });
  };
  const keepOverlap = () => {
    const wanted = size(buffer) * OVERLAP;
    const tail = [];
    while (tail.length < buffer.length && size(tail) < wanted) tail.unshift(buffer[buffer.length - 1 - tail.length]);
    return tail;
  };

  for (const sentence of toSentences(nodes, countTokens)) {
    if (sentence.startsTopic) {
      flush();
      buffer = [];
    }
    if (buffer.length && size(buffer) + sentence.tokens > MAX_TOKENS) {
      flush();
      buffer = keepOverlap();
    }
    buffer.push(sentence);
    if (size(buffer) >= TARGET_TOKENS) {
      flush();
      buffer = keepOverlap();
    }
  }
  flush();
  return chunks;
}

function toSentences(nodes, countTokens) {
  const headings = [];
  const section = () => headings.map((h) => h.text).join(" > ");
  return nodes.flatMap((node) => {
    if (node.kind === "heading") {
      while (headings.length && headings.at(-1).level >= node.level) headings.pop();
      headings.push(node);
      return [{ text: node.text, section: section(), tokens: countTokens(node.text), startsTopic: node.level === 1 }];
    }
    return node.text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean)
      .map((text) => ({ text, section: section(), tokens: countTokens(text), startsTopic: false }));
  });
}

// ---- Embedding: adapters/local/hash_embedding.py ---------------------------------

const DIMENSIONS = 1536;

/** Numbers derived from the text's hash. They carry no meaning, as in the app without a key. */
export function embed(text) {
  const vector = new Float32Array(DIMENSIONS);
  let block = sha256(new TextEncoder().encode(text));
  for (let i = 0; i < DIMENSIONS; i += 8) {
    const bytes = new DataView(new ArrayBuffer(32));
    block.forEach((word, at) => bytes.setUint32(at * 4, word));
    block = sha256(new Uint8Array(bytes.buffer));
    block.forEach((word, at) => (vector[i + at] = (word / 0xffffffff) * 2 - 1));
  }
  return vector;
}

function cosine(a, b) {
  let [dot, aa, bb] = [0, 0, 0];
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return aa && bb ? dot / (Math.sqrt(aa) * Math.sqrt(bb)) : 0;
}

// ---- Search: adapters/postgres/chunk_search.py, app/retrieval/hybrid_search.py -----

const LEG_LIMIT = 20;
const RRF_CONSTANT = 60;
const MMR_LAMBDA = 0.5;
const CANDIDATES = 20;
export const DEFAULT_K = 6;

/** Prepares passages for search. Each one needs `content`, `section` and `title`. */
export function buildIndex(chunks) {
  return chunks.map((chunk) => ({ ...chunk, words: toVector(chunk.content), embedding: embed(chunk.content) }));
}

const best = (scored) => scored.sort((a, b) => b.score - a.score).slice(0, LEG_LIMIT);

export function searchWords(index, text) {
  const query = parseQuery(text);
  return best(index.filter((chunk) => matches(chunk.words, query)).map((chunk) => ({ chunk, score: rank(chunk.words, query) })));
}

export function searchVectors(index, text) {
  const wanted = embed(text);
  return best(index.map((chunk) => ({ chunk, score: cosine(chunk.embedding, wanted) })));
}

/** `vectors: false` is the app's fallback when its vector search is unavailable. */
export function hybridSearch(index, text, { k = DEFAULT_K, vectors = true } = {}) {
  const legs = [vectors ? searchVectors(index, text) : [], searchWords(index, text)];
  const fused = new Map();
  legs.forEach((leg, side) => leg.forEach(({ chunk }, i) => {
    if (!fused.has(chunk)) fused.set(chunk, { chunk, score: 0, vectorRank: null, wordRank: null });
    const hit = fused.get(chunk);
    hit.score += 1 / (RRF_CONSTANT + i + 1);
    hit[side ? "wordRank" : "vectorRank"] = i + 1;
  }));
  return diversify([...fused.values()].sort((a, b) => b.score - a.score).slice(0, CANDIDATES), k);
}

function diversify(candidates, k) {
  const scores = candidates.map((c) => c.score);
  const [low, high] = [Math.min(...scores), Math.max(...scores)];
  const left = candidates.map((hit) => ({ hit, relevance: high === low ? 1 : (hit.score - low) / (high - low), penalty: null }));
  const chosen = [];
  while (left.length && chosen.length < k) {
    let top = 0;
    const value = (c) => MMR_LAMBDA * c.relevance - (1 - MMR_LAMBDA) * (c.penalty ?? 0);
    left.forEach((c, i) => { if (value(c) > value(left[top])) top = i; });
    const [{ hit }] = left.splice(top, 1);
    chosen.push(hit);
    for (const c of left) c.penalty = Math.max(c.penalty ?? -Infinity, cosine(c.hit.chunk.embedding, hit.chunk.embedding));
  }
  return chosen;
}

// ---- Refusal: app/retrieval/refusal_gate.py ----------------------------------------

export function passesGate(hits, threshold) {
  return hits.length > 0 && hits[0].score >= threshold;
}

// ---- Prompt: app/llm/router.py --------------------------------------------------------

const neutralize = (text) => text.replace(/<{3,}|>{3,}/g, (run) => (run[0] === "<" ? "\u2039" : "\u203a").repeat(run.length));

/** What a language model would receive. `prompt` holds the app's own fixed texts. */
export function buildMessages(question, hits, prompt) {
  const passages = hits.map(({ chunk }) =>
    `[${neutralize(chunk.title)} > ${neutralize(chunk.section)}]\n${neutralize(chunk.content)}`).join("\n\n");
  return {
    system: prompt.system,
    user: `${prompt.open}\n${prompt.notice}\n\n${passages}\n${prompt.close}\n\n${question}`,
  };
}

// ---- Scoring: evals/harness/retrieval_metrics.py -----------------------------------------

const GRADES = { primary: 2, supporting: 1 };
const dcg = (grades) => grades.reduce((sum, grade, i) => sum + grade / Math.log2(i + 2), 0);

/** Scores one golden question. Passages are recognised by a phrase they contain. */
export function scoreQuery(query, hits, index, threshold) {
  const containing = (anchor) => index.filter((chunk) => chunk.content.includes(anchor));
  const score = { refused: !passesGate(hits, threshold), top: hits[0]?.score ?? 0 };
  const place = (chunks) => hits.findIndex((hit) => chunks.includes(hit.chunk)) + 1 || null;
  if (query.distractor) score.distractor = place(containing(query.distractor));
  if (!query.relevant.length) return score;
  const grades = new Map();
  for (const { anchor, grade } of query.relevant) {
    for (const chunk of containing(anchor)) grades.set(chunk, Math.max(grades.get(chunk) ?? 0, GRADES[grade]));
  }
  score.ranks = hits.flatMap((hit, i) => (grades.has(hit.chunk) ? [i + 1] : []));
  score.recall = (k) => score.ranks.filter((r) => r <= k).length / grades.size;
  score.mrr = score.ranks.length ? 1 / score.ranks[0] : 0;
  score.ndcg = dcg(hits.slice(0, 10).map((hit) => grades.get(hit.chunk) ?? 0)) / dcg([...grades.values()].sort((a, b) => b - a).slice(0, 10));
  return score;
}
