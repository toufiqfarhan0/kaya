import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { fetchBenchmarks } from "../api";

interface SliceRow {
  label: string;
  vector: number;
  hybrid: number;
  kaya: number | null;
}

export function BenchmarksPage() {
  const reduced = useReducedMotion();
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchBenchmarks()
      .then((d) => setData(d))
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load benchmarks"));
  }, []);

  const bench = data?.benchmark as Record<string, unknown> | undefined;
  const baselines = data?.baselines as Record<string, unknown> | undefined;
  const load = data?.load as Record<string, unknown> | undefined;
  const loadRows = (load?.results ?? []) as Array<Record<string, unknown>>;
  const retrieval = (bench?.retrieval ?? baselines) as Record<string, Record<string, unknown>> | undefined;
  const e2e = (bench?.end_to_end ?? {}) as Record<string, Record<string, unknown>>;
  const wins = (bench?.showcase_wins ?? []) as Array<Record<string, unknown>>;

  const vec = retrieval?.vector_rag;
  const hyb = retrieval?.filtered_hybrid_rag;
  const kaya = retrieval?.kaya_graph;

  const pct = (obj: Record<string, unknown> | undefined, path: string[]): number | null => {
    let cur: unknown = obj;
    for (const k of path) {
      if (!cur || typeof cur !== "object") return null;
      cur = (cur as Record<string, unknown>)[k];
    }
    return typeof cur === "number" ? cur * 100 : null;
  };

  const slices: SliceRow[] = [
    {
      label: "Overall Hop-Complete Recall@6",
      vector: pct(vec, ["hop_complete_recall"]) ?? 0,
      hybrid: pct(hyb, ["hop_complete_recall"]) ?? 0,
      kaya: pct(kaya, ["hop_complete_recall"]),
    },
    {
      label: "3-Hop Multi-Filing Chains",
      vector: pct(vec, ["by_hop_count", "3"]) ?? 0,
      hybrid: pct(hyb, ["by_hop_count", "3"]) ?? 0,
      kaya: pct(kaya, ["by_hop_count", "3"]),
    },
    {
      label: "2-Hop Chains",
      vector: pct(vec, ["by_hop_count", "2"]) ?? 0,
      hybrid: pct(hyb, ["by_hop_count", "2"]) ?? 0,
      kaya: pct(kaya, ["by_hop_count", "2"]),
    },
    {
      label: "Cross-Company Links",
      vector: pct(vec, ["by_relationship", "inter_document_cross_company"]) ?? 0,
      hybrid: pct(hyb, ["by_relationship", "inter_document_cross_company"]) ?? 0,
      kaya: pct(kaya, ["by_relationship", "inter_document_cross_company"]),
    },
    {
      label: "Cross-Year (Same Company)",
      vector: pct(vec, ["by_relationship", "inter_document_same_company"]) ?? 0,
      hybrid: pct(hyb, ["by_relationship", "inter_document_same_company"]) ?? 0,
      kaya: pct(kaya, ["by_relationship", "inter_document_same_company"]),
    },
  ];

  return (
    <div className="container page-section">
      <div style={{ marginBottom: "var(--space-xl)" }}>
        <h1>Prove It: Benchmark Results</h1>
        <p className="lead" style={{ marginTop: "var(--space-xs)" }}>
          Every number is produced directly by running <code className="mono">make eval</code> over our pre-committed 14-company / 5-sector cohort (
          {bench?.corpus_chunks_scoped != null ? `${String(bench.corpus_chunks_scoped)} chunks` : "cohort chunks"},{" "}
          {kaya?.n != null ? `${String(kaya.n)} multi-hop questions` : "multi-hop questions"}) and{" "}
          {bench?.llm_model ? <code className="mono">{String(bench.llm_model)}</code> : "the same LLM"}.
        </p>
      </div>

      {error && (
        <div className="v-card" style={{ marginBottom: "var(--space-lg)", borderColor: "var(--color-error)" }}>
          <p style={{ color: "var(--color-error)" }}>{error}</p>
        </div>
      )}

      {!bench && (
        <div className="v-well" style={{ marginBottom: "var(--space-xl)" }}>
          <strong>Showing Baseline Metrics</strong>
          <p style={{ fontSize: "var(--text-sm)", color: "var(--color-ink-2)", marginTop: "var(--space-xs)" }}>
            Full Kaya graph scores appear automatically once <code className="mono">make ingest</code> and <code className="mono">make eval</code> finish writing <code className="mono">eval/results/benchmark.json</code>.
          </p>
        </div>
      )}

      {/* Animated slice comparison bars */}
      <section className="v-card ticks" style={{ marginBottom: "var(--space-xl)" }} aria-label="Hop-complete recall comparison">
        <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "var(--space-sm)", marginBottom: "var(--space-lg)" }}>
          <h2>Hop-Complete Recall@6 by Slice</h2>
          <div style={{ display: "flex", gap: "var(--space-xs)", flexWrap: "wrap" }}>
            <span className="tag">Vector RAG</span>
            <span className="tag">Filtered Hybrid RAG</span>
            {kaya && <span className="tag tag--found">Kaya (SelfGraph + HydraDB)</span>}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-lg)" }}>
          {slices.map((row) => (
            <div key={row.label}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "var(--space-xs)", fontSize: "var(--text-sm)" }}>
                <strong>{row.label}</strong>
                <span className="mono">
                  Vec {row.vector.toFixed(1)}% / Hyb {row.hybrid.toFixed(1)}%
                  {row.kaya !== null ? ` / Kaya ${row.kaya.toFixed(1)}%` : ""}
                </span>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                <div className="bar-track">
                  <motion.div
                    className="bar-fill"
                    style={{ width: `${Math.min(100, row.vector)}%`, backgroundColor: "var(--color-muted)" }}
                    initial={reduced ? false : { opacity: 0.6 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 0.25 }}
                  />
                </div>
                <div className="bar-track">
                  <motion.div
                    className="bar-fill"
                    style={{ width: `${Math.min(100, row.hybrid)}%`, backgroundColor: "var(--color-ink-2)" }}
                    initial={reduced ? false : { opacity: 0.6 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 0.3 }}
                  />
                </div>
                {row.kaya !== null && (
                  <div className="bar-track">
                    <motion.div
                      className="bar-fill"
                      style={{ width: `${Math.min(100, row.kaya)}%`, backgroundColor: "var(--color-accent)" }}
                      initial={reduced ? false : { opacity: 0.6 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.35 }}
                    />
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* End-to-End Accuracy, Cost & Latency Table */}
      <section className="v-card" style={{ marginBottom: "var(--space-xl)" }} aria-label="End-to-end accuracy, cost, and latency">
        <h2 style={{ marginBottom: "var(--space-md)" }}>End-to-End Accuracy, Cost &amp; Latency</h2>
        {Object.keys(e2e).length === 0 ? (
          <p style={{ color: "var(--color-muted)", fontSize: "var(--text-sm)" }}>
            Run <code className="mono">make eval</code> after graph ingestion to populate end-to-end accuracy, cost per question, and p50/p95 latency metrics.
          </p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>System</th>
                  <th>N</th>
                  <th>Accuracy</th>
                  <th>95% CI</th>
                  <th>Mean Score</th>
                  <th>Cost / Question</th>
                  <th>p50 Latency</th>
                  <th>p95 Latency</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ["vector_rag", "Plain Vector RAG"],
                  ["filtered_hybrid_rag", "Metadata-Filtered Hybrid RAG"],
                  ["kaya_graph", "Kaya (SelfGraph + HydraDB)"],
                ].map(([key, label]) => {
                  const row = e2e[key];
                  if (!row) return null;
                  const rawCi = row.accuracy_ci;
                  const ci = Array.isArray(rawCi) && rawCi.length >= 2 ? (rawCi as number[]) : null;
                  return (
                    <tr key={key}>
                      <td><strong>{label}</strong></td>
                      <td className="num mono">{String(row.n)}</td>
                      <td className="num mono">{((Number(row.accuracy) || 0) * 100).toFixed(1)}%</td>
                      <td className="num mono">
                        {ci ? `[${(ci[0] * 100).toFixed(1)}%, ${(ci[1] * 100).toFixed(1)}%]` : "—"}
                      </td>
                      <td className="num mono">{((Number(row.mean_score) || 0) * 100).toFixed(1)}%</td>
                      <td className="num mono">${(Number(row.mean_cost_usd) || 0).toFixed(5)}</td>
                      <td className="num mono">{Math.round(Number(row.p50_total_ms) || 0)} ms</td>
                      <td className="num mono">{Math.round(Number(row.p95_total_ms) || 0)} ms</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Failure vs Win showcase */}
      {wins.length > 0 && (
        <section className="v-card" style={{ marginBottom: "var(--space-xl)" }}>
          <h2 style={{ marginBottom: "var(--space-md)" }}>Where Vector RAG Missed a Hop and Kaya Found It</h2>
          <div className="two-col">
            {wins.slice(0, 4).map((w) => (
              <article key={String(w.question_id)} className="v-well ticks">
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "var(--space-xs)" }}>
                  <span className="tag tag--found">Q#{String(w.question_id)}</span>
                  <span className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)" }}>
                    {String(w.hop_count)}-hop, {String(w.document_relationship)}
                  </span>
                </div>
                <p style={{ fontWeight: 400, marginBottom: "var(--space-sm)" }}>{String(w.question)}</p>
                <p className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-ink-2)" }}>
                  Gold sources: {(w.gold_sources as string[]).join(", ")}
                </p>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* Honest Error Analysis & Load Telemetry */}
      <div className="two-col">
        <section className="v-card" aria-label="Honest slice and failure analysis">
          <h2 style={{ marginBottom: "var(--space-md)" }}>Where the Graph Wins vs Where It Ties</h2>
          {(() => {
            const cyK = slices[4]?.kaya;
            const cyV = slices[4]?.vector ?? 0;
            const cyH = slices[4]?.hybrid ?? 0;
            const cyDelta = cyK !== null ? cyK - cyV : null;

            const h3K = slices[1]?.kaya;
            const h3V = slices[1]?.vector ?? 0;
            const h3Delta = h3K !== null ? h3K - h3V : null;

            const ccK = slices[3]?.kaya;
            const ccV = slices[3]?.vector ?? 0;
            const ccH = slices[3]?.hybrid ?? 0;
            const ccDelta = ccK !== null ? ccK - ccV : null;
            const fmtDelta = (d: number | null) =>
              d === null ? "pending eval" : `${d >= 0 ? "+" : ""}${d.toFixed(1)} pts vs Vector`;
            return (
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-sm)", fontSize: "var(--text-sm)", color: "var(--color-ink-2)" }}>
                <div className="v-well">
                  <strong style={{ color: "var(--color-ink)" }}>
                    Cross-Year Same-Company ({fmtDelta(cyDelta)})
                  </strong>
                  <p style={{ marginTop: "4px" }}>
                    Kaya reaches {cyK !== null ? `${cyK.toFixed(1)}%` : "—"} hop-complete recall vs{" "}
                    {cyV.toFixed(1)}% Vector and {cyH.toFixed(1)}% Filtered Hybrid. Chronological SelfGraph
                    ingestion links FY2022–FY2024 disclosures on shared entity spines and marks retired facts with{" "}
                    <code className="mono">is_current = false</code>.
                  </p>
                </div>
                <div className="v-well">
                  <strong style={{ color: "var(--color-ink)" }}>
                    3-Hop Multi-Filing Chains ({fmtDelta(h3Delta)})
                  </strong>
                  <p style={{ marginTop: "4px" }}>
                    Kaya reaches {h3K !== null ? `${h3K.toFixed(1)}%` : "—"} across 3-hop questions vs{" "}
                    {h3V.toFixed(1)}% Vector by resolving <code className="mono">SourceVersion</code> sub-chunks and
                    walking Personalized PageRank + entity paths instead of scoring isolated chunk cosines.
                  </p>
                </div>
                <div className="v-well">
                  <strong style={{ color: "var(--color-ink)" }}>
                    Cross-Company Peer Links ({fmtDelta(ccDelta)})
                  </strong>
                  <p style={{ marginTop: "4px" }}>
                    Kaya scores {ccK !== null ? `${ccK.toFixed(1)}%` : "—"} vs {ccV.toFixed(1)}% Vector and{" "}
                    {ccH.toFixed(1)}% Hybrid. Dual-entity traversal preserves both tickers cleanly, while genuinely
                    disjoint company KPIs remain close to hybrid RRF within HydraDB candidates.
                  </p>
                </div>
              </div>
            );
          })()}
        </section>

        <section className="v-card" aria-label="Load and latency profile">
          <h2 style={{ marginBottom: "var(--space-md)" }}>HTTP &amp; HydraDB Load Check</h2>
          {loadRows.length === 0 ? (
            <p style={{ color: "var(--color-muted)", fontSize: "var(--text-sm)" }}>
              Run <code className="mono">make load</code> against a live backend to record concurrent req/s and p50/p95/p99 latency in <code className="mono">eval/results/load.json</code>.
            </p>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table className="data-table data-table--compact">
                <thead>
                  <tr>
                    <th>Endpoint</th>
                    <th>Req/s</th>
                    <th>p50</th>
                    <th>p95</th>
                    <th>Errors</th>
                  </tr>
                </thead>
                <tbody>
                  {loadRows.map((r) => (
                    <tr key={String(r.endpoint)}>
                      <td className="mono" style={{ fontSize: "var(--text-xs)" }}>{String(r.endpoint)}</td>
                      <td className="num mono">{Number(r.rps || 0).toFixed(2)}</td>
                      <td className="num mono">{Number(r.p50_ms || 0).toFixed(1)} ms</td>
                      <td className="num mono">{Number(r.p95_ms || 0).toFixed(1)} ms</td>
                      <td className="num mono">{String(r.errors)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)", marginTop: "var(--space-sm)" }}>
                Profile: {String(load?.profile || "local")} | Concurrency: {String(load?.concurrency || 4)}
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
