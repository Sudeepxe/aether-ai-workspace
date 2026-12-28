"""extend monthly partitions and add default partitions

Revision ID: e8b1c4d92f07
Revises: d5ca40686afd
Create Date: 2026-12-28 14:50:00.000000

Expand-contract only (ADR-8.5): additive changes here; a later migration
does any contracting cleanup once N-1 compatibility is no longer needed.
No down-migrations run in production — ``downgrade()`` exists for local
dev/test only.

audit_events and usage_events were created with partitions for 2026-08 and
2026-09 only. From 2026-10-01 every insert failed with "no partition of
relation found for row", and registration returned a 500 because it writes
an audit row.

This adds monthly partitions through 2027-12, which keeps ADR-8.3's design
(retention by dropping whole months), plus a DEFAULT partition as a safety
net so a missing month can never reject a write again. Adding a month after
rows for it have landed in the default partition means moving those rows
first, so later months should still be created ahead of time.
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "e8b1c4d92f07"
down_revision: str | None = "d5ca40686afd"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None

_TABLES = ("audit_events", "usage_events")
_MONTHS = [(2026, month) for month in (10, 11, 12)] + [(2027, month) for month in range(1, 13)]


def upgrade() -> None:
    for table in _TABLES:
        for year, month in _MONTHS:
            next_year, next_month = (year + 1, 1) if month == 12 else (year, month + 1)
            op.execute(
                f"CREATE TABLE {table}_{year}_{month:02d} PARTITION OF {table} "
                f"FOR VALUES FROM ('{year}-{month:02d}-01') TO ('{next_year}-{next_month:02d}-01')"
            )
        op.execute(f"CREATE TABLE {table}_default PARTITION OF {table} DEFAULT")


def downgrade() -> None:
    for table in reversed(_TABLES):
        op.execute(f"DROP TABLE IF EXISTS {table}_default")
        for year, month in reversed(_MONTHS):
            op.execute(f"DROP TABLE IF EXISTS {table}_{year}_{month:02d}")
