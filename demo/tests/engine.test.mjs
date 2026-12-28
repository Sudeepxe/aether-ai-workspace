// The browser version must give the application's answers. parity.json holds what
// the Python code and PostgreSQL returned. Run from the repository root:
//
//   node --test demo/tests/engine.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { buildIndex, buildMessages, chunkDocument, hybridSearch, parseMarkdown, parseText, scoreQuery, searchWords } from "../site/engine.js";
import { matches, parseQuery, toVector } from "../site/fts.js";
import { sha256 } from "../site/sha256.js";
import { createCounter } from "../site/tokens.js";

const file = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const read = (path) => JSON.parse(file(path));
const markdown = createRequire(import.meta.url)("../site/vendor/markdown-it.min.js")("commonmark");
const countTokens = createCounter(file("../site/data/cl100k_base.txt"));
const parity = read("parity.json");
const knowledge = read("../site/data/knowledge.json");
const results = read("../site/data/results.json");

const split = ({ title, text }) => chunkDocument(title.endsWith(".txt") ? parseText(text) : parseMarkdown(text, markdown), countTokens);
const indexOf = (documents) => buildIndex(documents.flatMap((d) => d.chunks.map((c) => ({ ...c, title: d.title }))));
const samples = indexOf(knowledge.documents);
const own = indexOf(knowledge.documents.filter((d) => d.group === "aether"));
const near = (actual, expected, tolerance, message) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} instead of ${expected}`);

test("documents are split into the same passages", () => {
  for (const document of [...knowledge.documents, ...parity.documents]) assert.deepEqual(split(document), document.chunks, document.title);
});

test("tokens are counted the same way", () => {
  for (const [text, count] of parity.tokens) assert.equal(countTokens(text), count, text.slice(0, 40));
});

test("words are indexed as PostgreSQL does", () => {
  const same = parity.vectors.filter(([text, expected]) => {
    const vector = toVector(text);
    return vector.size === expected.length && expected.every(([word, places]) => String(vector.get(word)) === String(places));
  });
  // Unusual technical notation may be cut differently. See demo/README.md.
  assert.ok(same.length / parity.vectors.length >= 0.98, `${same.length} of ${parity.vectors.length}`);
});

for (const [name, index] of [["golden", own], ["samples", samples]]) {
  test(`searches return the application's passages, order and scores (${name})`, () => {
    for (const { question, words, hits } of parity[name]) {
      const found = searchWords(index, question);
      assert.deepEqual(found.map(({ chunk }) => [chunk.title, chunk.content.slice(0, 60)]), words.map((w) => w.slice(0, 2)), question);
      found.forEach(({ score }, i) => near(score, words[i][2], 1e-6, question));
      const full = hybridSearch(index, question, { k: 10 });
      assert.deepEqual(full.map(({ chunk }) => [chunk.title, chunk.content.slice(0, 60)]), hits.map((h) => h.slice(0, 2)), question);
      full.forEach(({ score }, i) => near(score, hits[i][2], 1e-12, question));
    }
  });
}

test("the published evaluation is reproduced, question by question", () => {
  const published = new Map(parity.published.map((p) => [p.query_id, p]));
  assert.equal(results.queries.length, published.size);
  for (const query of results.queries) {
    const expected = published.get(query.id);
    const score = scoreQuery(query, hybridSearch(own, query.question, { k: 10 }), own, knowledge.threshold);
    assert.equal(score.refused, expected.would_refuse, query.id);
    near(score.top, expected.top_fused_score, 1e-12, query.id);
    if (query.distractor) assert.equal(score.distractor, expected.distractor_rank, query.id);
    if (!query.relevant.length) continue;
    assert.deepEqual(score.ranks, expected.relevant_ranks, query.id);
    for (const k of [5, 6, 10]) near(score.recall(k), expected[`recall_at_${k}`], 1e-12, query.id);
    near(score.mrr, expected.mrr, 1e-12, query.id);
    near(score.ndcg, expected.ndcg_at_10, 1e-12, query.id);
  }
});

test("a model would receive the same prompt", () => {
  for (const { title, text, system, user } of parity.prompts) {
    const hits = split({ title, text }).map((chunk) => ({ chunk: { ...chunk, title } }));
    assert.deepEqual(buildMessages("What are your policies?", hits, knowledge.prompt), { system, user }, title);
  }
});

test("search queries understand quotes, or, and minus", () => {
  const vector = toVector("The signing key is rotated. A half-open breaker lets one call through.");
  const finds = (query) => matches(vector, parseQuery(query));
  for (const query of ['"signing key"', "rotation or nothing", "breaker -closed", "half-open", '"key is rotated"']) assert.ok(finds(query), query);
  for (const query of ['"key signing"', "breaker -call", "open-half", "", "the of", "-", '"']) assert.ok(!finds(query), query);
});

test("SHA-256 is correct at every padding length", async () => {
  for (let length = 0; length < 130; length++) {
    const bytes = new Uint8Array(length).fill(length);
    const expected = new DataView(await crypto.subtle.digest("SHA-256", bytes));
    sha256(bytes).forEach((word, i) => assert.equal(word, expected.getUint32(i * 4), `length ${length}`));
  }
});

test("very long unbroken input is handled quickly", () => {
  const start = performance.now();
  for (const text of ["a".repeat(100_000), "-".repeat(100_000), "a-".repeat(50_000), "a.".repeat(50_000), "<".repeat(100_000), "/a".repeat(50_000)]) {
    buildIndex(split({ title: "long.txt", text }).map((chunk) => ({ ...chunk, title: "long.txt" })));
  }
  assert.ok(performance.now() - start < 20_000);
});
