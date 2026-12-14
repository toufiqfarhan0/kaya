import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { fetchBenchmarks } from "../api";

interface RetStat {
  n?: number;
  hop_complete_recall?: number;
  by_relationship?: Record<string, number>;
}

interface E2EStat {
  accuracy?: number;
  mean_cost_usd?: number;
}

const SLIDES = 9;

const FLOW_STEPS = [
  {
    n: "01",
    title: "SEC 10-K Text",
    body: "157 S&P 100 filings across FY2022–FY2024.",
    highlight: false,
    out: false,
  },
  {
    n: "02",
    title: "SelfGraph",
    body: "Extracts 10 entity & 10 relation types chronologically.",
    highlight: true,
    out: false,
  },
  {
    n: "03",
    title: "HydraDB 0.5.0",
    body: "Exact IDs, BGE embeddings, supersede history.",
    highlight: true,
    out: false,
  },
  {
    n: "04",
    title: "Answerable Gate",
    body: "Checks missing terms upfront before synthesis.",
    highlight: false,
    out: false,
  },
  {
    n: "05",
    title: "Dual-Seed PPR",
    body: "Walks semantic embeddings + synonym paths.",
    highlight: true,
    out: false,
  },
  {
    n: "06",
    title: "Gemini Flash-Lite",
    body: "Synthesizes strictly from cited 10-K excerpts.",
    highlight: false,
    out: false,
  },
  {
    n: "07",
    title: "Cited Proof",
    body: "Answer, SVG path, and [Filing, Page, Chunk] sources.",
    highlight: false,
    out: true,
  },
];

function ConstellationStars() {
  return (
    <span className="deck-stars" aria-hidden="true">
      {["◆", "✦", "◆", "✧", "◆", "✦", "✧", "◆"].map((s, idx) => (
        <span key={idx} className={`deck-star n${idx}`}>
          {s}
        </span>
      ))}
    </span>
  );
}

function FlowConnector() {
  return (
    <svg className="flow-arrow-svg" viewBox="0 0 36 16" width="36" height="16" aria-hidden="true">
      <line x1="2" y1="8" x2="29" y2="8" className="flow-arrow-line" />
      <path d="M25,4 L33,8 L25,12 Z" fill="var(--color-accent)" />
    </svg>
  );
}

export function PitchPage() {
  const [i, setI] = useState(0);
  const [bench, setBench] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    fetchBenchmarks().then(setBench).catch(() => setBench(null));
  }, []);

  const payload = (bench?.benchmark ?? bench) as Record<string, unknown> | undefined;
  const retrieval = (payload?.retrieval ?? {}) as Record<string, RetStat>;
  const e2e = (payload?.end_to_end ?? {}) as Record<string, E2EStat>;
  const pct = (v?: number) => (v != null ? `${(v * 100).toFixed(1)}%` : "—");
  const vecCrossYr = pct(retrieval.vector_rag?.by_relationship?.inter_document_same_company);
  const kayaCrossYr = pct(retrieval.kaya_graph?.by_relationship?.inter_document_same_company);
  const kayaHop = pct(retrieval.kaya_graph?.hop_complete_recall);
  const vecE2E = pct(e2e.vector_rag?.accuracy);
  const hybE2E = pct(e2e.filtered_hybrid_rag?.accuracy);
  const kayaE2E = pct(e2e.kaya_graph?.accuracy);
  const kayaCost =
    e2e.kaya_graph?.mean_cost_usd != null ? `$${e2e.kaya_graph.mean_cost_usd.toFixed(5)}/q` : "—";
  const scopedN = retrieval.kaya_graph?.n ?? "—";
  const scopedChunks = (payload?.corpus_chunks_scoped as number | undefined) ?? "—";

  const go = useCallback((n: number) => {
    setI(Math.max(0, Math.min(SLIDES - 1, n)));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "BUTTON" || tag === "A" || tag === "SELECT") {
        return;
      }
      if (e.key === "ArrowRight" || e.key === " " || e.key === "Enter") {
        e.preventDefault();
        go(i + 1);
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        go(i - 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, i]);

  return (
    <div className="container page-pitch">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", width: "100%" }}>
        <p className="deck-kicker mono">KAYA · SEC 10-K TEMPORAL GRAPH</p>
        <span className="deck-kicker mono">
          SLIDE {String(i + 1).padStart(2, "0")} / {String(SLIDES).padStart(2, "0")}
        </span>
      </div>

      <div className="deck-stage" key={i}>
        {i === 0 && (
          <section className="deck-slide">
            <p className="deck-display-word">Kaya</p>
            <p className="deck-lead">Temporal SEC 10-K graph built on HydraDB + SelfGraph.</p>
            <p className="deck-quiet">
              {scopedChunks} 10-K chunks across 15 issuers (5 sectors) · {scopedN} FinReflectKG-MultiHopQA test questions · Verified by{" "}
              <code className="mono">make eval</code>.
            </p>
          </section>
        )}

        {i === 1 && (
          <section className="deck-slide deck-slide-wide">
            <div className="deck-split">
              <article className="deck-half v-card">
                <p className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)" }}>
                  VECTOR RAG BASELINE
                </p>
                <h2>Passages that look similar.</h2>
                <p>
                  Flat chunk indexes retrieve isolated paragraphs with boilerplate phrases like
                  &ldquo;the Company&rdquo;, scoring {vecCrossYr} cross-year recall and blending expired
                  2022 credit facilities with 2024 terms.
                </p>
              </article>
              <article className="deck-half v-card ticks">
                <p className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-accent)" }}>
                  KAYA ON HYDRADB
                </p>
                <h2>Paths you can verify.</h2>
                <p>
                  SelfGraph extracts typed dated relations into HydraDB 0.5.0 with{" "}
                  <code>contradiction="supersede"</code>, lifting cross-year recall to {kayaCrossYr}{" "}
                  and E2E accuracy to {kayaE2E} (vs {vecE2E} Vector).
                </p>
              </article>
            </div>
          </section>
        )}

        {i === 2 && (
          <section className="deck-slide">
            <p className="deck-cta">
              Credit analysts, M&amp;A associates, and research teams cannot sign off on a deal memo
              until they see how two filings connect and which old debt facility already expired.
            </p>
          </section>
        )}

        {i === 3 && (
          <section className="deck-slide">
            <p className="deck-lead">Built from the rule book</p>
            <div className="deck-mark">
              <ConstellationStars />
              <h1 className="deck-display-word">HydraDB + SelfGraph</h1>
            </div>
            <p className="deck-quiet">
              HydraDB 0.5.0 is the versioned graph DB.
              <br />
              SelfGraph extracts entities chronologically with exact IDs and BGE node embeddings.
            </p>
          </section>
        )}

        {i === 4 && (
          <section className="deck-slide">
            <p className="deck-kicker mono">ONE PIPELINE</p>
            <h2 className="deck-title">Give a multi-hop 10-K question. Get proof.</h2>
            <div className="deck-giveget">
              <ul className="deck-pills">
                <li>Analyst question</li>
                <li>Optional as_of fiscal date</li>
                <li>Dual-seed PPR graph walk</li>
                <li>Same Gemini 3.5 Flash-Lite LLM</li>
              </ul>
              <FlowConnector />
              <div className="deck-box v-card ticks">
                <strong>Cited Answer + SVG Path</strong>
                <span>Verified [Filing, Page, Chunk] excerpts &amp; OpenCypher</span>
              </div>
            </div>
          </section>
        )}

        {i === 5 && (
          <section className="deck-slide deck-slide-wide">
            <p className="deck-kicker mono">HOW IT WORKS</p>
            <h2 className="deck-title">Raw 10-K to cited answer in seven beats.</h2>
            <ol className="wf">
              {FLOW_STEPS.map((step, idx) => (
                <li key={step.n}>
                  <div
                    className={`wf-card${step.highlight ? " is-core" : ""}${step.out ? " is-out ticks" : ""}`}
                  >
                    <header>
                      <span className="wf-num">{step.n}</span>
                    </header>
                    <strong>{step.title}</strong>
                    <p>{step.body}</p>
                  </div>
                  {idx < FLOW_STEPS.length - 1 && <FlowConnector />}
                </li>
              ))}
            </ol>
          </section>
        )}

        {i === 6 && (
          <section className="deck-slide deck-slide-wide">
            <p className="deck-kicker mono">RETRIEVAL &amp; GRAPH ARCHITECTURE</p>
            <h2 className="deck-title">How Kaya builds and queries verified filing graphs.</h2>
            <ul className="deck-layout">
              <li>
                <div>
                  <strong>Exact entity resolution (kaya_v2)</strong>
                  <p>
                    Pairs <code>resolver=&quot;exact&quot;</code> with <code>BAAI/bge-small-en-v1.5</code>{" "}
                    vectors so shared phrases like &ldquo;the Company&rdquo; never merge separate issuers.
                  </p>
                </div>
              </li>
              <li>
                <div>
                  <strong>SourceVersion sub-chunk mapping</strong>
                  <p>
                    Resolves split SelfGraph markdown chunks back to parent{" "}
                    <code>[Filing, Page, Chunk]</code> citations with zero silent passage drops.
                  </p>
                </div>
              </li>
              <li>
                <div>
                  <strong>Chronological supersede ledger</strong>
                  <p>
                    Ingests FY2022 → FY2024 with <code>contradiction=&quot;supersede&quot;</code>{" "}
                    and <code>is_current</code> edges for point-in-time <code>as_of</code> audits.
                  </p>
                </div>
              </li>
              <li>
                <div>
                  <strong>Cross-company PPR + RRF rerank</strong>
                  <p>
                    Runs entity-balanced graph walks and RRF reranking strictly inside HydraDB
                    retrieved candidates so both peers stay cited.
                  </p>
                </div>
              </li>
              <li>
                <div>
                  <strong>Read-only guard + FastMCP</strong>
                  <p>
                    Cypher console and MCP tools reject mutating writes before hitting HydraDB,
                    while live filings stream via <code>/api/ingest</code>.
                  </p>
                </div>
              </li>
              <li>
                <div>
                  <strong>Reproducible make eval</strong>
                  <p>
                    <code>{kayaE2E}</code> E2E accuracy vs <code>{vecE2E}</code> Vector and{" "}
                    <code>{hybE2E}</code> Hybrid (<code>{kayaCost}</code>).
                  </p>
                </div>
              </li>
            </ul>
          </section>
        )}

        {i === 7 && (
          <section className="deck-slide deck-slide-wide">
            <p className="deck-kicker mono">VERIFICATION HARNESS</p>
            <h2 className="deck-title">Every number rerun from raw filings.</h2>
            <ol className="wf wf--four">
              <li>
                <div className="wf-card">
                  <header>
                    <span className="wf-num">01</span>
                  </header>
                  <strong>Fair Baseline</strong>
                  <p>Vector &amp; Filtered Hybrid RAG run on identical chunks and BGE model.</p>
                </div>
                <FlowConnector />
              </li>
              <li>
                <div className="wf-card">
                  <header>
                    <span className="wf-num">02</span>
                  </header>
                  <strong>Gap Measured</strong>
                  <p>Flat Vector drops cross-year hops to {vecCrossYr} and E2E accuracy to {vecE2E}.</p>
                </div>
                <FlowConnector />
              </li>
              <li>
                <div className="wf-card is-core">
                  <header>
                    <span className="wf-num">03</span>
                  </header>
                  <strong>Graph Walk</strong>
                  <p>HydraDB 0.5.0 traverses exact 2-hop and 3-hop paths across filings.</p>
                </div>
                <FlowConnector />
              </li>
              <li>
                <div className="wf-card is-out ticks">
                  <header>
                    <span className="wf-num">04</span>
                  </header>
                  <strong>Proven Gain</strong>
                  <p>{kayaHop} Recall@6 ({kayaCrossYr} cross-year) and {kayaE2E} E2E on the same LLM.</p>
                </div>
              </li>
            </ol>
          </section>
        )}

        {i === 8 && (
          <section className="deck-slide">
            <p className="deck-display-word">Show the path.</p>
            <blockquote className="deck-quote">
              Don&apos;t guess from flat vector chunks.
              <br />
              Verify every hop in HydraDB.
            </blockquote>
            <div style={{ display: "flex", gap: "var(--space-sm)", flexWrap: "wrap", justifyContent: "center" }}>
              <Link to="/workbench" className="btn">
                Try live workbench
              </Link>
              <Link to="/benchmarks" className="btn btn--line">
                Inspect evals
              </Link>
              <Link to="/explorer" className="btn btn--line">
                Run Cypher
              </Link>
            </div>
          </section>
        )}
      </div>

      <footer className="deck-foot">
        <button
          type="button"
          className="btn btn--line btn--sm"
          disabled={i === 0}
          onClick={() => go(i - 1)}
        >
          ← Back
        </button>

        <ol className="deck-dots" aria-label="Pitch slides">
          {Array.from({ length: SLIDES }, (_, n) => (
            <li key={n}>
              <button
                type="button"
                className={n === i ? "deck-dot is-on" : "deck-dot"}
                aria-label={`Slide ${n + 1}`}
                onClick={() => go(n)}
              />
            </li>
          ))}
        </ol>

        <button
          type="button"
          className="btn btn--sm"
          disabled={i === SLIDES - 1}
          onClick={() => go(i + 1)}
        >
          Next slide →
        </button>
      </footer>
    </div>
  );
}
