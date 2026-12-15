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
    title: "You",
    body: "Ask a peer or multi-year 10-K question, or upload a new PDF.",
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
    body: "Exact IDs, BGE vectors, and superseded fact history.",
    highlight: true,
    out: false,
  },
  {
    n: "04",
    title: "Coverage Gate",
    body: "Dual-seed PPR coverage gate; FastMCP exposes check_answerable().",
    highlight: false,
    out: false,
  },
  {
    n: "05",
    title: "Graph Walk",
    body: "Traces connected hops at today's state or any as_of date.",
    highlight: true,
    out: false,
  },
  {
    n: "06",
    title: "Gemini LLM",
    body: "Reads only the 6 cited 10-K chunks (4,000-token parity).",
    highlight: false,
    out: false,
  },
  {
    n: "07",
    title: "Cited Proof",
    body: "Answer, interactive graph, and [Filing, Page, Chunk] IDs.",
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
            <p className="deck-display-word">Two 10-Ks.</p>
            <p className="deck-lead">One filing from 2022. One from 2024.</p>
            <p className="deck-quiet">
              {scopedChunks} 10-K sections across 14 S&amp;P 100 companies · {scopedN} multi-hop test questions · Verified by{" "}
              <code className="mono">make eval</code>.
            </p>
          </section>
        )}

        {i === 1 && (
          <section className="deck-slide deck-slide-wide">
            <div className="deck-split">
              <article className="deck-half v-card">
                <p className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)" }}>
                  MANUAL DILIGENCE · HOURS OF CTRL+F
                </p>
                <h2>You open five 200-page PDFs.</h2>
                <p>
                  Credit analysts and M&amp;A associates spend hours cross-checking debt footnotes
                  and segment tables by hand so they don&apos;t miss a later amendment.
                </p>
              </article>
              <article className="deck-half v-card ticks">
                <p className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-error)" }}>
                  REGULAR AI (VECTOR RAG) · LOOKS SIMILAR, BREAKS HOPS
                </p>
                <h2>It grabs one isolated paragraph.</h2>
                <p>
                  Standard chunk search matches boilerplate like &ldquo;the Company&rdquo;, mixes up
                  peer issuers, and quotes expired 2022 loans ({vecCrossYr} cross-year recall).
                </p>
              </article>
            </div>
          </section>
        )}

        {i === 2 && (
          <section className="deck-slide">
            <p className="deck-cta">
              Credit analysts, M&amp;A teams, and equity researchers cannot sign off on a deal memo
              until it shows how filings connect and which old obligation already expired.
            </p>
          </section>
        )}

        {i === 3 && (
          <section className="deck-slide">
            <p className="deck-lead">That&apos;s why we built</p>
            <div className="deck-mark">
              <ConstellationStars />
              <h1 className="deck-display-word">Kaya</h1>
            </div>
            <p className="deck-quiet">
              HydraDB 0.5.0 stores the dated company graph.
              <br />
              SelfGraph turns every SEC 10-K into traceable facts &amp; page citations.
            </p>
          </section>
        )}

        {i === 4 && (
          <section className="deck-slide">
            <p className="deck-kicker mono">ONE QUESTION</p>
            <h2 className="deck-title">Ask this. Get proof.</h2>
            <div className="deck-giveget">
              <ul className="deck-pills">
                <li>Multi-filing question</li>
                <li>Optional as_of fiscal date</li>
                <li>Live PDF / text upload</li>
                <li>Same Gemini LLM</li>
              </ul>
              <FlowConnector />
              <div className="deck-box v-card ticks">
                <strong>Cited Answer + Graph</strong>
                <span>Verified tables, proof path &amp; [Filing, Page, Chunk]</span>
              </div>
            </div>
          </section>
        )}

        {i === 5 && (
          <section className="deck-slide deck-slide-wide">
            <p className="deck-kicker mono">HOW IT WORKS</p>
            <h2 className="deck-title">Raw 10-K to cited proof in seven beats.</h2>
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
            <p className="deck-display-word">Thank you</p>
            <blockquote className="deck-quote">
              Don&apos;t guess from flat vector chunks.
              <br />
              Prove every filing hop in HydraDB.
            </blockquote>
            <div style={{ display: "flex", gap: "var(--space-sm)", flexWrap: "wrap", justifyContent: "center" }}>
              <Link to="/workbench" className="btn">
                Ask live
              </Link>
              <Link to="/benchmarks" className="btn btn--line">
                Benchmarks
              </Link>
              <Link to="/explorer" className="btn btn--line">
                Filings &amp; Cypher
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
