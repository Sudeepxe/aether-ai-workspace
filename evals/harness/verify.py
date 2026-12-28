"""Checks that a fresh evaluation run matches the published one.

``python -m evals.harness.verify FRESH.json PUBLISHED.json`` compares every
value and exits 1 if any differs. ``make benchmark`` and CI run it for both
golden sets. With the local embedder and echo generator nothing in a run is
random, so a difference means the code or the golden set changed a result.

This says the numbers are reproducible, not that they are good: v2's recall
is low, and a change that improves it fails here too, until the new result
is published.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from collections.abc import Iterator
from pathlib import Path

# Enough for the last bits of a sum to differ between CPUs, and nothing more.
_FLOAT_TOLERANCE = 1e-9


def differences(fresh: object, published: object, path: str = "") -> Iterator[str]:
    if isinstance(fresh, dict) and isinstance(published, dict):
        for key in sorted(fresh.keys() | published.keys()):
            where = f"{path}.{key}" if path else str(key)
            if key not in published:
                yield f"{where}: not in the published result"
            elif key not in fresh:
                yield f"{where}: missing from the fresh run"
            else:
                yield from differences(fresh[key], published[key], where)
    elif isinstance(fresh, list) and isinstance(published, list):
        if len(fresh) != len(published):
            yield f"{path}: {len(fresh)} entries, published {len(published)}"
        for i, (a, b) in enumerate(zip(fresh, published, strict=False)):
            # A case's own name says more than its position.
            name = b.get("query_id") or b.get("case_id") if isinstance(b, dict) else None
            yield from differences(a, b, f"{path}[{name or i}]")
    elif isinstance(fresh, float) and isinstance(published, float):
        if not math.isclose(fresh, published, rel_tol=0, abs_tol=_FLOAT_TOLERANCE):
            yield f"{path}: {fresh}, published {published}"
    elif type(fresh) is not type(published) or fresh != published:
        yield f"{path}: {fresh!r}, published {published!r}"


def main() -> None:
    parser = argparse.ArgumentParser(description="Compare a fresh eval run with a published one")
    parser.add_argument("fresh", type=Path)
    parser.add_argument("published", type=Path)
    args = parser.parse_args()
    found = list(
        differences(json.loads(args.fresh.read_text()), json.loads(args.published.read_text()))
    )
    if not found:
        print(f"every value matches {args.published}")
        return
    print(f"{len(found)} value(s) differ from {args.published}:", file=sys.stderr)
    for line in found[:40]:
        print(f"  {line}", file=sys.stderr)
    raise SystemExit(1)


if __name__ == "__main__":
    main()
