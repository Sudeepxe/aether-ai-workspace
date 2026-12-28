"""Creates missing monthly partitions for the usage and audit tables, for
this month and the next 12 (``make partitions``; ``make migrate`` runs it
too). Safe to repeat. Connects with AETHER_DATABASE_MIGRATOR_URL."""

from __future__ import annotations

import argparse
import asyncio
from datetime import UTC, datetime

import asyncpg

from aether.adapters.postgres.partitions import ensure_partitions
from aether.config import get_settings


async def _run(months_ahead: int) -> None:
    conn = await asyncpg.connect(get_settings().database_migrator_url)
    try:
        created = await ensure_partitions(
            conn, today=datetime.now(UTC).date(), months_ahead=months_ahead
        )
    finally:
        await conn.close()
    print(f"created {len(created)} partition(s)" + "".join(f"\n  {name}" for name in created))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--months-ahead", type=int, default=12)
    asyncio.run(_run(parser.parse_args().months_ahead))


if __name__ == "__main__":
    main()
