# Aether AI Workspace — developer interface (SPRINT_0_PLAN §15).
# Every CI job has a make twin; CI is the authority, make is the convenience.

SHELL := /bin/bash
.DEFAULT_GOAL := help

API_DIR := apps/api
WEB_DIR := apps/web
COMPOSE := docker compose -f infra/compose/compose.yml

.PHONY: help bootstrap dev dev-observability down down-observability lint typecheck test test-integration test-contract build clean env-check secrets-edit secrets-env secrets-env-verify minio-setup openapi openapi-check secrets-rotation-drill devon-quickstart demo-gif migrate partitions benchmark

help: ## List targets
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}'

bootstrap: ## Full dev setup: toolchain check, deps, hooks, infra pull (target ≤15 min, NFR-M-1)
	@command -v docker >/dev/null || (echo "ERROR: docker required" && exit 1)
	@command -v uv >/dev/null || (echo "ERROR: uv required (https://docs.astral.sh/uv/)" && exit 1)
	@command -v node >/dev/null || (echo "ERROR: node LTS required" && exit 1)
	cd $(API_DIR) && uv sync
	cd $(WEB_DIR) && npm ci || npm install
	uv tool install pre-commit || true
	pre-commit install || true
	$(COMPOSE) --profile dev pull
	$(MAKE) env-check
	@echo "bootstrap complete — run 'make dev'"

dev: ## Start dev infra services (PG, Redis, MinIO, mailpit)
	$(COMPOSE) --profile dev up -d --wait
	$(MAKE) minio-setup
	@echo "infra up — api: cd $(API_DIR) && uv run python -m aether.http.main"

down: ## Stop dev infra
	$(COMPOSE) --profile dev down

dev-observability: ## Start the LGTM stack (Prometheus/Loki/Tempo/Grafana + otel-collector + Alertmanager, S9 §3.8)
	$(COMPOSE) --profile observability up -d --wait
	@echo "grafana: http://localhost:3000 (anonymous admin, dev-only) — set AETHER_OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318 to start exporting traces"

down-observability: ## Stop the LGTM stack
	$(COMPOSE) --profile observability down

minio-setup: ## Idempotently ensure the dev document-storage bucket exists (S5, ADR-3.8)
	cd $(API_DIR) && uv run python -c "\
import asyncio; \
from aether.adapters.minio.object_storage import MinioObjectStorage; \
from aether.config import get_settings; \
s = get_settings(); \
asyncio.run(MinioObjectStorage(endpoint=s.object_storage_endpoint, access_key=s.object_storage_access_key, secret_key=s.object_storage_secret_key, secure=s.object_storage_secure, bucket=s.object_storage_bucket).ensure_bucket())"

lint: env-check ## Ruff + import boundaries + eslint
	cd $(API_DIR) && uv run ruff format --check . && uv run ruff check . \
		&& uv run lint-imports --config pyproject.toml
	cd $(WEB_DIR) && npm run lint

typecheck: ## mypy --strict + tsc
	cd $(API_DIR) && uv run mypy
	cd $(WEB_DIR) && npm run typecheck

test: ## Python unit + architecture tests (integration lanes enable S1+)
	cd $(API_DIR) && uv run pytest -m "unit or architecture" --cov

test-integration: ## Real PG/Redis via testcontainers: integration + security marks (S1+)
	cd $(API_DIR) && uv run pytest -m "integration or security" --cov --cov-append

test-contract: ## OpenAPI diff + schemathesis conformance, real PG/Redis via testcontainers (S10 #107)
	cd $(API_DIR) && uv run python scripts/export_openapi.py --check
	cd $(API_DIR) && uv run pytest -m contract
	# No --cov here (unlike test/test-integration): this suite's own thin,
	# schema-conformance-shaped slice of the codebase can never reach the
	# repo-wide 80% bar in isolation, since each CI job runs coverage
	# accounting independently in its own fresh checkout (--cov-append only
	# accumulates *within* one job's multiple pytest invocations, not
	# across separate jobs) — the unit/integration jobs already own that gate.

migrate: ## Apply Alembic migrations, then create partitions (needs AETHER_DATABASE_MIGRATOR_URL reachable)
	cd $(API_DIR) && uv run alembic upgrade head
	$(MAKE) partitions

partitions: ## Create the next 12 months of usage and audit partitions (safe to repeat, ADR-8.3)
	cd $(API_DIR) && uv run python scripts/ensure_partitions.py

openapi: ## Regenerate packages/contracts/openapi.json from the app (ADR-9.2, generated artifact only)
	cd $(API_DIR) && uv run python scripts/export_openapi.py

openapi-check: ## Fail if the committed spec is out of date (CI contract-drift gate, §10.2)
	cd $(API_DIR) && uv run python scripts/export_openapi.py --check

secrets-rotation-drill: ## Prove SOPS/age recipient rotation actually rotates (scratch files only, S10 #109)
	./infra/secrets/verify-rotation-drill.sh

benchmark: ## Rerun both published evaluations and compare every value (needs `make dev` + `make migrate`, no API key set)
	cd $(API_DIR) && export PYTHONPATH=../.. \
		&& uv run python -m evals.harness.cli run --report-json /tmp/aether-eval-v1.json \
		&& uv run python -m evals.harness.verify /tmp/aether-eval-v1.json ../../docs/evals/latest-report.json \
		&& uv run python -m evals.harness.retrieval_cli run --report-json /tmp/aether-eval-v2.json \
		&& uv run python -m evals.harness.verify /tmp/aether-eval-v2.json ../../docs/evals/retrieval-v2-2026-12-28.json

devon-quickstart: ## Prove docs/api/quickstart.md's claim for real (needs `make dev` + api + worker already running, S10 #110)
	cd $(API_DIR) && uv run python scripts/verify_devon_quickstart.py

demo-gif: ## Regenerate docs/assets/demo.gif (needs `make dev` + minio/clamav + api + worker already running, ffmpeg on PATH, S12 #125)
	cd apps/web && rm -rf demo-output && npx playwright test --config=playwright.demo.config.ts
	ffmpeg -y -i apps/web/demo-output/*/video.webm \
		-vf "fps=12,scale=800:-1:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer" \
		-loop 0 docs/assets/demo.gif
	rm -rf apps/web/demo-output

build: ## Build container images
	docker build -f infra/docker/api.Dockerfile -t aether-api:local .
	docker build -f infra/docker/web.Dockerfile -t aether-web:local .

env-check: ## Fail if .env has keys missing from .env.example (drift guard)
	@if [ -f .env ]; then \
		missing=$$(comm -23 <(grep -oE '^[A-Z_]+' .env | sort -u) <(grep -oE '^[A-Z_]+' .env.example | sort -u)); \
		if [ -n "$$missing" ]; then echo "ERROR: .env keys not in .env.example: $$missing"; exit 1; fi; \
	fi

secrets-edit: ## Edit encrypted secrets bundle (SOPS + age, ADR-7.5)
	sops infra/secrets/dev.enc.yaml

secrets-env: ## Print `export AETHER_*=value` lines decrypted from the secrets bundle, shell-quoted for eval — never pipe its output anywhere logged
	@./infra/secrets/env-export.sh infra/secrets/dev.enc.yaml

secrets-env-verify: ## Regression check: secrets-env only exports AETHER_* keys, correctly quoted for values with spaces/quotes (scratch bundle only, S12)
	@./infra/secrets/verify-secrets-env.sh

clean: ## Remove caches and build artifacts
	rm -rf $(API_DIR)/.venv $(API_DIR)/.mypy_cache $(API_DIR)/.ruff_cache $(API_DIR)/.pytest_cache
	rm -rf $(WEB_DIR)/node_modules $(WEB_DIR)/dist
