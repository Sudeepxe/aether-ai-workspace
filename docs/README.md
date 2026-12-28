# Documentation

Start with the [project README](../README.md) for an overview, installation and
results.

## Use and operate Aether

| Document | Contents |
|---|---|
| [API quickstart](api/quickstart.md) | From registration to a cited answer, with `curl` |
| [API guide](api/README.md) | Authentication, model providers and safe retries |
| [OpenAPI file](../packages/contracts/openapi.json) | Every operation and schema, generated from the code |
| [Runbooks](runbooks/README.md) | What to do for each alert |
| [Demo](../demo/README.md) | How the light browser demo is built, checked and deployed |
| [Load tests](../infra/k6/README.md) | What the k6 scripts check and their limits |

## Understand the design

| Document | Contents |
|---|---|
| [Architecture](architecture/README.md) | Index of the blueprint, chapter by chapter |
| [Decision records](adr/README.md) | 56 decisions, with rejected alternatives |
| [Deliberate trade-offs](TRADE_OFFS.md) | What is missing on purpose, and why |
| [Engineering](ENGINEERING.md) | Checks, reproducing the results, security scans and design notes |
| [Limitations](LIMITATIONS.md) | Every known gap, with evidence |
| [Cost, latency and scale](COST_AND_SCALE.md) | Cost per question, index lifecycle and scale limits |

The blueprint was written before the code and is frozen. Where the two differ, the
code and the newer decision records are right.

## Check the results

| Document | Contents |
|---|---|
| [Evaluation report](EVALUATION_REPORT.md) | Every measured number, with its command and constraints |
| [Basic evaluation](evals/README.md) | Latest run of the 20 basic cases |
| [Harder retrieval run](evals/retrieval-v2-2026-12-28.json) | Raw data for the 53-question set |
| [Harder question set](../evals/golden/v2/README.md) | How it was built, and its limits |
| [Readiness review](architecture/prr.md) | What was ready for v1.0 and what was not |

## Project history

| Document | Contents |
|---|---|
| [Delivery record](DELIVERY_RECORD.md) | What each sprint delivered, with evidence |
| [Failure log](FAILURE_LOG.md) | Three real failures, their causes and what changed |
| [First audit](RAG_AUDIT_REPORT.md) and [second audit](RAG_AUDIT_REPORT_V2.md) | Independent reviews of the search and answer pipeline |
| [Remediation plan](REMEDIATION_PLAN.md) and [summary](REMEDIATION_SUMMARY.md) | The response to both audits |
| [Sprint 0 plan](planning/sprint-0.md) | The original project setup |
| [Changelog](../CHANGELOG.md) | Changes by release |

The README images are in [assets/readme](assets/readme/). `build_assets.py` in that
folder rebuilds the banner and the chart from the evaluation data.
