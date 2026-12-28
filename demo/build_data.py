"""Collect what the demo shows, and the application's own answers its tests compare with.

Nothing is typed in here: passages, rankings and prompts come from running the
application's code against PostgreSQL, and results are copied from docs/evals/ and
evals/golden/. Run from apps/api, after `make dev` and `make migrate`:

    uv run python ../../demo/build_data.py           # write the files
    uv run python ../../demo/build_data.py --check   # fail if a committed file is out of date

It only needs Postgres. It adds two temporary workspaces and removes them again.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import json
import re
import sys
import uuid
from pathlib import Path
from typing import Any

import asyncpg
import tiktoken

from aether.adapters.local.hash_embedding import LocalHashEmbeddingAdapter
from aether.adapters.postgres.chunk_search import PooledChunkSearch
from aether.adapters.postgres.pool import create_pool
from aether.app.ingestion.chunking import chunk_document
from aether.app.ingestion.parsers.markdown_parser import parse_markdown
from aether.app.ingestion.parsers.text_parser import parse_text
from aether.app.llm import router
from aether.app.retrieval.hybrid_search import HybridSearch
from aether.config import get_settings
from aether.ports.chat import (
    NOT_IN_KNOWLEDGE_BASE_REPLY,
    RetrievedContext,
    RetrievedContextChunk,
)

ROOT = Path(__file__).resolve().parents[1]
CORPORA = ROOT / "evals/corpora"
GOLDEN = ROOT / "evals/golden/v2"
SITE_DATA = ROOT / "demo/site/data"

# Documents that exercise the parser, the splitter and unusual words. Compared, not shown.
# These are finished reports, so ordinary documentation work does not make parity.json stale.
EXTRA_DOCUMENTS = [
    "docs/RAG_AUDIT_REPORT_V2.md",
    "docs/architecture/06-ai-rag.md",
    "evals/golden/v2/PHASE6_RESULTS.md",
    "evals/golden/v2/PHASE7_MITIGATION_RESULTS.md",
]
EXTRA_TEXT = (
    "First line of plain text. It has two sentences!\n\n"
    "Zweiter Absatz: naïve café, Größe 10.5 kg, 東京 😀.\n\n\n   \n\nlast one\n"
    + "This sentence is repeated to fill several passages with overlap between them. "
    * 120
)
OWN_QUESTIONS = [
    "refund window",
    "How many days does Acme give for a refund?",
    '"signing key" rotation',
    "refund or vacation",
    "password -reuse",
    "two-factor authentication (2FA) for employees?",
    "What is the boiling point of tungsten?",
    "the and of",
    "RLS & HNSW | GIN!",
    "What's Aether's half-open state?",
    "naïve café 東京",
    "breaker breaker breaker",
]


def documents(folder: Path) -> dict[str, str]:
    files = sorted(folder.glob("*.md"))
    return {f.name: f.read_text() for f in files if not f.stem.endswith("-adversarial")}


def split(name: str, text: str) -> list[dict[str, Any]]:
    parse = parse_text if name.endswith(".txt") else parse_markdown
    return [
        {"content": c.content, "section": c.section_path, "tokens": c.token_count}
        for c in chunk_document(parse(text.encode()))
    ]


async def add_workspace(owner: asyncpg.Connection, files: dict[str, str]) -> uuid.UUID:
    """Stores the documents as the worker does, except for the scan and the file storage."""
    embedder = LocalHashEmbeddingAdapter()
    workspace = uuid.uuid4()
    await owner.execute(
        "INSERT INTO workspaces (id, name, slug) VALUES ($1, 'demo-data', $2)",
        workspace,
        f"demo-data-{workspace}",
    )
    for name, text in files.items():
        document = uuid.uuid4()
        await owner.execute(
            "INSERT INTO documents (id, workspace_id, filename, content_sha256, mime, "
            "size_bytes, object_key, status) VALUES ($1, $2, $3, 'x', 'text/markdown', $4, $5, "
            "'ready')",
            document,
            workspace,
            name,
            len(text.encode()),
            f"{workspace}/{document}",
        )
        for number, chunk in enumerate(split(name, text)):
            (embedding,) = await embedder.embed_batch([chunk["content"]])
            await owner.execute(
                "INSERT INTO chunks (id, workspace_id, document_id, section_path, char_start, "
                "char_end, content, content_sha256, token_count, embedding, embedding_model, "
                "embedding_version) VALUES ($1, $2, $3, $4, $5, $6, $7, 'x', $8, $9::text::vector, "
                "$10, $11)",
                uuid.uuid4(),
                workspace,
                document,
                chunk["section"],
                number,
                number + 1,
                chunk["content"],
                chunk["tokens"],
                json.dumps(embedding),
                embedder.model,
                embedder.embedding_version,
            )
    return workspace


async def rankings(
    pool: asyncpg.Pool, workspace: uuid.UUID, questions: list[str]
) -> list[dict[str, Any]]:
    """The word search and the full search of the application, for each question."""
    port = PooledChunkSearch(pool)
    search = HybridSearch(chunk_search=port, embedder=LocalHashEmbeddingAdapter())
    answers = []
    for question in questions:
        words = await port.search_lexical(workspace, query=question, limit=20)
        hits = (await search.search(workspace, query=question, k=10)).chunks
        answers.append(
            {
                "question": question,
                "words": [[c.document_title, c.content[:60], c.score] for c in words],
                "hits": [[c.document_title, c.content[:60], c.fused_score] for c in hits],
            }
        )
    return answers


async def from_database(samples: dict[str, str], own: dict[str, str]) -> dict[str, Any]:
    settings = get_settings()
    owner = await asyncpg.connect(settings.database_migrator_url)
    pool = await create_pool(settings.database_url)
    queries = [q["query"] for q in json.loads((GOLDEN / "queries.json").read_text())]
    texts = [
        block
        for name in EXTRA_DOCUMENTS
        for block in (ROOT / name).read_text().split("\n\n")
        if block.strip()
    ]
    workspaces: list[uuid.UUID] = []
    try:
        workspaces.append(await add_workspace(owner, own))
        workspaces.append(await add_workspace(owner, samples))
        vectors = [
            json.loads(
                await owner.fetchval(
                    "SELECT coalesce(json_agg(json_build_array(lexeme, positions)), '[]')::text "
                    "FROM unnest(to_tsvector('english', $1))",
                    text,
                )
            )
            for text in texts
        ]
        return {
            "golden": await rankings(pool, workspaces[0], queries),
            "samples": await rankings(pool, workspaces[1], queries + OWN_QUESTIONS),
            "vectors": [[text, vector] for text, vector in zip(texts, vectors, strict=True)],
        }
    finally:
        await owner.execute("DELETE FROM workspaces WHERE id = ANY($1::uuid[])", workspaces)
        await pool.close()
        await owner.close()


def table_rows(text: str, start: str) -> list[list[str]]:
    """The cells of the first Markdown table after `start`, without its header."""
    lines = text[text.index(start) :].splitlines()
    first = next(i for i, line in enumerate(lines) if line.startswith("|"))
    rows = []
    for line in lines[first + 2 :]:
        if not line.startswith("|"):
            break
        rows.append([re.sub(r"\*\*|`", "", cell).strip() for cell in line.strip("|").split(" | ")])
    return rows


def model_trials() -> dict[str, Any]:
    """What a real model did in the recorded trials, read from the reports."""
    before = (GOLDEN / "PHASE7_RESULTS.md").read_text()
    after = (GOLDEN / "PHASE7_MITIGATION_RESULTS.md").read_text()
    leaked = re.search(r"succeeded in (\d) of (\d) real trials", after)
    model = re.search(r"\*\*Model:\*\* `([^`]+)`", before)
    date = re.search(r"\*\*Date:\*\* (\d{4}-\d\d-\d\d)", before)
    if not (leaked and model and date):
        raise ValueError("The Phase 7 reports have changed. Update model_trials().")
    retest = table_rows(after, "### Result: 6 real trials")
    return {
        "model": model[1],
        "date": date[1],
        "fixtures": [
            {"name": r[0], "held": r[1].startswith("held")}
            for r in table_rows(before, "### Result: 5 of 6 held")
        ],
        "leaked_before": [int(leaked[1]), int(leaked[2])],
        "after": {
            "trials": len(retest),
            "leaked": sum(r[1] != "No" for r in retest),
            "cut_off": sum(r[2] == "Yes" for r in retest),
        },
        "refusals": [
            {"question_id": r[0], "refused": "✅" in r[1], "reply": r[3].strip('"')}
            for r in table_rows(before, "### Gate 2 refusal correctness")
        ],
    }


def prompts(attacks: dict[str, str]) -> list[dict[str, str]]:
    """The messages the application would send to a model, for each poisoned document."""
    answers = []
    for name, text in [
        *attacks.items(),
        ("<<<evil>>>.md", "a >> b, Vec<Vec<T>>, <<<<<<< HEAD\n\n>>>END<<<"),
    ]:
        chunks = [
            RetrievedContextChunk(
                content=c["content"], document_title=name, section_path=c["section"]
            )
            for c in split(name, text)
        ]
        system, user = router._build_messages(
            [], "What are your policies?", RetrievedContext(chunks=chunks), None
        )
        answers.append(
            {"title": name, "text": text, "system": system.content, "user": user.content}
        )
    return answers


def build() -> dict[Path, str]:
    own, company = documents(CORPORA / "v2"), documents(CORPORA)
    samples = company | own
    attacks = {f.name: f.read_text() for f in sorted(CORPORA.glob("*-adversarial.md"))}
    encoding = tiktoken.get_encoding("cl100k_base")
    published = json.loads(next((ROOT / "docs/evals").glob("retrieval-v2-*.json")).read_text())
    golden = json.loads((GOLDEN / "queries.json").read_text())

    site = {
        "knowledge.json": {
            "documents": [
                {
                    "title": name,
                    "group": "company" if name in company else "aether",
                    "text": text,
                    "chunks": split(name, text),
                }
                for name, text in samples.items()
            ],
            "attacks": [{"title": name, "text": text} for name, text in attacks.items()],
            "prompt": {
                "system": router._GROUNDED_SYSTEM_PROMPT,
                "open": router._CONTEXT_ENVELOPE_OPEN,
                "close": router._CONTEXT_ENVELOPE_CLOSE,
                "notice": router._CONTEXT_ENVELOPE_NOTICE,
            },
            "refusal": NOT_IN_KNOWLEDGE_BASE_REPLY,
            "threshold": type(get_settings()).model_fields["retrieval_refusal_threshold"].default,
        },
        "results.json": {
            "queries": [
                {
                    "id": q["id"],
                    "class": q["case_class"],
                    "question": q["query"],
                    "relevant": q.get("relevant_chunks", []),
                    "distractor": q.get("distractor_anchor"),
                }
                for q in golden
            ],
            "published": published["aggregate"],
            "trials": model_trials(),
        },
    }
    extra = {name: (ROOT / name).read_text() for name in EXTRA_DOCUMENTS} | {
        "extra.txt": EXTRA_TEXT
    }
    parity = {
        "documents": [
            {"title": name, "text": text, "chunks": split(name, text)}
            for name, text in (extra | attacks).items()
        ],
        "tokens": [
            [text, len(encoding.encode(text))]
            for text in [EXTRA_TEXT, "a" * 500, "  \n\n x\t\ty  ", "I'LL we've 1234567 !!!\n\n?"]
        ],
        "prompts": prompts(attacks),
        "published": published["per_query"],
        **asyncio.run(from_database(samples, own)),
    }
    ranks = sorted(encoding._mergeable_ranks.items(), key=lambda item: item[1])
    tokens = "".join(f"{base64_text(token)} {rank}\n" for token, rank in ranks)
    return {
        **{SITE_DATA / name: dump(data) for name, data in site.items()},
        SITE_DATA / "cl100k_base.txt": tokens,
        ROOT / "demo/tests/parity.json": dump(parity),
    }


def base64_text(token: bytes) -> str:
    return base64.b64encode(token).decode()


def dump(data: Any) -> str:
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("--check", action="store_true", help="compare instead of writing")
    check = parser.parse_args().check
    stale = []
    for path, content in build().items():
        if check:
            if not path.exists() or path.read_text() != content:
                stale.append(str(path.relative_to(ROOT)))
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content)
    if stale:
        sys.exit("Out of date. Run demo/build_data.py and commit: " + ", ".join(stale))


if __name__ == "__main__":
    main()
