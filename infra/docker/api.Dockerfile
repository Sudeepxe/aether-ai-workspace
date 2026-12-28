# syntax=docker/dockerfile:1.7
# Aether API/worker image — one image, two entrypoints (Blueprint D3-1, §3.9.1).
# Multi-stage: uv builder -> slim non-root runtime.
# Base images pinned by digest, in `image:tag@digest` form so the tag
# stays human-readable next to the immutable pin (Ch. 10 F-1 discipline:
# no `latest`, no mutable tags). Digests captured 2026-12-28.
# --locked installs exactly what uv.lock lists, which is what CI audits and
# tests; the build fails if the lockfile is out of date.

FROM python:3.12-slim@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76 AS builder
COPY --from=ghcr.io/astral-sh/uv:0.11.32@sha256:df4cae8f3a96d175e2e5f992e597550000edbe78fdc2594d5cd8de1a217f504c /uv /usr/local/bin/uv
WORKDIR /build
ENV UV_PYTHON_DOWNLOADS=never UV_LINK_MODE=copy
# README.md must be present before the first `uv sync`: pyproject.toml
# declares it as the package readme, and hatchling validates the file
# exists while resolving project metadata, even with --no-install-project.
COPY apps/api/pyproject.toml apps/api/uv.lock apps/api/README.md ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-dev --no-install-project
COPY apps/api/src ./src
RUN --mount=type=cache,target=/root/.cache/uv uv sync --locked --no-dev

FROM python:3.12-slim@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76 AS runtime
RUN groupadd -r aether && useradd -r -g aether -u 10001 aether \
    && apt-get update && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=builder /build/.venv /app/.venv
COPY --from=builder /build/src /app/src
ENV PATH="/app/.venv/bin:$PATH" PYTHONPATH=/app/src PYTHONUNBUFFERED=1
USER aether
# Liveness endpoint only — readiness is checked by the orchestrator (§3.9.1).
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD curl -fsS http://localhost:8000/healthz || exit 1
# API entrypoint; worker containers override CMD with aether.workers.main.
CMD ["python", "-m", "aether.http.main"]
