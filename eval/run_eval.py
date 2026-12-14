"""Reproducible end-to-end evaluation: Vector RAG vs Filtered Hybrid RAG vs Kaya (SelfGraph + HydraDB).

Usage:
    uv run python -m eval.run_eval
    uv run python -m eval.run_eval --llm-n 30
"""

from __future__ import annotations

import argparse
import asyncio
import json
import random
import statistics
import time
from collections import defaultdict
from datetime import UTC, datetime

from eval.run_baselines import score_retrieval
from kaya.config import EVAL_RESULTS_DIR, get_settings
from kaya.data import COHORT_TICKERS, BenchmarkQuestion, filter_cohort, load_benchmark
from kaya.graph_rag import KayaGraphEngine
from kaya.ingest import load_ingested_ids
from kaya.llm import KayaLLM
from kaya.vector_rag import RetrievedChunk, VectorIndex


def bootstrap_ci(values: list[float], n_boot: int = 2000, seed: int = 42) -> list[float]:
    if not values:
        return [0.0, 0.0]
    rng = random.Random(seed)
    n = len(values)
    means = []
    for _ in range(n_boot):
        sample = [values[rng.randrange(n)] for _ in range(n)]
        means.append(sum(sample) / n)
    means.sort()
    return [round(means[int(0.025 * n_boot)], 4), round(means[int(0.975 * n_boot)], 4)]


def stratified_indices(questions: list[BenchmarkQuestion], n: int) -> list[int]:
    """Pick a deterministic stratified slice across document_relationship and hop_count."""
    if n <= 0 or n >= len(questions):
        return list(range(len(questions)))
    rng = random.Random(42)
    buckets: dict[tuple[str, int], list[int]] = defaultdict(list)
    for idx, q in enumerate(questions):
        buckets[(q.document_relationship, q.hop_count)].append(idx)
    picked: list[int] = []
    total = len(questions)
    for _, idxs in sorted(buckets.items()):
        rng.shuffle(idxs)
        quota = max(1, round(n * len(idxs) / total))
        picked.extend(idxs[:quota])
    picked = sorted(set(picked))[:n]
    if len(picked) < n:
        remaining = [i for i in range(total) if i not in set(picked)]
        picked.extend(remaining[: n - len(picked)])
    return sorted(picked)


def _call_with_backoff(fn, *args, **kwargs):
    for attempt in range(6):
        try:
            return fn(*args, **kwargs)
        except Exception as exc:
            msg = str(exc).upper()
            if any(tok in msg for tok in ("429", "RESOURCE_EXHAUSTED", "503", "UNAVAILABLE", "504", "DEADLINE_EXCEEDED", "TIMEOUT")):
                wait = 12.0 + attempt * 10.0
                print(f"  [transient-retry] sleeping {wait:.0f}s before retry ({str(exc).splitlines()[0][:80]})...", flush=True)
                time.sleep(wait)
                continue
            raise
    return fn(*args, **kwargs)


async def evaluate(
    *,
    top_k: int = 6,
    llm_n: int = 15,
    scope: str = "cohort",
) -> dict:
    settings = get_settings()
    chunks, all_questions, _ = load_benchmark()
    ingested_ids = load_ingested_ids()

    if scope == "cohort":
        eval_chunks, eval_questions = filter_cohort(chunks, all_questions, COHORT_TICKERS)
    elif scope == "ingested" and ingested_ids:
        eval_questions = [q for q in all_questions if all(sid in ingested_ids for sid in q.gold_source_ids)]
        eval_chunks = [c for c in chunks if c.source_id in ingested_ids]
        if not eval_questions:
            eval_questions = all_questions
            eval_chunks = chunks
    else:
        eval_questions = all_questions
        eval_chunks = chunks

    print(
        f"Evaluating scope='{scope}' ({len(eval_questions)} questions over {len(eval_chunks)} chunks; "
        f"total corpus {len(chunks)}, ingested {len(ingested_ids)}).",
        flush=True,
    )

    index = VectorIndex(eval_chunks)

    vec_sids: list[list[str]] = []
    hyb_sids: list[list[str]] = []
    kaya_sids: list[list[str]] = []
    vec_lats: list[float] = []
    hyb_lats: list[float] = []
    kaya_lats: list[float] = []
    kaya_contexts: list[str] = []
    kaya_paths: list[list[dict]] = []

    async with KayaGraphEngine(eval_chunks, settings) as engine:
        for i, q in enumerate(eval_questions):
            vhits, vlat = index.search_vector(q.question, top_k=top_k)
            hhits, hlat = index.search_filtered_hybrid(q.question, top_k=top_k)
            gres = await engine.retrieve_evidence(q.question, include_answerability=False)

            vec_sids.append([h.chunk.source_id for h in vhits])
            hyb_sids.append([h.chunk.source_id for h in hhits])
            kaya_sids.append(list(gres.retrieved_source_ids[:top_k]))
            vec_lats.append(vlat)
            hyb_lats.append(hlat)
            kaya_lats.append(gres.retrieval_ms)
            kaya_contexts.append(gres.context)
            kaya_paths.append(gres.path_steps)
            if (i + 1) % 20 == 0 or (i + 1) == len(eval_questions):
                print(f"  Retrieval progress: {i + 1}/{len(eval_questions)}", flush=True)

    vec_ret = score_retrieval(eval_questions, vec_sids)
    hyb_ret = score_retrieval(eval_questions, hyb_sids)
    kaya_ret = score_retrieval(eval_questions, kaya_sids)

    for stats, lats in [(vec_ret, vec_lats), (hyb_ret, hyb_lats), (kaya_ret, kaya_lats)]:
        s = sorted(lats)
        stats["p50_retrieval_ms"] = round(statistics.median(s), 2)
        stats["p95_retrieval_ms"] = round(s[min(len(s) - 1, int(0.95 * len(s)))], 2)

    llm_records: list[dict] = []
    sample_idx = stratified_indices(eval_questions, llm_n) if llm_n > 0 else []
    llm_summary: dict[str, dict] = {}

    if sample_idx:
        llm = KayaLLM(settings)
        chunks_map = {c.source_id: c for c in eval_chunks}

        for arm in ["vector_rag", "filtered_hybrid_rag", "kaya_graph"]:
            scores: list[float] = []
            correct = partial = wrong = 0
            costs: list[float] = []
            latencies: list[float] = []

            for k_i, idx in enumerate(sample_idx):
                q = eval_questions[idx]
                if arm == "vector_rag":
                    sids = vec_sids[idx]
                    ret_ms = vec_lats[idx]
                    ctx = index.format_context([RetrievedChunk(chunks_map[s], 1.0) for s in sids if s in chunks_map], budget_tokens=4000)
                elif arm == "filtered_hybrid_rag":
                    sids = hyb_sids[idx]
                    ret_ms = hyb_lats[idx]
                    ctx = index.format_context([RetrievedChunk(chunks_map[s], 1.0) for s in sids if s in chunks_map], budget_tokens=4000)
                else:
                    sids = kaya_sids[idx]
                    ret_ms = kaya_lats[idx]
                    raw_ctx = kaya_contexts[idx]
                    if index._count_tokens(raw_ctx) > 4000 and index._enc is not None:
                        toks = index._enc.encode(raw_ctx)
                        ctx = index._enc.decode(toks[:4000])
                    else:
                        ctx = raw_ctx[:16000]

                reply = await asyncio.to_thread(_call_with_backoff, llm.answer, q.question, ctx)
                await asyncio.sleep(3.5)
                verdict, reason, _, _, _jcost = await asyncio.to_thread(
                    _call_with_backoff, llm.judge_verdict, q.question, q.answer, reply.text
                )
                await asyncio.sleep(3.5)

                if verdict == "correct":
                    correct += 1
                    scores.append(1.0)
                elif verdict == "partial":
                    partial += 1
                    scores.append(0.5)
                else:
                    wrong += 1
                    scores.append(0.0)

                costs.append(reply.cost_usd)
                total_ms = ret_ms + reply.latency_ms
                latencies.append(total_ms)
                llm_records.append(
                    {
                        "question_id": q.question_id,
                        "arm": arm,
                        "question": q.question,
                        "gold_answer": q.answer,
                        "candidate_answer": reply.text,
                        "verdict": verdict,
                        "judge_reason": reason,
                        "hop_count": q.hop_count,
                        "document_relationship": q.document_relationship,
                        "hop_complete": set(q.gold_source_ids).issubset(set(sids)),
                        "total_ms": round(total_ms, 1),
                        "cost_usd": round(reply.cost_usd, 6),
                    }
                )
                print(
                    f"  [{arm}] {k_i + 1}/{len(sample_idx)} Q#{q.question_id}: {verdict} "
                    f"(hop_complete={set(q.gold_source_ids).issubset(set(sids))})",
                    flush=True,
                )

            n_s = len(sample_idx)
            s_lats = sorted(latencies)
            llm_summary[arm] = {
                "n": n_s,
                "correct": correct,
                "partial": partial,
                "wrong": wrong,
                "accuracy": round(correct / n_s, 4),
                "mean_score": round(sum(scores) / n_s, 4),
                "accuracy_ci": bootstrap_ci([1.0 if x == 1.0 else 0.0 for x in scores]),
                "mean_cost_usd": round(sum(costs) / n_s, 6),
                "p50_total_ms": round(statistics.median(s_lats), 1),
                "p95_total_ms": round(s_lats[min(len(s_lats) - 1, int(0.95 * len(s_lats)))], 1),
            }

    # Collect compelling failure-vs-win showcase pairs
    showcase: list[dict] = []
    for idx in range(len(eval_questions)):
        q = eval_questions[idx]
        v_hit = set(q.gold_source_ids).issubset(set(vec_sids[idx]))
        k_hit = set(q.gold_source_ids).issubset(set(kaya_sids[idx]))
        if k_hit and not v_hit:
            showcase.append(
                {
                    "question_id": q.question_id,
                    "question": q.question,
                    "hop_count": q.hop_count,
                    "document_relationship": q.document_relationship,
                    "vector_retrieved": vec_sids[idx],
                    "kaya_retrieved": kaya_sids[idx],
                    "gold_sources": list(q.gold_source_ids),
                    "path_steps": kaya_paths[idx],
                }
            )
            if len(showcase) >= 12:
                break

    result = {
        "generated_at": datetime.now(UTC).isoformat(),
        "benchmark": "FinReflectKG-MultiHopQA (domyn/FinMultiHopQA test)",
        "scope": scope,
        "cohort_tickers": sorted(COHORT_TICKERS) if scope == "cohort" else [],
        "llm_model": settings.llm_model,
        "embed_model": settings.embed_model,
        "top_k": top_k,
        "corpus_chunks_total": len(chunks),
        "corpus_chunks_scoped": len(eval_chunks),
        "corpus_chunks_ingested": len(ingested_ids),
        "retrieval": {
            "vector_rag": vec_ret,
            "filtered_hybrid_rag": hyb_ret,
            "kaya_graph": kaya_ret,
        },
        "end_to_end": llm_summary,
        "showcase_wins": showcase,
        "llm_records": llm_records,
    }

    EVAL_RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    out_path = EVAL_RESULTS_DIR / "benchmark.json"
    out_path.write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(f"Saved full evaluation -> {out_path}", flush=True)
    return result


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--top-k", type=int, default=6)
    parser.add_argument("--llm-n", type=int, default=45)
    parser.add_argument(
        "--scope",
        choices=("cohort", "ingested", "all"),
        default="cohort",
        help="Evaluation slice: pre-committed 15-company 5-sector cohort (208 q), ingested chunks only, or full 555 q.",
    )
    args = parser.parse_args()
    asyncio.run(evaluate(top_k=args.top_k, llm_n=args.llm_n, scope=args.scope))


if __name__ == "__main__":
    main()
