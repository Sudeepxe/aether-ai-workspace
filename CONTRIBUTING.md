# Contributing

Solo project, team-shaped process (ADR-9.4): every change goes through a PR
with the template's self-review checklist, required CI, squash-merge with a
Conventional-Commit title.

## Setup

Prereqs: Docker + compose v2, [uv](https://docs.astral.sh/uv/), Node 22 LTS,
make and git ≥ 2.40. `sops` and `age` are needed only to edit the encrypted
secrets. Then follow [Installation](README.md#installation) and
[Quick start](README.md#quick-start) in the README.

## Conventions

- **Branches:** `feat|fix|chore|docs|adr/<scope>-<slug>`, lifetime ≤ 3 days;
  trunk-based, `main` always releasable.
- **Commits:** Conventional Commits; scopes are the Blueprint §3.2 module
  names (`auth`, `router`, `retrieval`, `ingestion`, `web`, `infra`, `adr`);
  footer carries traceability (`Refs: FR-KB-5, ADR-8.6`).
- **Quality gates (all have make twins; CI is authority):**
  `make lint` (ruff, import boundaries, eslint) · `make typecheck`
  (mypy --strict, tsc) · `make test`.
- **Import boundaries** (Blueprint §3.3) are non-negotiable and enforced in
  three places: pre-commit, CI, and the architecture test suite.

## ADRs

An architectural change (new dependency, new boundary, changed contract)
needs an ADR (`docs/adr/0000-adr-template.md`). Accepted ADRs are immutable;
supersede with a new one.

## Before opening a pull request

```bash
make lint typecheck test
make test-integration       # needs Docker
make benchmark              # needs `make dev` and `make migrate`; compares the published results
cd apps/web && npm test
```

Changes to API routes also need `make openapi`, which regenerates the committed
specification. Changes to `docs/` are checked for broken links in CI.
[Engineering](docs/ENGINEERING.md) lists every check.

Never write a metric or benchmark into a file unless you ran it. If it has not been
measured, write `TBD — not yet measured`. The full rules are in
[CLAUDE.md](CLAUDE.md).

## Testing standards

See section 18 of the [Sprint 0 plan](docs/planning/sprint-0.md): requirement-
traceable names where applicable, no sleeps, no real network in unit tests,
frozen clocks via ports, synthetic fixtures only.
