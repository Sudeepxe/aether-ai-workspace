# aether-api

The Aether AI Workspace backend: **one codebase, two entrypoints** (Blueprint
D3-1) — `aether.http.main` (API) and `aether.workers.main` (worker).

## Layout (hexagonal, lint-enforced — Blueprint §3.3)

| Package | Rule |
|---|---|
| `aether.domain` | Pure. Imports no other internal layer. |
| `aether.app` | Use cases. Imports domain + ports only. |
| `aether.ports` | Interfaces owned by the core. |
| `aether.adapters` | Implement ports. Import ports only. |
| `aether.modules.*` | 1:1 with the Blueprint §3.2 service catalog. |
| `aether.http` / `aether.workers` | Inbound adapters / entrypoints. |

Boundaries are enforced by **import-linter** (config in `pyproject.toml`)
in three places: pre-commit, the CI lint lane, and
`tests/architecture/test_import_boundaries.py`.

## Where to start reading

| To understand | Open |
|---|---|
| How a chat message is answered | `src/aether/app/chat/send_message.py` |
| How search works | `src/aether/app/retrieval/hybrid_search.py` |
| How a document is processed | `src/aether/app/ingestion/process_document.py` |
| How providers are chosen | `src/aether/app/llm/router.py` |
| Every setting | `src/aether/config.py` |

## Commands

From the repo root: `make lint`, `make typecheck`, `make test`,
`make test-integration`, `make migrate`. See the
[root README](../../README.md#quick-start) to run the whole application.

Locally within this app, after `uv sync`:

```bash
uv run python -m aether.http.main       # API on port 8000
uv run python -m aether.workers.main    # worker, metrics on port 9090
uv run pytest -m "unit or architecture"
```
