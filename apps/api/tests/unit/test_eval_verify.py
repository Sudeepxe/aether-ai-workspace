from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest
from evals.harness.verify import differences

pytestmark = pytest.mark.unit

_PUBLISHED = Path(__file__).resolve().parents[4] / "docs" / "evals"


@pytest.mark.parametrize("name", ["latest-report.json", "retrieval-v2-2026-12-28.json"])
def test_a_published_report_matches_itself(name: str) -> None:
    report = json.loads((_PUBLISHED / name).read_text())
    assert list(differences(copy.deepcopy(report), report)) == []


def test_names_the_query_and_metric_that_moved() -> None:
    published = {"per_query": [{"query_id": "q-1", "mrr": 1.0, "relevant_ranks": [1]}]}
    fresh = {"per_query": [{"query_id": "q-1", "mrr": 0.5, "relevant_ranks": [2]}]}
    assert list(differences(fresh, published)) == [
        "per_query[q-1].mrr: 0.5, published 1.0",
        "per_query[q-1].relevant_ranks[0]: 2, published 1",
    ]


def test_an_improvement_is_reported_too() -> None:
    assert list(differences({"recall": 0.9}, {"recall": 0.6})) == ["recall: 0.9, published 0.6"]


def test_rounding_noise_is_ignored_but_a_small_real_change_is_not() -> None:
    assert list(differences({"v": 0.1 + 0.2}, {"v": 0.3})) == []
    assert len(list(differences({"v": 0.3001}, {"v": 0.3}))) == 1


@pytest.mark.parametrize(
    ("fresh", "published"),
    [
        ({"a": 1}, {"a": 1, "b": 2}),
        ({"a": 1, "b": 2}, {"a": 1}),
        ({"a": [1]}, {"a": [1, 2]}),
        ({"a": None}, {"a": 0.0}),
        ({"a": True}, {"a": 1}),
        ({"a": []}, {"a": {}}),
    ],
)
def test_structural_differences_are_reported(fresh: object, published: object) -> None:
    assert len(list(differences(fresh, published))) == 1
