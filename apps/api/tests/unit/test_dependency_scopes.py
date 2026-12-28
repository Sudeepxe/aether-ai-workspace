"""Every dependency that holds a transaction must end before the response
is sent. test_commit_before_response.py shows why on two routes; this
checks the wiring of all of them, so a new route can't forget it.
"""

from __future__ import annotations

import inspect
from collections.abc import Iterator

import pytest
from fastapi.dependencies.models import Dependant

from aether.http.app import create_app
from aether.http.authz import _iter_api_routes

pytestmark = pytest.mark.unit


def _walk(dependant: Dependant) -> Iterator[Dependant]:
    for child in dependant.dependencies:
        yield child
        yield from _walk(child)


def test_every_yielding_dependency_ends_before_the_response() -> None:
    checked = 0
    too_late: list[str] = []
    for route in _iter_api_routes(create_app().routes):
        for dependant in _walk(route.dependant):
            if not inspect.isasyncgenfunction(dependant.call):
                continue
            checked += 1
            if dependant.scope != "function":
                too_late.append(f"{sorted(route.methods)} {route.path}: {dependant.call.__name__}")

    assert checked > 0, "found no yielding dependencies, so this test checks nothing"
    assert too_late == [], 'use Depends(..., scope="function") on these routes'
