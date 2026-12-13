"""Hour-1 Baseline Check: Plain Vector RAG vs Metadata-Filtered Hybrid RAG on FinReflectKG-MultiHopQA.

Runs retrieval across ALL 555 questions deterministically first (zero LLM cost), and optionally
evaluates end-to-end LLM answer accuracy on a stratified slice or full benchmark.
"""

from __future__ import annotations

import argparse
import json
import statistics
from collections import defaultdict
from datetime import UTC, datetime

from kaya.config import EVAL_RESULTS_DIR
from kaya.data import BenchmarkQuestion, load_benchmark
from kaya.llm import KayaLLM
from kaya.vector_rag import VectorIndex


def score_retrieval(questions: list[BenchmarkQuestion], retrieved_sids: list[list[str]]) -> dict:
    hop_complete = 0
    hop_recalls: list[float] = []
    by_rel: dict[str, list[int]] = defaultdict(list)
    by_hops: dict[int, list[int]] = defaultdict(list)

    for q, got in zip(questions, retrieved_sids, strict=True):
        gold = set(q.gold_source_ids)
        got_set = set(got)
        hit = len(gold & got_set)
        all_hit = int(gold.issubset(got_set))
        hop_complete += all_hit
        hop_recalls.append(hit / max(len(gold), 1))
        by_rel[q.document_relationship].append(all_hit)
        by_hops[q.hop_count].append(all_hit)

    n = len(questions) or 1
    return {
        "n": len(questions),
        "hop_complete_recall": round(hop_complete / n, 4),
        "mean_hop_recall": round(sum(hop_recalls) / n, 4),
        "by_relationship": {k: round(sum(v) / len(v), 4) for k, v in sorted(by_rel.items())},
        "by_hop_count": {str(k): round(sum(v) / len(v), 4) for k, v in sorted(by_hops.items())},
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--top-k", type=int, default=6)
    parser.add_argument("--llm-sample", type=int, default=0, help="Evaluate N stratified questions with Gemini LLM")
    args = parser.parse_args()

    chunks, questions, _ = load_benchmark()
    print(f"Loaded {len(questions)} questions across {len(chunks)} unique 10-K chunks.")

    t0_idx = datetime.now(UTC)
    index = VectorIndex(chunks)
    print(f"Vector index ready in {(datetime.now(UTC) - t0_idx).total_seconds():.1f}s")

    vec_sids, hyb_sids = [], []
    vec_lats, hyb_lats = [], []
    for q in questions:
        vhits, vlat = index.search_vector(q.question, top_k=args.top_k)
        hhits, hlat = index.search_filtered_hybrid(q.question, top_k=args.top_k)
        vec_sids.append([h.chunk.source_id for h in vhits])
        hyb_sids.append([h.chunk.source_id for h in hhits])
        vec_lats.append(vlat)
        hyb_lats.append(hlat)

    vec_ret = score_retrieval(questions, vec_sids)
    hyb_ret = score_retrieval(questions, hyb_sids)
    vec_ret["p50_retrieval_ms"] = round(statistics.median(vec_lats), 2)
    hyb_ret["p50_retrieval_ms"] = round(statistics.median(hyb_lats), 2)

    out = {
        "generated_at": datetime.now(UTC).isoformat(),
        "top_k": args.top_k,
        "vector_rag": vec_ret,
        "filtered_hybrid_rag": hyb_ret,
    }

    if args.llm_sample > 0:
        llm = KayaLLM()
        step = max(1, len(questions) // args.llm_sample)
        sample_idx = list(range(0, len(questions), step))[: args.llm_sample]
        for mode_name, sids_all in [("vector_rag", vec_sids), ("filtered_hybrid_rag", hyb_sids)]:
            correct = partial = 0
            total_cost = 0.0
            total_lat = 0.0
            for idx in sample_idx:
                q = questions[idx]
                hits = [
                    next(c for c in chunks if c.source_id == sid)
                    for sid in sids_all[idx]
                ]
                from kaya.vector_rag import RetrievedChunk

                ctx = index.format_context([RetrievedChunk(c, 1.0) for c in hits])
                reply = llm.answer(q.question, ctx)
                label, _, _, _, jcost = llm.judge_verdict(q.question, q.answer, reply.text)
                if label == "correct":
                    correct += 1
                elif label == "partial":
                    partial += 1
                total_cost += reply.cost_usd + jcost
                total_lat += reply.latency_ms
            n_s = len(sample_idx)
            out[mode_name]["llm_sample_n"] = n_s
            out[mode_name]["answer_accuracy"] = round(correct / n_s, 4)
            out[mode_name]["answer_partial_or_better"] = round((correct + partial) / n_s, 4)
            out[mode_name]["mean_cost_usd"] = round(total_cost / n_s, 6)
            out[mode_name]["mean_llm_latency_ms"] = round(total_lat / n_s, 1)

    EVAL_RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    out_path = EVAL_RESULTS_DIR / "baselines.json"
    out_path.write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(json.dumps(out, indent=2))
    print(f"Saved -> {out_path}")


if __name__ == "__main__":
    main()
