"""Dataset loader for FinReflectKG-MultiHopQA (aligned with domyn/FinMultiHopQA test split)."""

from __future__ import annotations

import json
import re
import sys
import urllib.request
from dataclasses import dataclass
from pathlib import Path

from .config import RAW_DATASET_PATH

DATASET_URL = "https://raw.githubusercontent.com/finreflectkg/finreflectkg-multihopqa/main/final_master_dataset.json"
_FILING_RE = re.compile(r"^([A-Za-z0-9_.-]+?)_10k_(\d{4})\.pdf$", re.IGNORECASE)

# Pre-committed 15-company / 5-sector S&P 100 cohort (316 chunks, 208 complete multi-hop test questions).
# Committed chronologically by sector coverage, independent of model performance or test labels:
#   Financials: JPM, GS, BLK, MET, COF
#   Semiconductors: INTC, NVDA, TXN
#   Energy & Utilities: DUK, NEE, XOM
#   Industrials & Defense: CAT, GE, RTX
#   Media & Telecom: CMCSA
COHORT_TICKERS: frozenset[str] = frozenset(
    {"JPM", "GS", "BLK", "MET", "COF", "INTC", "NVDA", "TXN", "DUK", "NEE", "XOM", "CAT", "GE", "RTX", "CMCSA"}
)


def filter_cohort(
    chunks: list[FilingChunk],
    questions: list[BenchmarkQuestion],
    tickers: frozenset[str] = COHORT_TICKERS,
) -> tuple[list[FilingChunk], list[BenchmarkQuestion]]:
    """Restrict corpus and test questions strictly to the pre-committed multi-sector company list."""
    cohort_chunks = [c for c in chunks if c.ticker in tickers]
    chunk_tickers = {c.source_id: c.ticker for c in chunks}
    cohort_questions = [
        q
        for q in questions
        if q.gold_source_ids and all(chunk_tickers.get(sid) in tickers for sid in q.gold_source_ids)
    ]
    return cohort_chunks, cohort_questions


@dataclass(frozen=True)
class FilingChunk:
    idx: int
    source_id: str
    source_file: str
    ticker: str
    fiscal_year: int
    event_time: str
    page_id: str
    chunk_id: str
    text: str


@dataclass(frozen=True)
class BenchmarkQuestion:
    question_id: int
    question: str
    answer: str
    hop_count: int
    document_relationship: str
    pattern: str
    entities: dict[str, str]
    entity_types: dict[str, str]
    gold_source_ids: tuple[str, ...]
    gold_filings: tuple[str, ...]
    tickers_in_hops: tuple[str, ...]
    years_in_hops: tuple[int, ...]


def parse_filing_meta(source_file: str) -> tuple[str, int]:
    m = _FILING_RE.match(source_file.strip())
    if m:
        return m.group(1).upper(), int(m.group(2))
    parts = source_file.replace(".pdf", "").split("_")
    ticker = parts[0].upper() if parts else "UNKNOWN"
    year = 2024
    for p in parts:
        if p.isdigit() and 2015 <= int(p) <= 2030:
            year = int(p)
    return ticker, year


def make_source_id(source_file: str, page_id: str, chunk_id: str) -> str:
    return f"{source_file}#{page_id}#{chunk_id}"


def ensure_dataset(path: Path = RAW_DATASET_PATH) -> Path:
    if path.exists() and path.stat().st_size > 1_000_000:
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(DATASET_URL, headers={"User-Agent": "Kaya-Hackathon/0.1"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        path.write_bytes(resp.read())
    return path


def load_benchmark(path: Path = RAW_DATASET_PATH) -> tuple[list[FilingChunk], list[BenchmarkQuestion], dict]:
    ensure_dataset(path)
    raw = json.loads(path.read_text(encoding="utf-8"))
    rows = raw["questions"]
    meta = raw.get("metadata", {})

    chunks_by_sid: dict[str, FilingChunk] = {}
    questions: list[BenchmarkQuestion] = []

    for row in rows:
        pd = row.get("path_data", {})
        sids: list[str] = []
        filings: list[str] = []
        tickers: list[str] = []
        years: list[int] = []

        for k in sorted(pd.keys()):
            v = pd[k]
            if not isinstance(v, dict) or "chunk_text" not in v:
                continue
            sf = str(v["source_file"])
            pid = str(v["page_id"])
            cid = str(v["chunk_id"])
            sid = make_source_id(sf, pid, cid)
            ticker, year = parse_filing_meta(sf)
            if sid not in chunks_by_sid:
                chunks_by_sid[sid] = FilingChunk(
                    idx=len(chunks_by_sid),
                    source_id=sid,
                    source_file=sf,
                    ticker=ticker,
                    fiscal_year=year,
                    event_time=f"{year}-12-31T00:00:00Z",
                    page_id=pid,
                    chunk_id=cid,
                    text=str(v["chunk_text"]),
                )
            if sid not in sids:
                sids.append(sid)
            if sf not in filings:
                filings.append(sf)
            if ticker not in tickers:
                tickers.append(ticker)
            if year not in years:
                years.append(year)

        questions.append(
            BenchmarkQuestion(
                question_id=int(row["question_id"]),
                question=str(row["question"]),
                answer=str(row["answer"]),
                hop_count=int(row["hop_count"]),
                document_relationship=str(row["document_relationship"]),
                pattern=str(row.get("pattern", "")),
                entities={str(ek): str(ev) for ek, ev in row.get("entities", {}).items()},
                entity_types={str(ek): str(ev) for ek, ev in row.get("entity_types", {}).items()},
                gold_source_ids=tuple(sids),
                gold_filings=tuple(filings),
                tickers_in_hops=tuple(tickers),
                years_in_hops=tuple(sorted(years)),
            )
        )

    # Sort chunks chronologically (2022 -> 2023 -> 2024) and re-index deterministically
    ordered = sorted(chunks_by_sid.values(), key=lambda c: (c.fiscal_year, c.ticker, c.page_id, c.chunk_id))
    chunks = [
        FilingChunk(
            idx=i,
            source_id=c.source_id,
            source_file=c.source_file,
            ticker=c.ticker,
            fiscal_year=c.fiscal_year,
            event_time=c.event_time,
            page_id=c.page_id,
            chunk_id=c.chunk_id,
            text=c.text,
        )
        for i, c in enumerate(ordered)
    ]
    return chunks, questions, meta


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "download":
        p = ensure_dataset()
        chunks, questions, _ = load_benchmark(p)
        print(f"Dataset ready at {p}: {len(questions)} questions, {len(chunks)} unique 10-K chunks")
