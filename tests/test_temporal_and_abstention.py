"""Proof tests: planted temporal superseding case and unanswerable control against HydraDB 0.5.0."""

from __future__ import annotations

import asyncio
from dataclasses import replace

import pytest

from kaya.config import get_settings
from kaya.db import HydraHTTPClient


@pytest.mark.integration
def test_planted_temporal_superseding_and_abstention() -> None:
    """Planted case: 2022 bridge loan superseded by 2024 revolving credit; as_of recovers 2022.
    Control: unrelated query returns not_answerable/uncertain without hallucination.
    """
    if not HydraHTTPClient().ready():
        pytest.skip("HydraDB 0.5.0 not running")

    async def _run() -> None:
        settings = replace(get_settings(), namespace="test_planted_temporal")
        # Use max_count=1 schema to force deterministic superseding on FINANCING_ROLE
        from selfgraph import Schema

        schema = Schema(
            entities=[
                {"name": "ORG"},
                {"name": "FIN_INST"},
            ],
            relations=[
                {"type": "PROVIDES_FINANCING", "from": {"types": ["ORG"], "max_count": 1}, "to": {"types": ["FIN_INST"]}},
            ],
        )
        from selfgraph import HydraDBStore, SelfGraph

        store = HydraDBStore(settings.hydradb_bolt_uri, auth=("neo4j", settings.hydradb_token))
        async with SelfGraph(store=store, namespace=settings.namespace, schema=schema, contradiction="supersede") as sg:
            await sg.insert.facts(
                {
                    "entities": [
                        {"id": "org:jpmorgan", "type": "ORG", "name": "JPMorgan Chase"},
                        {"id": "fin_inst:bridge-loan-2022", "type": "FIN_INST", "name": "Bridge Loan 2022"},
                    ],
                    "relations": [
                        {
                            "from_entity": "org:jpmorgan",
                            "type": "PROVIDES_FINANCING",
                            "to_entity": "fin_inst:bridge-loan-2022",
                            "event_time": "2022-06-01T00:00:00Z",
                        }
                    ],
                },
                source_id="AMT_10k_2022.pdf#page_10#chunk_1",
            )
            await sg.insert.facts(
                {
                    "entities": [
                        {"id": "org:jpmorgan", "type": "ORG", "name": "JPMorgan Chase"},
                        {"id": "fin_inst:revolver-2024", "type": "FIN_INST", "name": "Multicurrency Revolver 2024"},
                    ],
                    "relations": [
                        {
                            "from_entity": "org:jpmorgan",
                            "type": "PROVIDES_FINANCING",
                            "to_entity": "fin_inst:revolver-2024",
                            "event_time": "2024-06-01T00:00:00Z",
                        }
                    ],
                },
                source_id="AMT_10k_2024.pdf#page_12#chunk_1",
            )

            # Current state must have Revolver 2024 and retire Bridge Loan 2022 relation
            now_res = await sg.retrieve("JPMorgan Chase financing")
            assert "Multicurrency Revolver 2024" in now_res.context
            active_rels = [r for r in now_res.subgraph.relations if r.is_current]
            assert all(r.to_entity == "fin_inst:revolver-2024" for r in active_rels)

            # Historical as_of 2023 must recover Bridge Loan 2022
            past_res = await sg.retrieve("JPMorgan Chase financing", as_of="2023-06-01T00:00:00Z")
            assert "Bridge Loan 2022" in past_res.context

            # Unanswerable control
            abs_rep = await sg.check_answerable("What was Quantum Banana Corp revenue in 2031?")
            assert abs_rep.verdict in ("not_answerable", "partial", "uncertain")

    asyncio.run(_run())
