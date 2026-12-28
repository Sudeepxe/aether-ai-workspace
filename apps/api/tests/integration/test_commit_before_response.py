"""A client may use what it just created as soon as it sees the response.

The transaction lives in a FastAPI dependency (http/deps.py). By default
FastAPI leaves such a dependency only after the response is sent, so the
next request could arrive before the commit and get a 404. A failed commit
would also come after the client was told 201.

A normal commit is so quick that a request loop hits that window only
sometimes. Here a deferred trigger makes each commit slow, and a second
connection looks at the database at the moment the response starts.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator

import asyncpg
import httpx
import pytest
import redis.asyncio as redis_asyncio
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from aether.config import get_settings

pytestmark = pytest.mark.integration


class _CountRowsWhenResponseStarts:
    def __init__(self, app: ASGIApp, pool: asyncpg.Pool, table: str) -> None:
        self._app = app
        self._pool = pool
        self._table = table
        self.committed_rows: int | None = None

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        async def observing_send(message: Message) -> None:
            if message["type"] == "http.response.start":
                self.committed_rows = await self._pool.fetchval(
                    f"SELECT count(*) FROM {self._table}"  # noqa: S608 — fixed names from this file
                )
            await send(message)

        await self._app(scope, receive, observing_send)


@pytest.fixture()
async def app(
    postgres_url: str,
    redis_url: str,
    redis_client: redis_asyncio.Redis,  # flushes rate-limit buckets on teardown
    monkeypatch: pytest.MonkeyPatch,
) -> AsyncIterator[ASGIApp]:
    hostpart = postgres_url.split("@", 1)[1]
    monkeypatch.setenv("AETHER_DATABASE_URL", f"postgresql://app_api:app-api-dev-only@{hostpart}")
    monkeypatch.setenv("AETHER_REDIS_URL", redis_url)
    get_settings.cache_clear()
    try:
        from aether.http.app import create_app

        fastapi_app = create_app()
        async with fastapi_app.router.lifespan_context(fastapi_app):
            yield fastapi_app
    finally:
        get_settings.cache_clear()


@pytest.fixture()
async def slow_commits(db_bootstrap_pool: asyncpg.Pool) -> AsyncIterator[None]:
    """A deferred constraint trigger runs inside COMMIT, after the route."""
    await db_bootstrap_pool.execute(
        """
        CREATE FUNCTION test_slow_commit() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN PERFORM pg_sleep(0.3); RETURN NULL; END $$;
        CREATE CONSTRAINT TRIGGER test_slow_commit AFTER INSERT ON workspaces
            DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION test_slow_commit();
        CREATE CONSTRAINT TRIGGER test_slow_commit AFTER INSERT ON threads
            DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION test_slow_commit();
        """
    )
    try:
        yield
    finally:
        await db_bootstrap_pool.execute("DROP FUNCTION test_slow_commit() CASCADE")


async def _post(app: ASGIApp, path: str, body: dict[str, str], token: str = "") -> httpx.Response:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="https://testserver") as client:
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        return await client.post(path, json=body, headers=headers)


async def test_new_rows_are_committed_before_the_response_starts(
    app: ASGIApp, db_bootstrap_pool: asyncpg.Pool, slow_commits: None
) -> None:
    credentials = {"email": f"{uuid.uuid4().hex}@example.com", "password": "s3cret!!"}
    await _post(app, "/v1/auth/register", {**credentials, "display_name": "Commit Test"})
    token = (await _post(app, "/v1/auth/login", credentials)).json()["access_token"]

    observed = _CountRowsWhenResponseStarts(app, db_bootstrap_pool, "workspaces")
    workspace = await _post(observed, "/v1/workspaces", {"name": "W"}, token)
    assert workspace.status_code == 201
    assert observed.committed_rows == 1

    observed = _CountRowsWhenResponseStarts(app, db_bootstrap_pool, "threads")
    threads_path = f"/v1/workspaces/{workspace.json()['id']}/threads"
    thread = await _post(observed, threads_path, {"title": "T"}, token)
    assert thread.status_code == 201
    assert observed.committed_rows == 1
