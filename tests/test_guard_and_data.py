"""Unit tests for Kaya read-only Cypher guard and dataset parser."""

from __future__ import annotations

import pytest

from kaya.data import make_source_id, parse_filing_meta
from kaya.guard import UnsafeCypher, assert_read_only, check, is_read_only


def test_guard_allows_reads_with_mutation_words_in_literals() -> None:
    assert is_read_only("MATCH (n:Entity {name: 'CREATE DELETE SET'}) RETURN n.name LIMIT 10")


def test_guard_blocks_mutations_after_comments_or_semicolon() -> None:
    assert not is_read_only("MATCH (n:Entity {id: '1'}) // harmless\nDELETE n")
    assert not is_read_only("MATCH (n:Entity {id: '1'}) RETURN n.id; CREATE (x:Evil)")
    with pytest.raises(UnsafeCypher):
        assert_read_only("MERGE (x:Node {id: 'a'})")
    rej = check("DROP INDEX foo")
    assert rej is not None and rej.code == "MUTATION"


def test_parse_filing_meta_extracts_ticker_and_year() -> None:
    assert parse_filing_meta("XOM_10k_2022.pdf") == ("XOM", 2022)
    assert parse_filing_meta("GS_10k_2024.pdf") == ("GS", 2024)
    assert make_source_id("GS_10k_2024.pdf", "page_21", "chunk_1") == "GS_10k_2024.pdf#page_21#chunk_1"
