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


def test_graph_rag_filters_boilerplate_and_unrelated_issuers_and_caps_tokens(monkeypatch):
    import asyncio
    from types import SimpleNamespace

    import tiktoken

    from kaya.data import FilingChunk
    from kaya.graph_rag import KayaGraphEngine, _edge_matches_tickers, _is_boilerplate

    assert _is_boilerplate("thing:company") is True
    assert _is_boilerplate("org:the-company", "The Company") is True
    assert _is_boilerplate("org:intel", "Intel Corporation") is False

    nodes_lookup = {
        "org:intel": {"name": "Intel Corporation"},
        "org:cat": {"name": "Caterpillar Inc."},
        "topic:ip": {"name": "Intellectual Property"},
    }
    assert _edge_matches_tickers({"from": "org:intel", "to": "topic:ip"}, nodes_lookup, ["INTC"]) is True
    assert _edge_matches_tickers({"from": "org:cat", "to": "topic:ip"}, nodes_lookup, ["INTC"]) is False
    assert _edge_matches_tickers({"from": "org:cat", "to": "topic:ip"}, nodes_lookup, ["CAT"]) is True

    long_text = ("Intel Foundry wafer manufacturing capacity expanded in FY2024. " * 250).strip()
    c_intc = FilingChunk(
        idx=0,
        source_id="INTC_10k_2024.pdf#page_10#chunk_1",
        source_file="INTC_10k_2024.pdf",
        ticker="INTC",
        fiscal_year=2024,
        event_time="2024-12-31T00:00:00Z",
        page_id="page_10",
        chunk_id="chunk_1",
        text=long_text,
    )
    c_nvda = FilingChunk(
        idx=1,
        source_id="NVDA_10k_2024.pdf#page_12#chunk_1",
        source_file="NVDA_10k_2024.pdf",
        ticker="NVDA",
        fiscal_year=2024,
        event_time="2024-12-31T00:00:00Z",
        page_id="page_12",
        chunk_id="chunk_1",
        text=long_text,
    )
    monkeypatch.setenv("KAYA_LOW_MEMORY", "0")
    engine = KayaGraphEngine([c_intc, c_nvda])

    entities = [
        SimpleNamespace(id="org:intel", name="Intel Corporation", type="ORG", aliases=["INTC"]),
        SimpleNamespace(id="org:nvidia", name="NVIDIA Corporation", type="ORG", aliases=["NVDA"]),
        SimpleNamespace(id="topic:ai-chips", name="AI Accelerators", type="TOPIC", aliases=[]),
        SimpleNamespace(id="thing:company", name="Company", type="ORG", aliases=[]),
        SimpleNamespace(id="org:caterpillar", name="Caterpillar Inc.", type="ORG", aliases=["CAT"]),
        SimpleNamespace(id="org:goldman", name="Goldman Sachs", type="ORG", aliases=["GS"]),
    ]
    relations = [
        SimpleNamespace(
            id="e_bp",
            from_entity="thing:company",
            type="HAS_RISK",
            to_entity="topic:ai-chips",
            properties={},
            event_time="2024-12-31",
            is_current=True,
            invalidated_at=None,
        ),
        SimpleNamespace(
            id="e_cat",
            from_entity="org:caterpillar",
            type="SUPPLIES",
            to_entity="org:goldman",
            properties={},
            event_time="2024-12-31",
            is_current=False,
            invalidated_at="2024-01-01",
        ),
        SimpleNamespace(
            id="e_intc",
            from_entity="org:intel",
            type="DEVELOPS",
            to_entity="topic:ai-chips",
            properties={},
            event_time="2024-12-31",
            is_current=True,
            invalidated_at=None,
        ),
    ]
    fake_res = SimpleNamespace(
        evidence=[
            SimpleNamespace(kind="passage", id="sv:1:chunk:0", text=f"[{c_intc.source_id}] intel"),
            SimpleNamespace(kind="passage", id="sv:2:chunk:0", text=f"[{c_nvda.source_id}] nvda"),
        ],
        subgraph=SimpleNamespace(entities=entities, relations=relations),
        conflicts=[
            SimpleNamespace(endpoint="thing:company", side="topic:ai-chips", type="CONFLICT", relations=["bp"]),
            SimpleNamespace(endpoint="org:caterpillar", side="org:goldman", type="CONFLICT", relations=["other"]),
        ],
        seeds=[
            SimpleNamespace(id="thing:company"),
            SimpleNamespace(id="org:caterpillar"),
            SimpleNamespace(id="org:intel"),
        ],
        context="",
    )

    async def _fake_retrieve(*args, **kwargs):
        return fake_res

    async def _fake_find_path(*args, **kwargs):
        return SimpleNamespace(found=False, steps=[])

    engine._sv_to_sid = {"sv:1": c_intc.source_id, "sv:2": c_nvda.source_id}
    engine._graph = SimpleNamespace(retrieve=_fake_retrieve, find_path=_fake_find_path)

    res = asyncio.run(
        engine.retrieve_evidence(
            "Compare INTC and NVDA foundry and AI accelerators",
            budget_tokens=300,
            include_passage_fallback=False,
        )
    )
    node_ids = {n["id"] for n in res.nodes}
    edge_ids = {e["id"] for e in res.edges}
    assert edge_ids == {"e_intc"}
    assert "thing:company" not in node_ids
    assert "org:caterpillar" not in node_ids
    assert "org:goldman" not in node_ids
    assert res.conflicts == []
    assert all(step["from_id"] == "org:intel" for step in res.path_steps)
    enc = tiktoken.get_encoding("o200k_base")
    assert len(enc.encode(res.context)) <= 300


def test_temporal_diff_filters_boilerplate_and_unrelated_companies(monkeypatch):
    import kaya.api as api_mod
    from kaya.graph_rag import GraphQueryResult

    captured_queries: list[str] = []

    class _FakeHydra:
        def ready(self) -> bool:
            return False

        def query(self, cypher, read_only=True, parameters=None):
            captured_queries.append(cypher)
            return {
                "columns": ["from_entity", "from_name", "relation", "to_entity", "to_name", "event_time", "invalidated_at"],
                "rows": [
                    ["thing:company", "Company", "HAS_RISK", "risk:macro", "Macro Risk", "2022-12-31", "2024-12-31"],
                    ["org:duke", "Duke Energy", "OWNS", "asset:grid", "Grid Asset", "2022-12-31", "2024-12-31"],
                    ["org:intel", "Intel Corporation", "HAS_SBC", "metric:sbc-2022", "SBC $3.1B", "2022-12-31", "2024-12-31"],
                ],
            }

    class _FakeEngine:
        def _detect_query_tickers(self, question: str) -> list[str]:
            return ["INTC"]

        async def retrieve_evidence(self, question: str, **kwargs):
            return GraphQueryResult(
                answerability="answerable",
                missing_terms=(),
                context="[1] (INTC_10k_2022.pdf, page_1, chunk_1, FY2022):\nSample",
                retrieved_source_ids=(),
                sources=[],
                nodes=[],
                edges=[],
                path_steps=[],
                conflicts=[],
                retrieval_ms=1.0,
                as_of_years=(2022,),
            )

    async def _noop_ready():
        return None

    async def _fake_engine():
        return _FakeEngine()

    monkeypatch.setattr(api_mod, "HydraHTTPClient", lambda: _FakeHydra())
    monkeypatch.setattr(api_mod, "_ensure_hydradb_ready", _noop_ready)
    monkeypatch.setattr(api_mod, "_get_graph_engine", _fake_engine)

    with TestClient(app) as client:
        resp = client.post(
            "/api/temporal-diff",
            json={
                "question": "How did Intel stock-based compensation change?",
                "ticker": "INTC",
                "earlier_as_of": "2022-12-31T23:59:59Z",
                "include_synthesis": False,
            },
        )
    assert resp.status_code == 200
    data = resp.json()
    assert any("LIMIT 400" in q and "a.name AS from_name" in q for q in captured_queries)
    retired = data["delta"]["hydradb_invalidated_relations"]
    assert len(retired) == 1
    assert retired[0]["from_name"] == "Intel Corporation"
    assert retired[0]["to_name"] == "SBC $3.1B"
    assert data["delta"]["total_invalidated_in_graph"] == 2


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
