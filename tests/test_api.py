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

        corp_resp = client.get("/api/corpus?ticker=INTC&limit=5")
        assert corp_resp.status_code == 200
        corp_data = corp_resp.json()
        assert corp_data["total_filings"] >= 100
        assert corp_data["total_filtered"] >= 10
        assert len(corp_data["chunks"]) <= 5
        assert len(corp_data["schema"]["entities"]) == 10

        port_resp = client.get("/api/portfolio?ticker=INTC")
        assert port_resp.status_code == 200
        port_data = port_resp.json()
        assert port_data["total_issuers"] >= 20
        assert port_data["issuers"][0]["ticker"] == "INTC"
        assert len(port_data["issuers"][0]["filings"]) >= 1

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


def test_source_version_subchunk_resolution_and_upload_chunker():
    from types import SimpleNamespace

    from kaya.graph_rag import extract_source_ids_from_result
    from kaya.ingest import chunk_document

    fake_res = SimpleNamespace(
        evidence=[
            SimpleNamespace(kind="passage", id="sv:abc123:chunk:2", text="[section: All Other] text without bracketed header"),
            SimpleNamespace(kind="passage", id="sv:other99:chunk:0", text="[NVDA_10k_2024.pdf#page_78#chunk_1] inline header"),
            SimpleNamespace(kind="passage", id="sv:stray00:chunk:0", text="[GD_10k_2022.pdf#page_72#chunk_1] stray non-cohort chunk"),
        ]
    )
    sids = extract_source_ids_from_result(
        fake_res,  # type: ignore[arg-type]
        sv_to_sid={"sv:abc123": "INTC_10k_2024.pdf#page_102#chunk_2"},
        allowed_sids={"INTC_10k_2024.pdf#page_102#chunk_2", "NVDA_10k_2024.pdf#page_78#chunk_1"},
    )
    assert sids == ["INTC_10k_2024.pdf#page_102#chunk_2", "NVDA_10k_2024.pdf#page_78#chunk_1"]

    chunks = chunk_document(ticker="AAPL", fiscal_year=2024, source_file="AAPL_10k_2024.txt", text="Paragraph one.\n\nParagraph two.", max_chars=20)
    assert len(chunks) == 2
    assert chunks[0].ticker == "AAPL"
    assert chunks[0].source_id.endswith("#page_1#chunk_1")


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
        assert isinstance(cdata["rows"], list)
        if body.get("graph_counts", {}).get("entities", 0) > 0:
            assert len(cdata["rows"]) >= 1

        td = client.post(
            "/api/temporal-diff",
            json={
                "question": "How did Intel stock-based compensation change between FY2022 and FY2024?",
                "ticker": "INTC",
                "earlier_as_of": "2022-12-31T23:59:59Z",
                "include_synthesis": False,
            },
        )
        assert td.status_code == 200
        tjson = td.json()
        assert "delta" in tjson
        assert "hydradb_invalidated_relations" in tjson["delta"]
        assert isinstance(tjson["delta"]["total_invalidated_in_graph"], int)
