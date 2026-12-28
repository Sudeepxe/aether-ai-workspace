"""Creates the monthly partitions of the usage and audit tables ahead of
time (ADR-8.3). Needs the migration role: app_api and app_worker cannot
create tables, by design (ADR-8.1).

Each table also has a default partition, so a missing month never rejects
a write. PostgreSQL refuses to add a partition for a month whose rows are
already in the default one, so those rows are moved in the same step.
"""

from __future__ import annotations

from datetime import date
from itertools import pairwise

import asyncpg

PARTITIONED_TABLES = ("audit_events", "usage_events")


def upcoming_months(today: date, months_ahead: int) -> list[date]:
    """The first day of this month and of the next ``months_ahead``."""
    first = today.year * 12 + today.month - 1
    return [date(i // 12, i % 12 + 1, 1) for i in range(first, first + months_ahead + 1)]


async def ensure_partitions(
    conn: asyncpg.Connection, *, today: date, months_ahead: int
) -> list[str]:
    """Creates the partitions that don't exist yet and returns their names."""
    months = upcoming_months(today, months_ahead + 1)
    created = []
    for table in PARTITIONED_TABLES:
        for start, end in pairwise(months):
            name = f"{table}_{start:%Y_%m}"
            async with conn.transaction():
                # Month boundaries must not follow the client's time zone.
                await conn.execute("SET LOCAL timezone = 'UTC'")
                # Two runs at once would otherwise race to create a table.
                await conn.execute("SELECT pg_advisory_xact_lock(hashtext('ensure_partitions'))")
                if await conn.fetchval("SELECT to_regclass($1)", name) is not None:
                    continue
                # Blocks inserts between moving the rows and attaching.
                await conn.execute(f"LOCK TABLE {table} IN SHARE ROW EXCLUSIVE MODE")
                await conn.execute(
                    f"CREATE TABLE {name} (LIKE {table} INCLUDING DEFAULTS INCLUDING CONSTRAINTS)"
                )
                # The names above and below come from this module only.
                await conn.execute(
                    f"WITH moved AS (DELETE FROM {table}_default "  # noqa: S608
                    f"WHERE occurred_at >= '{start}' AND occurred_at < '{end}' RETURNING *) "
                    f"INSERT INTO {name} SELECT * FROM moved"
                )
                await conn.execute(
                    f"ALTER TABLE {table} ATTACH PARTITION {name} "
                    f"FOR VALUES FROM ('{start}') TO ('{end}')"
                )
            created.append(name)
    return created
