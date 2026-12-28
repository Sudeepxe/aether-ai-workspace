# Limitations and gap register

The full record behind the [README's limitations](../README.md#limitations), in its
original wording from August and September 2026. "Phase" numbers refer to the
[remediation plan](REMEDIATION_PLAN.md), and "Blueprint" to the
[architecture](architecture/README.md).

Deliberate v1 boundaries, published not hidden (Blueprint §10.6): MFA
deferred to Phase 3 · single-node demo topology (99.0% SLO tier, HA path
documented) · best-effort on-call · no multi-region. Each carries a
pre-committed upgrade trigger.

**Findings from this engagement's real-provider and real-data validation
(docs/REMEDIATION_PLAN.md), stated plainly:**

- **The only embedder configured in this environment is non-semantic**
  (`LocalHashEmbeddingAdapter`, a real deterministic hash expansion of a
  text's own bytes, not a trained embedding model). Every retrieval
  recall/precision number in `evals/golden/v2/README.md` (Phase 5) and
  `evals/golden/v2/PHASE6_RESULTS.md` (Phase 6)
  is real and measured under this constraint — reported as a **lower
  bound** on what a real semantic embedder (all-MiniLM-L6-v2 or an
  OpenAI/Anthropic embedding model) would achieve, not a ceiling. ADR-8.4
  gates that migration on this exact recall-verification work.
- **A real system-prompt exfiltration vulnerability was found and
  mitigated, not eliminated.** 3 of 4 real trials against
  `openai/gpt-oss-20b` returned the live system prompt verbatim (Phase
  7). Two independent layers now reduce this — a non-disclosure clause
  plus an output-side verbatim-span detector — and a real 6-trial
  re-test measured 0 of 6 full leaks reaching the caller. **Residual
  risk, stated honestly:** a short prefix (up to ~50 characters) can
  still reach the caller before detection fires (confirmed in 4 of those
  6 trials), and a paraphrase/translation-style attack that avoids a
  contiguous verbatim match was not tested. See
  `evals/golden/v2/PHASE7_MITIGATION_RESULTS.md` for the full data,
  design rationale, and an honest severity assessment of the prompt
  content itself.
- **7 of 10 `unanswerable_populated` queries in Phase 7's real-provider
  run could not be run at all** — the Groq free-tier account's daily
  token quota (200,000 tokens/day, a separate and harder limit than the
  per-minute rate limit, which was handled correctly throughout with
  real exponential backoff) was exhausted partway through the session.
  Gate 2's refusal-correctness result against real generation (2 of 3
  completed) is real but does not generalize from 3 data points; the
  other 7 remain honestly unrun, not silently dropped
  (`evals/golden/v2/PHASE7_RESULTS.md`).
- **Faithfulness is validated against a single provider family only.**
  Every real chat-turn faithfulness check in Phase 7 (35/35) correctly
  returned `not_measured`, exactly as ADR-6.5 designs for an environment
  with only Groq configured — this is the intended behavior for a
  single-provider setup, not a bug, but it means faithfulness has never
  been measured against real generation in this environment, and no
  cross-family (e.g., Groq-generates / OpenAI-judges) validation has
  occurred. See `docs/TRADE_OFFS.md` for why an authenticated
  second-provider CI smoke test is a deliberate absence, not an
  oversight.
- **At least two source-code comments written during this remediation
  asserted security-relevant claims that had never actually been
  verified when written.** One claimed a compacted conversation summary
  was "not attacker-influenced" — false, as the code stood at the time:
  it reached the system prompt through a compaction call with no
  envelope of its own, the same injection path already closed for
  retrieved documents (since fixed). The other claimed a blocked
  generation's provider usage frame "is never reached" — also not true
  as stated, true only as a description of the code's own choice to
  stop reading, not an inherent constraint of streaming (since fixed).
  Both were written in the same confident, reasoned prose as the
  genuinely verified claims sitting next to them in the same files, and
  neither was caught by the work that wrote it, by any test at the
  time, or by self-review — both were caught later, by an independent
  audit. This is a real finding about how this repository was built,
  not just what it currently contains.

*Update, 28 December 2026: the pinned Caddy image is now 2.11.9, which ships
`golang.org/x/crypto` 0.57.0, above the fixed version named below. The exception in
`.trivyignore` was removed on the same day, and the scan passes without it
([issue #136](https://github.com/Sudeepxe/aether-ai-workspace/issues/136)). The text below
describes the earlier image.*

**`CVE-2026-56854` in `caddy:2-alpine` is an accepted, documented risk, not
an unexplained red badge.** `trivy` flags this CRITICAL SSH auth-bypass in
`golang.org/x/crypto/ssh` (v0.52.0, fixed 0.55.0) in the pinned
`caddy:2-alpine` base image used by `infra/docker/web.Dockerfile`. No patched
tag exists upstream as of 2026-09-04: `caddy:2-alpine`, `caddy:latest`, and
`caddy:2` all resolve to the exact same image digest already pinned, and the
newer `caddy:2.10-alpine` is worse, not better — it still carries this same
unfixed CVE plus additional CRITICALs in its bundled Go binaries.

Rather than leave the scan gate red indefinitely, this is now a scoped,
reasoned exception in `.trivyignore` (same pattern as the existing
`perl-base` entries), added only after checking *reachability*, not
assuming it: `govulncheck -mode=binary` against the real, extracted
`caddy` binary at the exact pinned digest confirms the vulnerable
`ssh.NewServerConn` symbol is compiled in (a transitive dependency of
Caddy's built-in `pki` app, not something Caddy itself exposes) — but
`caddy list-modules` (134 modules) contains nothing SSH-related, `caddy
help` has no SSH-related subcommand, and this deployment runs Caddy's own
stock default config (`file_server` on `:80` only, no custom Caddyfile),
exposing port 80 alone. The vulnerable code is present in the binary but
unreachable from every entrypoint this deployment actually uses.
**Revisit:** bump the `caddy:2-alpine` pin as soon as an upstream image
ships `golang.org/x/crypto >= 0.55.0`, or immediately if Aether ever runs
an actual SSH server in this image.
