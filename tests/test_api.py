"""API and HTTP surface tests for Kaya."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from kaya.api import FRONTEND_DIST, app


def test_api_examples_corpus_benchmarks_and_guard():
    with TestClient(app) as client:
        ex_resp = client.get("/api/examples?limit=4")
        assert ex_resp.status_code == 200
        ex_data = ex_resp.json()
        assert len(ex_data["examples"]) == 4

        corp_resp = client.get("/api/corpus?ticker=INTC")
        assert corp_resp.status_code == 200
        corp_data = corp_resp.json()
        assert corp_data["total_filings"] >= 100
        assert len(corp_data["schema"]["entities"]) == 10

        bench_resp = client.get("/api/benchmarks")
        assert bench_resp.status_code == 200
        assert bench_resp.json()["has_full_eval"] is True

        blocked = client.post("/api/cypher", json={"query": "MATCH (n:Entity) DELETE n"})
        assert blocked.status_code == 400

        docs_spa = client.get("/docs")
        assert "swagger-ui" not in docs_spa.text.lower()
        if FRONTEND_DIST.exists():
            assert docs_spa.status_code == 200
            pitch_spa = client.get("/pitch")
            assert pitch_spa.status_code == 200
            assert "<!doctype html>" in pitch_spa.text.lower()


@pytest.mark.integration
def test_api_health_and_readonly_cypher_against_hydradb():
    with TestClient(app) as client:
        h = client.get("/api/health")
        assert h.status_code == 200
        body = h.json()
        assert body["hydradb_ready"] is True
        assert body["namespace"] == "kaya_v2"

        c = client.post(
            "/api/cypher",
            json={"query": "MATCH (n:Entity {ns: 'kaya_v2'}) RETURN n.id AS id LIMIT 5"},
        )
        assert c.status_code == 200
        cdata = c.json()
        assert "columns" in cdata
        assert len(cdata["rows"]) >= 1
