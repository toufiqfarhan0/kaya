"""Generate docs/results.md from eval/results/benchmark.json (adapted from hydrahack/eval/report.py)."""

from __future__ import annotations

import json

from kaya.config import EVAL_RESULTS_DIR, ROOT_DIR


def render_report(data: dict) -> str:
    ret = data.get("retrieval", {})
    e2e = data.get("end_to_end", {})
    scope = data.get("scope", "cohort")
    tickers = data.get("cohort_tickers", [])
    scope_desc = f"`{scope}` ({len(tickers)} S&P 100 companies across 5 GICS sectors: {', '.join(tickers)})" if tickers else f"`{scope}`"
    lines = [
        "# Kaya Benchmark Results",
        "",
        f"Generated `{data.get('generated_at', '')}` on **{data.get('benchmark', '')}**.",
        f"- Evaluation scope: {scope_desc}",
        f"- LLM: `{data.get('llm_model', '')}` | Embeddings: `{data.get('embed_model', '')}` | Top-K: `{data.get('top_k', 6)}`",
        f"- Corpus chunks ingested into HydraDB: **{data.get('corpus_chunks_ingested', 0)} / {data.get('corpus_chunks_total', 0)}**",
        "",
        "## Retrieval: Hop-Complete Recall@6 (Deterministic)",
        "",
        "| System | N | Hop-Complete Recall@6 | Mean Hop Recall | 2-Hop | 3-Hop | Cross-Company | Cross-Year (Same Co) | p50 Latency |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for key, label in [
        ("vector_rag", "Plain Vector RAG (`bge-small`)"),
        ("filtered_hybrid_rag", "Metadata-Filtered Hybrid RAG"),
        ("kaya_graph", "**Kaya (SelfGraph + HydraDB)**"),
    ]:
        r = ret.get(key)
        if not r:
            continue
        rel = r.get("by_relationship", {})
        hc = r.get("by_hop_count", {})
        lines.append(
            f"| {label} | {r['n']} | {r['hop_complete_recall']*100:.1f}% | {r['mean_hop_recall']*100:.1f}% | "
            f"{hc.get('2', 0)*100:.1f}% | {hc.get('3', 0)*100:.1f}% | "
            f"{rel.get('inter_document_cross_company', 0)*100:.1f}% | "
            f"{rel.get('inter_document_same_company', 0)*100:.1f}% | "
            f"{r.get('p50_retrieval_ms', 0):.1f} ms |"
        )

    if e2e:
        lines.extend(
            [
                "",
                "## End-to-End Answer Accuracy, Cost & Latency (Same LLM)",
                "",
                "| System | N | Accuracy | 95% CI | Mean Score (w/ Partial) | Cost / Question | p50 Latency | p95 Latency |",
                "|---|---:|---:|---|---:|---:|---:|---:|",
            ]
        )
        for key, label in [
            ("vector_rag", "Plain Vector RAG"),
            ("filtered_hybrid_rag", "Metadata-Filtered Hybrid RAG"),
            ("kaya_graph", "**Kaya (SelfGraph + HydraDB)**"),
        ]:
            s = e2e.get(key)
            if not s:
                continue
            ci = s.get("accuracy_ci", [0.0, 0.0])
            lines.append(
                f"| {label} | {s['n']} | {s['accuracy']*100:.1f}% | "
                f"[{ci[0]*100:.1f}%, {ci[1]*100:.1f}%] | {s['mean_score']*100:.1f}% | "
                f"\\${s['mean_cost_usd']:.5f} | {s['p50_total_ms']:.0f} ms | {s['p95_total_ms']:.0f} ms |"
            )

    return "\n".join(lines) + "\n"


def main() -> None:
    bench_path = EVAL_RESULTS_DIR / "benchmark.json"
    if not bench_path.exists():
        raise FileNotFoundError(f"Missing {bench_path}; run `python -m eval.run_eval` first.")
    data = json.loads(bench_path.read_text(encoding="utf-8"))
    docs_dir = ROOT_DIR / "docs"
    docs_dir.mkdir(parents=True, exist_ok=True)
    out_path = docs_dir / "results.md"
    out_path.write_text(render_report(data), encoding="utf-8")
    print(f"Updated {out_path}")


if __name__ == "__main__":
    main()
