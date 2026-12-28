<div align="center">

<img src="docs/assets/readme/logo.svg" alt="Aether logo: a speech bubble with an amber source tag attached" width="112">

# Aether AI Workspace

**Ask your own documents a question, and see where the answer came from.**

A multi-tenant workspace for chatting with private documents.<br />
It cites the passages it retrieved, refuses when it finds nothing relevant,<br />
and keeps every tenant's data apart inside the database itself.

[![Version](https://img.shields.io/github/v/tag/Sudeepxe/aether-ai-workspace?style=flat-square&label=version)](https://github.com/Sudeepxe/aether-ai-workspace/tags)
[![Python 3.12+](https://img.shields.io/badge/python-3.12%2B-3776AB?style=flat-square&logo=python&logoColor=white)](apps/api/pyproject.toml)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache_2.0-f4c430?style=flat-square)](LICENSE)
[![Runs without an API key](https://img.shields.io/badge/API_key-optional-00a888?style=flat-square)](#configuration)

[Quick start](#quick-start) · [Architecture](#system-architecture) · [Results](#results-and-benchmarks) · [Limitations](#limitations) · [Documentation](docs/README.md)

[<img src="docs/assets/readme/live-demo.svg" alt="Live Demo: try Aether AI Workspace in your browser" height="44">](https://sudeepxe12-aether-ai-workspace.static.hf.space)<br />
<sub>A light version of the document search, running in your browser. The full application is not hosted.</sub>

<img src="docs/assets/readme/hero.png" alt="The same question asked twice in Aether. Before the policy is uploaded, the reply is 'Not found in knowledge base'. After it is uploaded, the reply quotes the 30-day refund window and names refund-policy.md as its source. Measured: 20 of 20 basic cases correct, 60% recall at 6 on a harder set, and 0 of 10 trick questions stopped by the search-score check." width="1000">

<br />

<sub>Status: v1.0.0. The full application runs locally and has no hosted deployment. Without an API key, replies repeat the retrieved text instead of writing an answer.</sub>

</div>

## Overview

Teams want to ask questions of their own documents. A plain chatbot can't see
those documents, and one that can may still invent an answer, or show one
customer's files to another.

Aether handles both problems in one application. You upload documents to a
workspace, ask a question, and get a streamed reply with the passages it was based
on. If the search finds nothing relevant, Aether says so. Separation between
workspaces is enforced by PostgreSQL row-level security, so a forgotten filter in
the application code does not expose another tenant's rows.

It is also a study in building the whole product around an AI feature: sign-in,
roles, budgets, audit records, background jobs, monitoring and recovery drills. One
engineer built it, and [56 decision records](docs/adr/README.md) explain the
choices and the rejected options.

What the measurements show:

- **Easy cases all pass.** On the 20 basic test cases, every answerable question cited
  the right document and every off-topic question was refused.
- **Harder questions expose weak retrieval.** On a 53-question set, the six passages
  sent to the model contain 59.5% of the relevant ones. The local embedder used for
  this test does not understand meaning, so search relies on matching words.
- **The first refusal check does not catch near-topic questions.** It stopped 0 of 10
  questions that sound plausible but have no answer in the documents. A stricter
  setting stops all 10 but also refuses 27 of 43 good questions.
- **Prompt injection is reduced, not solved.** A planted instruction made a real model
  reveal its system prompt in 3 of 4 trials. After the fix, none of 6 trials leaked it
  in full, but 4 leaked a short beginning.

## Key features

| Implemented | How it works |
|---|---|
| Cited answers | Each reply lists the retrieved passages, with the file name and section |
| Refusals | A search-score check before generation, then an instruction to the model to refuse |
| Hybrid search | Vector and full-text results merged, then filtered for variety |
| Document processing | PDF, DOCX, Markdown, TXT and HTML up to 50 MB, scanned for malware before parsing |
| Resumable streaming | Replies stream over SSE and can be resumed or cancelled through any API instance |
| Tenant isolation | Forced row-level security on 11 tables, with separate database roles for the API and worker |
| Roles and invitations | Viewer, member, admin and owner, checked on every route |
| Provider fallback | OpenAI, then Anthropic, then Groq, with circuit breakers and concurrency limits |
| Budgets and rate limits | Monthly spending caps per workspace and overall, plus per-minute request limits |
| Export and deletion | Background jobs, with an independent check that no tenant data is left behind |
| Conversation memory | Recent messages plus a rolling summary of older ones |
| Observability | OpenTelemetry traces, 5 Grafana dashboards and 11 alert rules, each linked to a runbook |

**API only, with no screen yet:** members and invitations, API keys, budgets, and
workspace settings.

**Built but not proven:** the OpenAI and Anthropic adapters and OpenAI embeddings
exist in code, but have never been run against the real services. Groq is the only
provider that has.

**Not implemented:** sign-in through Google or GitHub, multi-factor authentication,
switching between workspaces, agents or tool use, and an automated deployment to a
server.

## System architecture

```mermaid
flowchart TD
    U["Browser<br/>React app"] -->|"HTTPS and SSE"| A
    I["Integration<br/>API key"] --> A
    A["API<br/>FastAPI"] --> P[("PostgreSQL + pgvector<br/>data, search index, outbox")]
    A --> R[("Redis<br/>streams, stream buffer, limits")]
    A --> L["LLM router<br/>OpenAI, Anthropic, Groq<br/>or local echo"]
    U -->|"presigned upload"| S[("MinIO<br/>original files")]
    P -->|"outbox"| W["Worker<br/>same codebase"]
    W <--> R
    W --> S
    W --> C["ClamAV<br/>malware scan"]
    W -->|"passages + vectors"| P
```

The API and the worker are two processes from one Python codebase. Business logic
depends only on interfaces, and an automated check fails the build if a module
imports across a forbidden boundary. Uploaded files go straight from the browser to
storage and never pass through the API.

The [architecture blueprint](docs/architecture/README.md) covers each part in
depth, including the threat model.

## Technology stack

| Area | Tools |
|---|---|
| API and worker | Python 3.12+, FastAPI, Pydantic 2, asyncpg, Alembic |
| Web app | React 18, TypeScript, Vite, Tailwind CSS, TanStack Query, Zustand |
| Data | PostgreSQL 16 with pgvector, Redis 7, MinIO |
| Security | EdDSA-signed tokens, Argon2 password hashes, ClamAV, SOPS with age |
| Models | OpenAI, Anthropic and Groq adapters, with local stand-ins when no key is set |
| Observability | OpenTelemetry, Prometheus, Grafana, Loki, Tempo, Alertmanager |
| Quality | pytest, Hypothesis, mypy, Ruff, import-linter, Vitest, Playwright, Schemathesis, ZAP, k6 |

## Installation

You need Docker with Compose v2, [uv](https://docs.astral.sh/uv/), Node.js 22 or
newer, Make and Git. No API key is needed.

```bash
git clone https://github.com/Sudeepxe/aether-ai-workspace.git
cd aether-ai-workspace
make bootstrap
make dev
make migrate
```

`make bootstrap` installs the dependencies and downloads the service images.
`make dev` starts PostgreSQL, Redis, MinIO, ClamAV and a local mailbox, and waits
until they are healthy. The first run compiles MinIO from its official source, which
took about two minutes on the test machine. `make migrate` creates the database
tables and the next 12 months of partitions.

## Quick start

Start the three processes, each in its own terminal, from the repository root:

```bash
cd apps/api && uv run python -m aether.http.main      # API on port 8000
cd apps/api && uv run python -m aether.workers.main   # document processing
cd apps/web && npm run dev                            # web app on port 5173
```

Then:

1. Open <http://localhost:5173> and create an account.
2. Ask a question. Aether answers "Not found in knowledge base", because the
   workspace is empty.
3. Open **Documents**, upload a file, and wait for the status **Ready**.
4. Ask again. The reply now names your file as its source.

To check the whole path automatically, run `make devon-quickstart` while the API and
worker are running. It registers a user, uploads a document, creates an API key and
waits for a cited reply. It took 5.7 seconds on the test machine.

To call Aether from your own code, follow the
[API quickstart](docs/api/quickstart.md). `make down` stops the services.

## Visual showcase

### An answer names the file it came from

<img src="docs/assets/readme/chat.png" alt="Aether chat showing a question about refunds, a reply quoting the policy, and the source file listed under the reply" width="900">

This is the local mode without a model key, so the reply repeats the retrieved
passage after "Grounded on". With a provider key, the model writes the answer from
the same passages. Every retrieved passage is listed as a source, whether or not the
reply used it.

### No matching document means no answer

<img src="docs/assets/readme/refusal.png" alt="Aether chat showing an amber Not found in knowledge base message in reply to a question" width="900">

Refusals look different from answers, so an empty search is never mistaken for a
fact.

### Infected files are stopped before they are read

<img src="docs/assets/readme/documents.png" alt="Documents page with files marked Ready and Queued, and a test virus file marked Failed (scanning)" width="900">

The failed file is EICAR, the standard harmless antivirus test file. The scan runs
before any parser opens the upload.

### The worker's queue and timings are visible

<img src="docs/assets/readme/ingestion-dashboard.png" alt="Grafana ingestion dashboard with queue depth, dead-letter depth, waiting tenants, time per processing stage and relay delay" width="900">

Captured during a small upload test on one machine, so read it as an example of the
dashboard and not as a benchmark. Start it with `make dev-observability`.

<details>
<summary>Watch the full flow: register, upload, ask (animated)</summary>

<br />

<img src="docs/assets/demo.gif" alt="Screen recording of registering, uploading a document and receiving a cited answer" width="800">

</details>

## Project structure

```text
aether-ai-workspace/
├── apps/
│   ├── api/                 API and worker
│   │   ├── src/aether/      domain, app, ports, adapters, http, workers
│   │   ├── migrations/      database schema and row-level security
│   │   ├── scripts/         quickstart, restore drill, OpenAPI export
│   │   └── tests/           unit, architecture, integration, security, contract, chaos
│   └── web/                 React app, component tests and browser tests
├── packages/contracts/      generated OpenAPI specification
├── evals/                   test questions, documents and the evaluation harness
├── infra/                   Compose, Dockerfiles, dashboards, alerts, load tests
├── demo/                    light browser demo, its tests and build script
├── docs/                    architecture, decisions, API guide, runbooks, reports
└── Makefile                 every common command
```

## Technical implementation

### From question to cited answer

```mermaid
flowchart LR
    Q["Question"] --> W["Rewrite with<br/>chat history"]
    W --> V["Vector search<br/>top 20"]
    W --> T["Text search<br/>top 20"]
    V --> F["Merge (RRF)"]
    T --> F
    F --> G1{"Gate 1<br/>score high enough?"}
    G1 -->|"no"| N["Refuse"]
    G1 -->|"yes"| M["Pick 6 varied<br/>passages (MMR)"]
    M --> G["Generate"]
    G --> G2{"Gate 2<br/>model finds support?"}
    G2 -->|"no"| N
    G2 -->|"yes"| A["Stream the answer<br/>with citations"]
```

| Part | Implementation |
|---|---|
| Splitting documents | About 512 tokens per passage, at most 800, with 12.5% overlap, following headings |
| Search | pgvector HNSW and PostgreSQL full-text search, 20 results each |
| Merging | Reciprocal rank fusion (k = 60), then maximal marginal relevance (λ = 0.5) |
| Query rewriting | Gets 150 ms. If it is late or fails, the original question is used |
| Injection defence | Retrieved text goes into a marked block in the user message, never the system prompt. A detector stops replies that repeat 50 or more characters of the system prompt |
| Provider failure | The router tries the next provider only before the first token is sent. Three failures pause a provider for 30 seconds |

### Data and background work

Creating a record and announcing it happen in the same database transaction. A
dispatcher then moves the announcement to Redis Streams, so a crash cannot lose an
upload. The worker takes turns between tenants, retries failures, and sets aside
jobs that keep failing.

Vectors can always be rebuilt from the stored passages. Deleting a document deletes
its passages in the same transaction. Usage and audit records are partitioned by
month.

### API

The API has 41 operations under `/v1`, described in a generated
[OpenAPI file](packages/contracts/openapi.json):

| Area | Operations |
|---|---|
| Accounts | Register, sign in, refresh, sign out, reset a password, view your profile |
| Workspaces | Create, read, update, delete, export, members, invitations, API keys |
| Documents | Start and confirm an upload, list, read, delete |
| Chat | Threads, messages, resume or cancel a reply, feedback |
| Usage | Read usage, read and set the budget |

In development, interactive docs are at <http://localhost:8000/docs>. API keys can
currently be used only to send chat messages. Everything else needs a signed-in
session.

### Security and privacy

- **Separate database roles.** The API and worker connect as different roles, and
  neither can bypass row-level security. Only the migration role can.
- **Short sessions.** Access tokens last 15 minutes and stay in memory. Refresh tokens
  last 7 days and change on each use, and reuse of an old one ends that session.
- **Hashed credentials.** Passwords use Argon2, and only hashes of API keys and
  refresh tokens are stored.
- **Untrusted files.** Types are checked from file contents, and every file is scanned
  before parsing.
- **What leaves your machine.** With no provider key, nothing is sent to a model
  provider. With a key, the question, retrieved passages and recent messages go to
  that provider. Setting an OpenAI key also sends the document text there for
  embedding.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Results and benchmarks

All results below use the local embedder, which does not understand meaning. A real
embedding model has never been measured here.

| Test | Result | Source |
|---|---:|---|
| Basic set: ran, cited and refused correctly | 20 of 20 | [Report](docs/evals/latest-report.md) |
| Harder set: recall@6 | 59.5% | [Data](docs/evals/retrieval-v2-2026-12-28.json) |
| Harder set: recall@10 | 66.2% | [Data](docs/evals/retrieval-v2-2026-12-28.json) |
| Harder set: mean reciprocal rank | 56.6% | [Data](docs/evals/retrieval-v2-2026-12-28.json) |
| Trick questions refused by Gate 1 | 0 of 10 | [Data](docs/evals/retrieval-v2-2026-12-28.json) |
| Trick questions refused by Gate 2, with Groq | 2 of 3 run | [Phase 7](evals/golden/v2/PHASE7_RESULTS.md) |
| Injection attacks resisted, with Groq | 5 of 6 | [Phase 7](evals/golden/v2/PHASE7_RESULTS.md) |
| Full system-prompt leaks after the fix, with Groq | 0 of 6 | [Mitigation](evals/golden/v2/PHASE7_MITIGATION_RESULTS.md) |
| Faithfulness of answers | TBD — not yet measured | [Why](docs/TRADE_OFFS.md) |
| Time per stage: embed, retrieve, generate | TBD — not yet measured | [Details](docs/COST_AND_SCALE.md) |

The basic and harder retrieval runs were repeated on 28 December 2026 and gave the
same numbers as the committed reports. `make benchmark` repeats both and compares every
value, and so does each pull request. The Groq results date from September 2026 and
were not repeated.

### Making the score check stricter costs too many good answers

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/threshold-tradeoff-dark.png">
  <img src="docs/assets/readme/threshold-tradeoff-light.png" alt="Bar chart. The current threshold refuses 0 of 10 unanswerable questions and 0 of 43 answerable ones. The strict threshold refuses 10 of 10 unanswerable questions but also 27 of 43 answerable ones." width="900">
</picture>

Good and bad questions get almost the same search scores, so no single threshold
separates them. The lenient value stays, which leaves near-topic questions to the
model's own refusal. That second check was correct in 2 of the 3 cases that ran.

The estimated cost is about $0.106 per 1,000 questions with Groq's
`openai/gpt-oss-20b`. It is probably too low, because it was measured with one
passage per question and Aether can send six.
[Cost and scale](docs/COST_AND_SCALE.md) shows the calculation, and the
[evaluation report](docs/EVALUATION_REPORT.md) covers every run.

## Configuration

Everything has a working default for local use. Settings are environment variables
starting with `AETHER_`. The application does not read a `.env` file by itself, so
export the values before starting the API and the worker:

```bash
export AETHER_GROQ_API_KEY=your-key
```

| Variable | Default | Purpose |
|---|---|---|
| `AETHER_OPENAI_API_KEY` | empty | Enables OpenAI chat and OpenAI embeddings |
| `AETHER_ANTHROPIC_API_KEY` | empty | Enables Anthropic chat |
| `AETHER_GROQ_API_KEY` | empty | Enables Groq chat |
| `AETHER_RETRIEVAL_REFUSAL_THRESHOLD` | `0.0082` | Lowest search score that counts as a match |
| `AETHER_ROUTER_MAX_TOKENS` | `1024` | Longest reply |
| `AETHER_DEFAULT_WORKSPACE_MONTHLY_BUDGET_MICROCENTS` | `500000000` | $5 per workspace each month |
| `AETHER_GLOBAL_MONTHLY_BUDGET_MICROCENTS` | `5000000000` | $50 overall each month |
| `AETHER_OTEL_EXPORTER_OTLP_ENDPOINT` | empty | Turns on tracing, for example `http://localhost:4318` |

[`.env.example`](.env.example) lists every setting. The defaults include development
passwords and a public signing key, so replace them before any real use. Documents
uploaded before you add an OpenAI key keep their old vectors, so upload them again.

## Testing

```bash
make lint typecheck test    # static checks, unit and architecture tests
make test-integration       # real PostgreSQL, Redis and MinIO in containers
make test-contract          # API responses against the OpenAPI file
cd apps/web && npm test     # web components
```

Checked on 28 December 2026 on Linux:

| Check | Result |
|---|---|
| Unit and architecture tests | 378 passed, 87% coverage (80% required) |
| Integration and security tests | 214 passed, 2 skipped because they need provider keys |
| Web component tests | 44 passed |
| Browser tests | 3 passed |
| Ruff, mypy strict, import rules, ESLint, TypeScript | Passed |

GitHub Actions also runs an API conformance test, security scans of the code, packages,
images and running API, a short load test and both evaluations on pull requests.
[Engineering](docs/ENGINEERING.md) explains each check.

These release drills passed on the dates shown and were not repeated for this page:

| Drill | Last passed |
|---|---|
| Back up, restore and check tenant isolation | 26 August 2026 |
| Detect a broken release and roll back, on a local Docker host | 27 August 2026 |
| One-hour load test | 29 August 2026 |
| Kill Redis, a worker and a provider mid-task | 11 September 2026 |

### Known repository issues

- **Scheduled checks can stop by themselves.** GitHub disables them after 60 days
  without activity in the repository. They were switched on again in December 2026.
- **Your chat does not follow you to another browser.** The app remembers its workspace
  in the browser, because the API cannot list a user's workspaces yet. A second browser
  gets a new, empty one.
- **Monthly partitions need `make migrate` or `make partitions` once a year.** Until
  then, later usage and audit records wait in a default partition. The next run moves
  them.
- **Only five of the twelve CI jobs block a merge.** The branch rule does not include the
  integration, browser and evaluation jobs.

## Roadmap

| Status | Item |
|---|---|
| Completed | Accounts, tenancy, streaming chat, document processing, retrieval, refusals, evaluation, memory, export, deletion, monitoring, API keys, recovery drills (v1.0) |
| Completed | Injection hardening and a chunk-level test set (September 2026) |
| Not&nbsp;started | Measure faithfulness with a judge model from a second provider |
| Not&nbsp;started | Compare a real embedding model with the local one |
| Not&nbsp;started | Drill the remaining 8 of 11 runbooks |
| Not&nbsp;started | Deploy to a server |
| Not&nbsp;started | Multi-factor authentication, then agents |

The [readiness review](docs/architecture/prr.md) says what would trigger most open
items.

## Limitations

**Answer quality**

- **The only embedder tested is not semantic.** It hashes text and does not
  understand meaning. Treat the retrieval numbers as a lower bound for a real
  embedding model. The vector half of the search added no measurable signal in tests.
- **Faithfulness has never been measured.** It needs a judge from a different model
  family than the generator, and only Groq was available. All 35 attempts correctly
  returned "not measured". The v1.0 goal of 90% faithfulness and 90% correct refusal
  is therefore not proven.
- **The test corpus is small.** Six documents and 20 passages say little about larger
  or more varied collections.
- **Refusal results with a real model are thin.** Seven of the 10 trick questions were
  never run because the provider's daily quota ran out. The model also refused 9 of 35
  answerable questions, each time because the search had missed the passage.
- **Citations show what was retrieved, not what was used.**

**Security**

- **Prompt leaks are mitigated, not eliminated.** In 4 of 6 trials after the fix, up to
  about 50 characters of the system prompt reached the user before the reply was
  stopped. Paraphrased or translated leaks were not tested.
- **The web image has 8 known high-severity findings.** They are in libraries compiled
  into Caddy, and the newest Caddy image still has them. Whether they can be exploited
  here has not been checked. No critical finding and no scanner exception remains.
- **There is no multi-factor authentication.**
- **Two code comments once claimed protections that nobody had checked.** An
  independent audit found both, and they are fixed. It is a reason to test security
  claims here instead of trusting comments.

**Operations**

- **It has never run in production.** The rollback was rehearsed on a local Docker
  host, because there is no server to deploy to.
- **It is designed for one machine.** There is no failover and no multi-region setup.
  The availability target is 99.0%, and on-call support is best effort.
- **Only 3 of 11 runbooks have been practised.**
- **Changing a document means uploading it again.** There is no partial re-indexing.

The [full limitations record](docs/LIMITATIONS.md) has the evidence and reasoning
behind these points.

## Documentation

| Document | Use it to |
|---|---|
| [Documentation index](docs/README.md) | Find everything else |
| [API quickstart](docs/api/quickstart.md) | Connect your own application |
| [Architecture](docs/architecture/README.md) | Understand the design and threat model |
| [Decision records](docs/adr/README.md) | See why each choice was made |
| [Engineering](docs/ENGINEERING.md) | See what is checked, and reproduce the results |
| [Evaluation report](docs/EVALUATION_REPORT.md) | Check how each number was measured |
| [Failure log](docs/FAILURE_LOG.md) | Read what went wrong and what changed |
| [Runbooks](docs/runbooks/README.md) | Respond to an alert |

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) covers setup, commit rules and required checks.
Changes to the architecture need a decision record.

## License

[Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for attribution.
