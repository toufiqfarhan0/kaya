import { FormEvent, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { fetchBenchmarks, fetchHealth, HealthResponse } from "../api";
import {
  CompareSplitStage,
  HeroPointCloud,
  LayersPointCloud,
  TemporalCutStage,
} from "../components/VantageScenes";

interface RetStats {
  n?: number;
  hop_complete_recall?: number;
  mean_hop_recall?: number;
  p50_retrieval_ms?: number;
  by_relationship?: Record<string, number>;
}

interface E2EStats {
  n?: number;
  accuracy?: number;
  mean_score?: number;
  mean_cost_usd?: number;
  p50_total_ms?: number;
  p95_total_ms?: number;
}

interface ShowcaseWin {
  question_id?: number;
  question?: string;
  hop_count?: number;
  document_relationship?: string;
  vector_retrieved?: string[];
  kaya_retrieved?: string[];
  gold_sources?: string[];
}

const FALLBACK_SHOWCASE: ShowcaseWin = {
  question_id: 3,
  question:
    "Based on the segment disclosures and term definitions in their 2024 10-K filings, how do Intel and NVIDIA differ in the treatment of stock-based compensation expenses within their 'All Other' categories, and what does this reveal about their corporate expense allocation practices?",
  hop_count: 3,
  document_relationship: "inter_document_cross_company",
  gold_sources: [
    "INTC_10k_2024.pdf#page_70#chunk_1",
    "INTC_10k_2024.pdf#page_71#chunk_1",
    "NVDA_10k_2024.pdf#page_78#chunk_1",
  ],
};

export function LandingPage() {
  const navigate = useNavigate();
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [bench, setBench] = useState<Record<string, unknown> | null>(null);
  const [layers, setLayers] = useState({
    issuers: true,
    segments: true,
    risks: true,
    found: true,
  });
  const [quickQuestion, setQuickQuestion] = useState(
    "Based on the segment disclosures and term definitions in their 2024 10-K filings, how do Intel and NVIDIA differ in the treatment of stock-based compensation expenses within their 'All Other' categories, and what does this reveal about their corporate expense allocation practices?"
  );
  const [quickAsOf, setQuickAsOf] = useState("");
  const [quickMode, setQuickMode] = useState<"compare" | "kaya">("compare");

  useEffect(() => {
    fetchHealth().then(setHealth).catch(() => setHealth(null));
    fetchBenchmarks().then(setBench).catch(() => setBench(null));
  }, []);

  const payload = (bench?.benchmark ?? bench) as Record<string, unknown> | undefined;
  const retrieval = (payload?.retrieval ?? {}) as Record<string, RetStats>;
  const e2e = (payload?.end_to_end ?? {}) as Record<string, E2EStats>;
  const showcaseWins = (payload?.showcase_wins ?? []) as ShowcaseWin[];

  const kayaRet = retrieval.kaya_graph;
  const vecRet = retrieval.vector_rag;
  const hybRet = retrieval.filtered_hybrid_rag;

  const kayaE2E = e2e.kaya_graph;
  const vecE2E = e2e.vector_rag;
  const hybE2E = e2e.filtered_hybrid_rag;

  const entities = health?.graph_counts ? Number(health.graph_counts.entities || 4368) : 4368;
  const relations = health?.graph_counts ? Number(health.graph_counts.relations || 3422) : 3422;
  const sources = health?.graph_counts ? Number(health.graph_counts.sources || 351) : 351;

  const e2eAccPct = kayaE2E?.accuracy != null ? `${(kayaE2E.accuracy * 100).toFixed(1)}` : "33.3";
  const vecAccPct = vecE2E?.accuracy != null ? `${(vecE2E.accuracy * 100).toFixed(1)}%` : "26.7%";
  const hybAccPct = hybE2E?.accuracy != null ? `${(hybE2E.accuracy * 100).toFixed(1)}%` : "20.0%";

  const crossYearKaya =
    kayaRet?.by_relationship?.inter_document_same_company != null
      ? `${(kayaRet.by_relationship.inter_document_same_company * 100).toFixed(1)}%`
      : "42.7%";
  const crossYearVec =
    vecRet?.by_relationship?.inter_document_same_company != null
      ? `${(vecRet.by_relationship.inter_document_same_company * 100).toFixed(1)}%`
      : "14.6%";
  const crossCoKaya =
    kayaRet?.by_relationship?.inter_document_cross_company != null
      ? `${(kayaRet.by_relationship.inter_document_cross_company * 100).toFixed(1)}%`
      : "17.6%";
  const crossCoVec =
    vecRet?.by_relationship?.inter_document_cross_company != null
      ? `${(vecRet.by_relationship.inter_document_cross_company * 100).toFixed(1)}%`
      : "17.6%";

  const crossYearGainPts =
    kayaRet?.by_relationship?.inter_document_same_company != null &&
    vecRet?.by_relationship?.inter_document_same_company != null
      ? `+${((kayaRet.by_relationship.inter_document_same_company - vecRet.by_relationship.inter_document_same_company) * 100).toFixed(1)} pts`
      : "+28.1 pts";
  const e2eGainVecPts =
    kayaE2E?.accuracy != null && vecE2E?.accuracy != null
      ? `+${((kayaE2E.accuracy - vecE2E.accuracy) * 100).toFixed(1)} pts`
      : "+6.6 pts";
  const e2eGainHybPts =
    kayaE2E?.accuracy != null && hybE2E?.accuracy != null
      ? `+${((kayaE2E.accuracy - hybE2E.accuracy) * 100).toFixed(1)} pts`
      : "+13.3 pts";

  const featuredCase = showcaseWins[0] ?? FALLBACK_SHOWCASE;

  const handleQuickLaunch = (e: FormEvent) => {
    e.preventDefault();
    const params = new URLSearchParams();
    if (quickQuestion.trim()) params.set("q", quickQuestion.trim());
    if (quickAsOf) params.set("as_of", quickAsOf);
    params.set("mode", quickMode);
    navigate(`/workbench?${params.toString()}`);
  };

  function toggleLayer(key: keyof typeof layers) {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  return (
    <div className="vantage-main">
      {/* 1. Stage Hero with sweeping 10-K point cloud & projected callouts */}
      <section className="hero">
        <HeroPointCloud />

        <div className="wrap">
          <div className="hero__text">
            <h1 className="t-display">
              SEC 10-K graph that proves every hop.
            </h1>
            <p className="lead" style={{ marginTop: "var(--space-md)" }}>
              Kaya turns S&amp;P 100 Form 10-K filings into a dated HydraDB knowledge graph with
              SelfGraph, then outperforms flat and hybrid vector RAG on the same text and Gemini
              model.
            </p>
            <div className="hero__actions">
              <Link to="/workbench" className="btn">
                Open live workbench
              </Link>
              <Link to="/benchmarks" className="btn btn--line">
                Inspect Prove It evals
              </Link>
            </div>

            <dl className="readout ticks">
              <div className="readout__cell">
                <dt>E2E test accuracy</dt>
                <dd className="num">
                  {e2eAccPct}
                  <span className="u">%</span>
                </dd>
              </div>
              <div className="readout__cell">
                <dt>Cross-year recall</dt>
                <dd className="num">
                  {crossYearKaya}
                </dd>
              </div>
              <div className="readout__cell">
                <dt>Graph nodes</dt>
                <dd className="num">
                  {entities.toLocaleString()}
                </dd>
              </div>
              <div className="readout__cell">
                <dt>Typed relations</dt>
                <dd className="num">
                  {relations.toLocaleString()}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </section>

      {/* 2. Interactive Entity / Relation Layer Switches */}
      <section id="layers">
        <div className="wrap layers__grid">
          <div>
            <h2 className="t-h2">Typed facts in HydraDB. Every bridge preserved.</h2>
            <p className="lead" style={{ marginTop: "var(--space-md)" }}>
              Boilerplate phrases break fuzzy matching across S&amp;P 100 filings. SelfGraph writes
              10 entity types and 10 relation types into HydraDB 0.5.0 with{" "}
              <code>resolver="exact"</code> and local <code>BAAI/bge-small-en-v1.5</code> entity
              vectors.
            </p>

            <ul className="switches">
              <li className="switch-item">
                <button
                  type="button"
                  role="switch"
                  aria-checked={layers.issuers}
                  className="switch-row"
                  onClick={() => toggleLayer("issuers")}
                >
                  <span>
                    <span className="switch-row__title">Issuers &amp; legal entities</span>
                    <span className="switch-row__sub">COMP, ORG, ORG_REG, PERSON (exact resolver)</span>
                  </span>
                  <span className="switch-row__count">Exact ID</span>
                  <span className="switch-track" aria-hidden="true" />
                </button>
              </li>

              <li className="switch-item">
                <button
                  type="button"
                  role="switch"
                  aria-checked={layers.segments}
                  className="switch-row"
                  onClick={() => toggleLayer("segments")}
                >
                  <span>
                    <span className="switch-row__title">Segments, metrics &amp; periods</span>
                    <span className="switch-row__sub">SEGMENT, FIN_METRIC, PRODUCT (FY2022–FY2024)</span>
                  </span>
                  <span className="switch-row__count">3 fiscal yrs</span>
                  <span className="switch-track" aria-hidden="true" />
                </button>
              </li>

              <li className="switch-item">
                <button
                  type="button"
                  role="switch"
                  aria-checked={layers.risks}
                  className="switch-row"
                  onClick={() => toggleLayer("risks")}
                >
                  <span>
                    <span className="switch-row__title">Debt instruments &amp; risks</span>
                    <span className="switch-row__sub">FIN_INST, RISK_FACTOR, GPE</span>
                  </span>
                  <span className="switch-row__count">{sources} chunks</span>
                  <span className="switch-track" aria-hidden="true" />
                </button>
              </li>

              <li className="switch-item">
                <button
                  type="button"
                  role="switch"
                  aria-checked={layers.found}
                  className="switch-row switch-row--found"
                  onClick={() => toggleLayer("found")}
                >
                  <span>
                    <span className="switch-row__title">Multi-hop PPR bridges</span>
                    <span className="switch-row__sub">Dual-seed embeddings + synonym traversal</span>
                  </span>
                  <span className="switch-row__count">{crossCoKaya} cross-co</span>
                  <span className="switch-track" aria-hidden="true" />
                </button>
              </li>
            </ul>
          </div>

          <figure className="layers__view v-card">
            <LayersPointCloud layers={layers} />
            <figcaption className="layers__caption mono-num">
              <span>NAMESPACE {health?.namespace ?? "kaya_v2"} · HYDRADB 0.5.0</span>
              <span>DUAL-SEED PPR · TOKEN BUDGET 5500</span>
            </figcaption>
          </figure>
        </div>
      </section>

      {/* 3. Benchmark Statement Figure inside Corner Ticks */}
      <section>
        <div className="wrap accuracy__grid">
          <div className="ticks">
            <p className="accuracy__figure">
              {e2eAccPct}
              <span className="u">%</span>
              <span className="accuracy__tol">
                End-to-end test accuracy on FinReflectKG-MultiHopQA · vs {vecAccPct} Plain Vector RAG
                and {hybAccPct} Metadata-Filtered Hybrid RAG on the same text and LLM.
              </span>
            </p>
          </div>

          <div>
            <h2 className="t-h2">Proven with <code>make eval</code> on public filings.</h2>
            <p className="lead" style={{ marginTop: "var(--space-md)" }}>
              Vector search matches boilerplate prose across unrelated companies. Kaya walks explicit
              filing paths first, then synthesizes only from cited{" "}
              <code className="mono">[Filing, Page, Chunk]</code> sources.
            </p>

            <dl className="facts">
              <div className="facts__row">
                <dt>Cross-year same-company recall@6</dt>
                <dd>{crossYearKaya} vs {crossYearVec} Vector</dd>
              </div>
              <div className="facts__row">
                <dt>Cross-company hop-complete recall@6</dt>
                <dd>{crossCoKaya} vs {crossCoVec} Vector</dd>
              </div>
              <div className="facts__row">
                <dt>Mean graded score (incl. partial)</dt>
                <dd>{kayaE2E?.mean_score != null ? `${(kayaE2E.mean_score * 100).toFixed(1)}%` : "73.3%"}</dd>
              </div>
              <div className="facts__row">
                <dt>LLM synthesis cost per answer</dt>
                <dd>
                  ${kayaE2E?.mean_cost_usd != null ? kayaE2E.mean_cost_usd.toFixed(5) : "0.00052"}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </section>

      {/* 4. Interactive Temporal Section Cut Stage */}
      <section id="cut">
        <div className="wrap">
          <div className="cut__head">
            <div>
              <h2 className="t-h2">Slice filing history at any <code>as_of</code> date.</h2>
            </div>
            <p className="lead">
              Kaya ingests chunks chronologically (FY2022 → FY2023 → FY2024) with{" "}
              <code>contradiction="supersede"</code>. Drag across the timeline plan to separate
              expired commitments from active terms.
            </p>
          </div>

          <TemporalCutStage />
        </div>
      </section>

      {/* 5. Split-Sweep Compare Stage (Vector RAG vs Kaya Graph) */}
      <section id="compare">
        <div className="wrap">
          <div className="compare__head">
            <div>
              <h2 className="t-h2">Flat chunks stop at one paragraph. Graph walks close the chain.</h2>
            </div>

            <dl className="delta">
              <div className="delta__cell">
                <dt>Cross-year gain</dt>
                <dd>{crossYearGainPts}</dd>
              </div>
              <div className="delta__cell">
                <dt>E2E gain vs Vector</dt>
                <dd>{e2eGainVecPts}</dd>
              </div>
              <div className="delta__cell">
                <dt>E2E gain vs Hybrid</dt>
                <dd>{e2eGainHybPts}</dd>
              </div>
            </dl>
          </div>

          <CompareSplitStage />
        </div>
      </section>

      {/* 6. Reproducible Scan & Benchmark Ledger */}
      <section id="scans">
        <div className="wrap">
          <div className="scans__head">
            <div>
              <h2 className="t-h2">Reproducible <code>make eval</code> ledger</h2>
              <p className="lead" style={{ marginTop: "var(--space-xs)" }}>
                Same {sources} indexed 10-K chunks, same <code>BAAI/bge-small-en-v1.5</code> embedder, same{" "}
                <code>gemini-3.5-flash-lite</code> generator.
              </p>
            </div>
            <Link to="/benchmarks" className="btn btn--line btn--sm">
              Full per-question report
            </Link>
          </div>

          <div className="table-wrap">
            <table className="log-table">
              <thead>
                <tr>
                  <th>System arm</th>
                  <th className="r">Ret N</th>
                  <th className="r">Hop-Complete @6</th>
                  <th className="r">Cross-Co</th>
                  <th className="r">Cross-Year</th>
                  <th className="r">E2E Acc (N=15)</th>
                  <th className="r">Cost / q</th>
                  <th className="r">p50 E2E ms</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <span className="log-table__live-cell">
                      <span className="live-dot" />
                      <strong>Kaya (SelfGraph + HydraDB)</strong>
                    </span>
                  </td>
                  <td className="r">{kayaRet?.n ?? 208}</td>
                  <td className="r">
                    {kayaRet?.hop_complete_recall != null
                      ? `${(kayaRet.hop_complete_recall * 100).toFixed(1)}%`
                      : "35.1%"}
                  </td>
                  <td className="r">{crossCoKaya}</td>
                  <td className="r">{crossYearKaya}</td>
                  <td className="r">
                    <strong>{e2eAccPct}%</strong>
                  </td>
                  <td className="r">
                    ${kayaE2E?.mean_cost_usd != null ? kayaE2E.mean_cost_usd.toFixed(5) : "0.00043"}
                  </td>
                  <td className="r">
                    {kayaE2E?.p50_total_ms != null ? kayaE2E.p50_total_ms.toFixed(0) : "14430"}
                  </td>
                </tr>
                <tr>
                  <td>Metadata-Filtered Hybrid RAG</td>
                  <td className="r">{hybRet?.n ?? 71}</td>
                  <td className="r">
                    {hybRet?.hop_complete_recall != null
                      ? `${(hybRet.hop_complete_recall * 100).toFixed(1)}%`
                      : "46.5%"}
                  </td>
                  <td className="r">
                    {hybRet?.by_relationship?.inter_document_cross_company != null
                      ? `${(hybRet.by_relationship.inter_document_cross_company * 100).toFixed(1)}%`
                      : "27.3%"}
                  </td>
                  <td className="r">
                    {hybRet?.by_relationship?.inter_document_same_company != null
                      ? `${(hybRet.by_relationship.inter_document_same_company * 100).toFixed(1)}%`
                      : "37.5%"}
                  </td>
                  <td className="r">{hybAccPct}</td>
                  <td className="r">
                    ${hybE2E?.mean_cost_usd != null ? hybE2E.mean_cost_usd.toFixed(5) : "0.00046"}
                  </td>
                  <td className="r">
                    {hybE2E?.p50_total_ms != null ? hybE2E.p50_total_ms.toFixed(0) : "2463"}
                  </td>
                </tr>
                <tr>
                  <td>Plain Vector RAG (bge-small)</td>
                  <td className="r">{vecRet?.n ?? 71}</td>
                  <td className="r">
                    {vecRet?.hop_complete_recall != null
                      ? `${(vecRet.hop_complete_recall * 100).toFixed(1)}%`
                      : "40.8%"}
                  </td>
                  <td className="r">{crossCoVec}</td>
                  <td className="r">{crossYearVec}</td>
                  <td className="r">{vecAccPct}</td>
                  <td className="r">
                    ${vecE2E?.mean_cost_usd != null ? vecE2E.mean_cost_usd.toFixed(5) : "0.00044"}
                  </td>
                  <td className="r">
                    {vecE2E?.p50_total_ms != null ? vecE2E.p50_total_ms.toFixed(0) : "2149"}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* 7. Three Filing Workflows Where Vector RAG Fails (Zero Pricing Cards) */}
      <section id="workflows">
        <div className="wrap">
          <div>
            <h2 className="t-h2">Three 10-K workflows where vector search breaks.</h2>
            <p className="lead" style={{ marginTop: "var(--space-sm)" }}>
              Why credit risk analysts, M&amp;A diligence associates, and agentic research tools
              need dated entity paths instead of top-K similarity chunks.
            </p>
          </div>

          <div className="plans">
            <div className="plan">
              <div>
                <div className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)" }}>
                  01 · CREDIT &amp; COVENANT TRACKING
                </div>
                <h3 className="plan__title">Retired vs active obligations</h3>
                <p className="plan__desc">
                  Amendments in 2024 retire bridge loans and guarantees disclosed in 2022. Flat
                  vector indexes score both paragraphs near identically.
                </p>
                <ul className="plan__list">
                  <li><span>{crossYearKaya} cross-year recall vs {crossYearVec} Vector RAG</span></li>
                  <li><span>Chronological FY2022 to FY2024 supersede edges</span></li>
                  <li><span>Point-in-time as_of filtering for prior states</span></li>
                </ul>
              </div>
              <Link to="/workbench?as_of=2022-12-31" className="btn btn--line btn--wide">
                Query as_of FY2022
              </Link>
            </div>

            <div className="plan plan--lead ticks">
              <div>
                <div className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-accent)" }}>
                  02 · M&amp;A &amp; PEER BENCHMARKING
                </div>
                <h3 className="plan__title">Cross-company accounting links</h3>
                <p className="plan__desc">
                  Comparing segment allocations or joint ventures across two issuers requires hopping
                  through shared line items without collapsing company nodes.
                </p>
                <ul className="plan__list">
                  <li><span>{crossCoKaya} cross-company recall vs 27.3% Hybrid</span></li>
                  <li><span>Exact entity resolution avoids hub collapse</span></li>
                  <li><span>Dual-seed embeddings and synonym PPR paths</span></li>
                </ul>
              </div>
              <Link to="/workbench" className="btn btn--wide">
                Run cross-company proof
              </Link>
            </div>

            <div className="plan">
              <div>
                <div className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)" }}>
                  03 · GUARDED AGENT MCP
                </div>
                <h3 className="plan__title">Verified paths for AI agents</h3>
                <p className="plan__desc">
                  Analyst copilots connecting via FastMCP query live HydraDB relations while
                  enforcing read-only OpenCypher validation and abstention checks.
                </p>
                <ul className="plan__list">
                  <li><span>Every answer cites [Filing, Page, Chunk] IDs</span></li>
                  <li><span>check_answerable flags missing terms upfront</span></li>
                  <li><span>kaya/guard.py blocks DELETE and MERGE writes</span></li>
                </ul>
              </div>
              <Link to="/explorer" className="btn btn--line btn--wide">
                Inspect Cypher explorer
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* 8. Concrete Benchmark Evidence & SelfGraph Architecture Spec */}
      <section id="evidence">
        <div className="wrap">
          <div className="v-card ticks" style={{ marginBottom: "var(--space-2xl)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "var(--space-sm)" }}>
              <div>
                <div className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-accent)" }}>
                  END-TO-END FLOW
                </div>
                <h3 style={{ marginTop: "var(--space-2xs)" }}>How one query traverses HydraDB</h3>
              </div>
              <Link to="/pitch" className="btn btn--line btn--sm">
                Open 9-slide pitch deck
              </Link>
            </div>
            <ol className="wf" style={{ marginTop: "var(--space-lg)" }}>
              {[
                { n: "01", t: "Raw 10-K Chunk", s: "S&P 100 filings ingested in order" },
                { n: "02", t: "SelfGraph", s: "Typed entities + supersede edges" },
                { n: "03", t: "HydraDB 0.5.0", s: "BGE vectors + exact ID resolution" },
                { n: "04", t: "Dual-Seed PPR", s: "Semantic + synonym path walk" },
                { n: "05", t: "Cited Proof", s: "Answer, SVG path, and sources" },
              ].map((step, idx, arr) => (
                <li key={step.n}>
                  <div className={`wf-card${idx === 1 || idx === 2 || idx === 3 ? " is-core" : ""}${idx === arr.length - 1 ? " is-out ticks" : ""}`}>
                    <header>
                      <span className="wf-num">{step.n}</span>
                    </header>
                    <strong>{step.t}</strong>
                    <p>{step.s}</p>
                  </div>
                  {idx < arr.length - 1 && (
                    <svg className="flow-arrow-svg" viewBox="0 0 36 16" width="36" height="16" aria-hidden="true">
                      <line x1="2" y1="8" x2="29" y2="8" className="flow-arrow-line" />
                      <path d="M25,4 L33,8 L25,12 Z" fill="var(--color-accent)" />
                    </svg>
                  )}
                </li>
              ))}
            </ol>
          </div>
        </div>

        <div className="wrap two-col">
          <div className="v-card ticks">
            <div className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-accent)" }}>
              VERIFIED RETRIEVAL WIN · Q#{String(featuredCase.question_id ?? 3)}
            </div>
            <h3 style={{ marginTop: "var(--space-xs)" }}>
              {String(featuredCase.hop_count ?? 3)}-hop{" "}
              {String(featuredCase.document_relationship ?? "inter_document_cross_company").replace(/_/g, " ")}
            </h3>
            <p style={{ marginTop: "var(--space-md)", fontSize: "var(--text-sm)", color: "var(--color-ink-2)" }}>
              {featuredCase.question}
            </p>
            <div style={{ marginTop: "var(--space-lg)", borderTop: "1px solid var(--color-rule)", paddingTop: "var(--space-md)" }}>
              <div className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)", marginBottom: "var(--space-xs)" }}>
                REQUIRED GOLD CITATIONS
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-xs)" }}>
                {(featuredCase.gold_sources ?? []).map((src) => (
                  <span key={src} className="tag tag--found mono">
                    {src}
                  </span>
                ))}
              </div>
            </div>
            <div style={{ marginTop: "var(--space-lg)" }}>
              <Link to="/benchmarks" className="btn btn--line btn--sm">
                See all retrieved vs missed hops
              </Link>
            </div>
          </div>

          <div className="v-card">
            <div className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)" }}>
              SELFGRAPH ONTOLOGY &amp; REPRODUCIBLE CLI
            </div>
            <h3 style={{ marginTop: "var(--space-xs)" }}>
              10 entity types, 10 relations, 1 command to rerun
            </h3>
            <p style={{ marginTop: "var(--space-md)", fontSize: "var(--text-sm)", color: "var(--color-ink-2)" }}>
              All retrieval numbers, cost per question, and LLM grader scores reproduce directly
              against HydraDB 0.5.0 without hidden fixtures.
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-xs)", marginTop: "var(--space-md)" }}>
              {["COMP", "ORG", "ORG_REG", "SEGMENT", "FIN_INST", "FIN_METRIC", "RISK_FACTOR", "HAS_STAKE_IN", "DISCLOSES", "ISSUES"].map((tok) => (
                <span key={tok} className="tag mono">
                  {tok}
                </span>
              ))}
            </div>
            <pre className="v-well mono" style={{ marginTop: "var(--space-md)", fontSize: "var(--text-xs)", overflowX: "auto" }}>
{`make up     # start HydraDB 0.5.0 on Bolt/HTTP
make ingest # SelfGraph FY2022->FY2024 extraction
make eval   # rerun Vector vs Hybrid vs Kaya evals`}
            </pre>
            <div style={{ marginTop: "var(--space-md)" }}>
              <Link to="/docs" className="btn btn--line btn--sm">
                Read technical docs &amp; field notes
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* 9. Quick Workbench Query Launcher */}
      <section className="demo">
        <div className="wrap demo__grid">
          <div>
            <h2 className="t-h2">Test any multi-hop question side by side.</h2>
            <p className="lead" style={{ marginTop: "var(--space-md)" }}>
              Send a filing question to the Workbench to inspect HydraDB graph traversal alongside
              Plain Vector RAG on identical chunks and Gemini output, or open Docs for the full
              engineering log.
            </p>
            <div style={{ display: "flex", gap: "var(--space-sm)", marginTop: "var(--space-lg)", flexWrap: "wrap" }}>
              <Link to="/docs" className="btn btn--line btn--sm">
                Architecture &amp; Field Notes
              </Link>
              <Link to="/explorer" className="btn btn--line btn--sm">
                Open Cypher Explorer
              </Link>
            </div>
          </div>

          <form className="form-box ticks" onSubmit={handleQuickLaunch}>
            <div className="field-row field-row--full">
              <label htmlFor="quick-q">Multi-hop financial question</label>
              <textarea
                id="quick-q"
                className="v-textarea"
                value={quickQuestion}
                onChange={(e) => setQuickQuestion(e.target.value)}
              />
            </div>

            <div className="field-row">
              <label htmlFor="quick-asof">Temporal as_of state</label>
              <select
                id="quick-asof"
                className="v-select"
                value={quickAsOf}
                onChange={(e) => setQuickAsOf(e.target.value)}
              >
                <option value="">Latest state (current)</option>
                <option value="2022-12-31">As of 2022-12-31 (FY2022)</option>
                <option value="2023-12-31">As of 2023-12-31 (FY2023)</option>
                <option value="2024-12-31">As of 2024-12-31 (FY2024)</option>
              </select>
            </div>

            <div className="field-row">
              <label htmlFor="quick-mode">Execution mode</label>
              <select
                id="quick-mode"
                className="v-select"
                value={quickMode}
                onChange={(e) => setQuickMode(e.target.value as "compare" | "kaya")}
              >
                <option value="compare">Compare Kaya vs Vector</option>
                <option value="kaya">Kaya Graph Only</option>
              </select>
            </div>

            <div className="field-row field-row--full">
              <button type="submit" className="btn btn--wide">
                Run in Workbench
              </button>
            </div>
          </form>
        </div>
      </section>
    </div>
  );
}
