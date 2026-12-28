"""ensure_partitions against real Postgres (ADR-8.3)."""

from __future__ import annotations

from datetime import UTC, date, datetime

import asyncpg
import pytest

from aether.adapters.postgres.partitions import ensure_partitions, upcoming_months

pytestmark = [pytest.mark.integration]


def test_upcoming_months_crosses_a_year_end() -> None:
    assert upcoming_months(date(2028, 11, 30), 2) == [
        date(2028, 11, 1),
        date(2028, 12, 1),
        date(2029, 1, 1),
    ]


async def _insert_audit_event(conn: asyncpg.Connection, occurred_at: datetime) -> str:
    landed_in: str = await conn.fetchval(
        """
        INSERT INTO audit_events (id, action, target_type, target_id, occurred_at)
        VALUES (gen_random_uuid(), 'test.event', 'test', gen_random_uuid(), $1)
        RETURNING tableoid::regclass::text
        """,
        occurred_at,
    )
    return landed_in


async def test_creates_missing_months_and_moves_rows_out_of_the_default(
    db_bootstrap_pool: asyncpg.Pool,
) -> None:
    last_instant = datetime(2028, 1, 31, 23, 59, 59, tzinfo=UTC)
    async with db_bootstrap_pool.acquire() as conn:
        assert await _insert_audit_event(conn, last_instant) == "audit_events_default"
        assert (
            await _insert_audit_event(conn, datetime(2028, 5, 1, tzinfo=UTC))
            == "audit_events_default"
        )
        # A client in another time zone must get the same boundaries.
        await conn.execute("SET timezone = 'Asia/Kolkata'")

        created = await ensure_partitions(conn, today=date(2027, 12, 28), months_ahead=2)

        # 2027-12 already exists from the migration.
        assert created == [
            "audit_events_2028_01",
            "audit_events_2028_02",
            "usage_events_2028_01",
            "usage_events_2028_02",
        ]
        rows = await conn.fetch(
            "SELECT tableoid::regclass::text AS partition, occurred_at "
            "FROM audit_events ORDER BY occurred_at"
        )
        assert [(r["partition"], r["occurred_at"]) for r in rows] == [
            ("audit_events_2028_01", last_instant),
            ("audit_events_default", datetime(2028, 5, 1, tzinfo=UTC)),
        ]
        assert (
            await _insert_audit_event(conn, datetime(2028, 2, 1, tzinfo=UTC))
            == "audit_events_2028_02"
        )
        assert await ensure_partitions(conn, today=date(2027, 12, 28), months_ahead=2) == []


async def test_new_partitions_match_the_migrated_ones(db_bootstrap_pool: asyncpg.Pool) -> None:
    """Same indexes and constraints as a partition made by the migration,
    and still no direct access for the application roles."""
    async with db_bootstrap_pool.acquire() as conn:
        await ensure_partitions(conn, today=date(2028, 3, 1), months_ahead=0)

        async def shape(partition: str) -> tuple[list[str], list[str]]:
            indexes = await conn.fetch(
                "SELECT indexdef FROM pg_indexes WHERE tablename = $1", partition
            )
            constraints = await conn.fetch(
                "SELECT contype::text || pg_get_constraintdef(oid) AS c "
                "FROM pg_constraint WHERE conrelid = $1::text::regclass",
                partition,
            )
            return (
                sorted(r["indexdef"].split(" USING ")[1] for r in indexes),
                sorted(r["c"] for r in constraints),
            )

        for table in ("audit_events", "usage_events"):
            assert await shape(f"{table}_2028_03") == await shape(f"{table}_2027_12")
        granted = await conn.fetchval(
            "SELECT count(*) FROM information_schema.role_table_grants "
            "WHERE table_name = 'audit_events_2028_03' AND grantee IN ('app_api', 'app_worker')"
        )
    assert granted == 0
