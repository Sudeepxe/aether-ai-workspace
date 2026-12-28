# Cost, latency, index lifecycle and scale

The measured cost of a query, what has not been timed, how the search index changes
when documents change, and how far the retrieval numbers can be trusted. "Phase"
numbers refer to the [remediation plan](REMEDIATION_PLAN.md).

**Cost per 1000 queries: ≈$0.106 (Groq, `openai/gpt-oss-20b`), real
pricing × real observed usage.** Phase 4 of `docs/REMEDIATION_PLAN.md`
verified this model's per-token pricing directly against Groq's own
published docs: $0.075/1M input, $0.30/1M output tokens (7,500/30,000
microcents per 1K tokens, `apps/api/src/aether/adapters/groq/completion.py`).
Applied to real observed token usage from this engagement's own live
runs — average prompt tokens ≈405 (Phase 7 RUN 1, 6 real single-chunk
grounded requests) and average completion tokens ≈251 (Phase 7 RUN 2, 38
real full chat-turn completions) — that's ≈10,578 microcents (≈$0.0001058)
per query, ≈$0.106 per 1000 queries. Stated honestly, not overclaimed:
the prompt-token average comes from single-retrieved-chunk fixtures,
while a real production turn retrieves up to 6 chunks (ADR-6.3) — real
production prompt tokens, and therefore real cost per query, are likely
higher than this figure for a typical grounded turn. Not yet
re-measured against a full 6-chunk context; treat this as a directional
estimate from real numbers, not a production SLA figure.

**Latency, per-stage (embed → retrieve → generate): `TBD — not yet
measured`.** No per-stage latency benchmark has been run against this
pipeline in this environment; this repo's real, measured latency data is
either end-to-end (the Devon-persona quickstart's real ~6.5s cold-start
round trip, S10) or coarser-grained (k6 perf budgets, `infra/k6/`,
measuring whole-endpoint p95 in CI, not a breakdown by pipeline stage).
Producing a real per-stage number requires running and observing a new
benchmark — not done as part of this documentation phase, so the honest
value here is `TBD`, not a fabricated split of the end-to-end figure.

**Index lifecycle:** a new document's chunks are created fresh by the
real ingestion pipeline (parse → chunk → embed) on every upload;
deleting a document hard-deletes its chunks in the same transaction via
a DB-level `ON DELETE CASCADE` (`chunks.document_id REFERENCES
documents(id) ON DELETE CASCADE`) — real, DB-enforced, and independently
verified by the S8 deletion-verification job's real residue sweep.
Vectors are treated as **derived data** (ADR-2.3), not source of truth:
re-embedding a chunk means nulling its `embedding`/`embedding_model`/
`embedding_version` columns and re-running the real embedding adapter
against the already-stored `chunks.content` — proven for real in the
Sprint 11 restore drill (`apps/api/scripts/verify_restore_drill.py`'s
`_rebuild_vectors`), timed against the DR RTO budget. There is no
incremental, partial-diff re-indexing path today — updating a document's
content means deleting and re-uploading it (a full re-chunk-and-embed of
that document); a global re-embed (e.g., migrating to a new embedding
model) is a full rebuild across every existing chunk row, not an
incremental one.

**Scale ceiling, with a specific reason:** this design's measured
retrieval numbers do not extend past roughly this corpus's own size — 6
documents, 14-37 chunks depending on chunking config — without
re-validation, and the reason is concrete, not vague: Phase 6's own
sweep found the *larger*-chunk configuration's apparently-better 90.0%
recall@10 (vs. 66.2% baseline) was measured at only 14 total chunks,
close enough to "one chunk per document" that the retrieval task is
nearly reduced to document selection rather than genuine passage
retrieval — a small-corpus artifact risk stated plainly in
`evals/golden/v2/PHASE6_RESULTS.md`, not resolved. Underlying that
ceiling is a second, harder constraint: the same phase's RRF-constant
and MMR-λ sweeps found the vector retrieval leg contributes no
measurable signal under the only embedder configured in this
environment (`LocalHashEmbeddingAdapter` — real but non-semantic) — so
at any corpus larger or more topically diverse than this one, retrieval
quality currently rests entirely on the lexical (full-text search) leg
and Gate 2's generation-time refusal, not on genuine semantic retrieval,
until a real embedding model is configured (ADR-8.4).
