import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { fetchBenchmarks } from "../api";

interface DocSection {
  id: string;
  label: string;
  subtitle: string;
  blocks: Array<{
    heading: string;
    paragraphs?: string[];
    bullets?: string[];
    code?: string;
  }>;
}

function buildDocSections(benchData: Record<string, unknown> | null): DocSection[] {
  const bench = (benchData?.benchmark ?? {}) as Record<string, unknown>;
  const retrieval = (bench.retrieval ?? benchData?.baselines ?? {}) as Record<string, Record<string, unknown>>;
  const e2e = (bench.end_to_end ?? {}) as Record<string, Record<string, unknown>>;

  const retK = retrieval.kaya_graph;
  const retH = retrieval.filtered_hybrid_rag;
  const retV = retrieval.vector_rag;
  const e2eK = e2e.kaya_graph;
  const e2eH = e2e.filtered_hybrid_rag;
  const e2eV = e2e.vector_rag;

  const pct = (v: unknown): string => (typeof v === "number" ? `${(v * 100).toFixed(1)}%` : "—");
  const rel = (arm: Record<string, unknown> | undefined, k: string) =>
    pct((arm?.by_relationship as Record<string, unknown> | undefined)?.[k]);
  const hop3 = (arm: Record<string, unknown> | undefined) =>
    pct((arm?.by_hop_count as Record<string, unknown> | undefined)?.["3"]);

  const retN = retK?.n ?? retV?.n ?? "—";
  const e2eN = e2eK?.n ?? e2eV?.n ?? "—";
  const chunksScoped = bench.corpus_chunks_scoped ?? "—";
  const chunksIngested = bench.corpus_chunks_ingested ?? "—";
  const chunksTotal = bench.corpus_chunks_total ?? "—";
  const llmModel = bench.llm_model ? String(bench.llm_model) : "—";

  const ciRaw = e2eK?.accuracy_ci as number[] | undefined;
  const ciStr =
    Array.isArray(ciRaw) && ciRaw.length >= 2
      ? ` (95% CI [${(ciRaw[0] * 100).toFixed(1)}%, ${(ciRaw[1] * 100).toFixed(1)}%])`
      : "";
  const costK = typeof e2eK?.mean_cost_usd === "number" ? `$${e2eK.mean_cost_usd.toFixed(5)}/q` : "—";
  const costV = typeof e2eV?.mean_cost_usd === "number" ? `$${e2eV.mean_cost_usd.toFixed(5)}/q` : "—";
  const p50K = typeof e2eK?.p50_total_ms === "number" ? `${(e2eK.p50_total_ms / 1000).toFixed(2)}s` : "—";
  const p50V = typeof e2eV?.p50_total_ms === "number" ? `${(e2eV.p50_total_ms / 1000).toFixed(2)}s` : "—";

  return [
    {
      id: "architecture",
      label: "Architecture",
      subtitle: "HydraDB 0.5.0 + SelfGraph multi-hop diligence pipeline from SEC 10-K filings to cited answers.",
      blocks: [
        {
          heading: "End-to-End Pipeline",
          bullets: [
            `Corpus & live ingestion (kaya/ingest.py): indexes FinReflectKG-MultiHopQA S&P 100 Form 10-K filings (${String(chunksIngested)} / ${String(chunksTotal)} total dataset chunks; ${String(chunksScoped)} / ${String(chunksScoped)} cohort chunks) chronologically across FY2022–FY2024 with SelfGraph contradiction="supersede", resolver="exact", and BAAI/bge-small-en-v1.5 entity vectors. New PDF and text filings uploaded in the app flow through the same pipeline via /api/ingest and /api/ingest-file.`,
            "Financial ontology (kaya/db.py): 10 entity types (ORG, COMP, ORG_REG, PERSON, SEGMENT, FIN_INST, FIN_METRIC, RISK_FACTOR, PRODUCT, GPE) and 10 typed relations (HAS_STAKE_IN, OPERATES, DISCLOSES, REGULATES, MEMBER_OF, ISSUES, PARTNERS_WITH, INVESTS_IN, IMPACTS, LOCATED_IN).",
            "Graph retrieval & sub-chunk resolution (kaya/graph_rag.py): runs dual-seed Personalized PageRank (embeddings + synonyms) plus targeted cross-company & temporal arms (budget_tokens=4000), resolves SourceVersion sub-chunk IDs (sv:...) back to canonical [Filing, Page, Chunk] citations, reranks strictly within HydraDB candidates via RRF, and preserves at least two distinct issuers on comparison queries.",
            `Equal-context synthesis (kaya/llm.py): sends up to top_k=6 cited 10-K excerpts (4,000-token parity via o200k_base across all systems) plus verified HydraDB shortest paths to ${llmModel}, rendering inline bracketed [1] citations and structured Markdown tables.`,
          ],
        },
        {
          heading: "Key Modules",
          code: `kaya/config.py       # Settings, namespace (kaya_v2), primary + backup Gemini keys
kaya/db.py           # HydraDB client + LocalBGEEmbedder + 10-entity SelfGraph schema
kaya/ingest.py       # Chronological FY2022–FY2024 ingestion + live pypdf/text upload ingest
kaya/graph_rag.py    # Dual-seed PPR, SourceVersion resolver, RRF rerank & PathStep extraction
kaya/vector_rag.py   # Fair Vector RAG, Filtered Hybrid RAG & live add_chunks() indexing
kaya/guard.py        # Read-only OpenCypher validator blocking CREATE/MERGE/DELETE/SET
kaya/mcp_server.py   # FastMCP stdio server (health, schema, list_portfolio, check_answerable, trace_question, cypher)
eval/run_eval.py     # Reproducible make eval runner generating benchmark.json & docs/results.md`,
        },
      ],
    },
    {
      id: "benchmark",
      label: "Benchmark & Results",
      subtitle: "Live metrics loaded directly from eval/results/benchmark.json via make eval.",
      blocks: [
        {
          heading: `Live Eval Readout (N=${String(retN)} retrieval, N=${String(e2eN)} E2E)`,
          paragraphs: [
            `Dataset: domyn/FinMultiHopQA official test split filtered deterministically to our pre-committed 14-company / 5-sector cohort (COHORT_TICKERS; ${String(chunksScoped)} chunks, ${String(retN)} complete multi-hop test questions). Embedder: BAAI/bge-small-en-v1.5. Generator LLM: ${llmModel}. Top-K: 6. Equal 4,000-token prompt parity across all three arms.`,
          ],
          bullets: [
            `Retrieval Hop-Complete Recall@6 (N=${String(retN)}): Kaya ${pct(retK?.hop_complete_recall)} (mean hop ${pct(retK?.mean_hop_recall)}) vs Filtered Hybrid ${pct(retH?.hop_complete_recall)} (${pct(retH?.mean_hop_recall)}) vs Plain Vector ${pct(retV?.hop_complete_recall)} (${pct(retV?.mean_hop_recall)}).`,
            `Cross-Year Same-Company Recall@6: Kaya ${rel(retK, "inter_document_same_company")} vs Filtered Hybrid ${rel(retH, "inter_document_same_company")} vs Plain Vector ${rel(retV, "inter_document_same_company")}.`,
            `3-Hop Multi-Filing Recall@6: Kaya ${hop3(retK)} vs Filtered Hybrid ${hop3(retH)} vs Plain Vector ${hop3(retV)}.`,
            `End-to-End Accuracy (N=${String(e2eN)}): Kaya ${pct(e2eK?.accuracy)}${ciStr} vs Filtered Hybrid ${pct(e2eH?.accuracy)} vs Plain Vector ${pct(e2eV?.accuracy)}.`,
            `Cost & p50 E2E Latency: Kaya ${costK} (${p50K} total) vs Plain Vector ${costV} (${p50V} total).`,
          ],
        },
        {
          heading: "Reproduce Locally",
          code: `docker compose up -d
make doctor   # Verifies config readiness, ruff lint, and unit tests
make eval     # Re-runs retrieval (N=208) + E2E QA and writes benchmark.json & docs/results.md`,
        },
      ],
    },
    {
      id: "decisions",
      label: "Engineering Decisions",
      subtitle: "Six concrete failures caught and solved against real HydraDB & 10-K data.",
      blocks: [
        {
          heading: "Decision Log",
          bullets: [
            "1. SourceVersion sub-chunk mapping: SelfGraph splits long markdown 10-Ks into child SourceVersion nodes (sv:<hash>:chunk:1..N) that do not repeat the parent [source_id] header. Querying MATCH (sv:SourceVersion {ns: $ns}) RETURN sv.sid, sv.source_id recovered dropped sub-chunks cleanly.",
            "2. Exact resolver (kaya_v2): boilerplate legal strings ('the Company', 'Corporation') caused resolver=\"fuzzy\" to collapse distinct S&P 100 issuers into mega-hubs. Isolating kaya_v2 with resolver=\"exact\" and BGE entity vectors preserved per-company subgraphs.",
            "3. Dual-seed + synonym temporal walks: embedding-only seeding missed short tickers (GS, JPM, INTC), while running concurrent embedding PPR walks across 3 fiscal years spiked latency. Using fast synonym seeds for historical snapshots and a 4s timeout on shortest-path enrichment cut tail latency dramatically.",
            "4. Candidate-strict RRF rerank & prompt ordering: reranking strictly within HydraDB-retrieved passages (never global scan) and placing cited 10-K passages ahead of compact paths prevented long path strings from crowding out figures.",
            "5. Live filing parity: uploaded PDF/TXT documents ingest into HydraDB with contradiction=\"supersede\" AND append into the live dense/BM25 index so Compare Mode stays strictly apples-to-apples even for user-uploaded filings.",
            "6. Multi-key resilience: deterministic retry across primary/backup Gemini keys and Flash-Lite models avoids transient 429 drops during evals and live diligence runs.",
          ],
        },
      ],
    },
    {
      id: "gtm",
      label: "Go-To-Market",
      subtitle: "Who pays for verifiable SEC 10-K lineage and how Kaya fits their workflow.",
      blocks: [
        {
          heading: "Target Workflows & Buyer Profile",
          bullets: [
            "Credit & Covenant Risk Analysts (buy-side & commercial banking): verify Item 7 debt schedules, amended maturities, and retired credit facilities across FY2022–FY2024 filings without confusing superseded clauses for active covenants.",
            "M&A & Corporate Development Diligence Teams: trace indirect equity stakes, segment reorganizations, and joint-venture commitments across multiple filings with exportable Markdown & JSON audit memos.",
            "Equity Research Copilots (MCP): connect internal AI assistants over FastMCP (`kaya.mcp_server`) where every numeric claim must resolve to a read-only OpenCypher path and cited `[Filing, Page, Chunk]` excerpt.",
          ],
        },
        {
          heading: "Commercial Positioning",
          paragraphs: [
            "Institutional search terminals cost $1,000–$3,000 per analyst seat monthly and still return unlinked passage snippets. Kaya ships as MIT-licensed open-source software deployable inside a bank or fund VPC on HydraDB.",
          ],
        },
      ],
    },
    {
      id: "api-mcp",
      label: "API & MCP Reference",
      subtitle: "HTTP endpoints, live filing ingestion, read-only Cypher guard, and FastMCP stdio server.",
      blocks: [
        {
          heading: "HTTP Endpoints (127.0.0.1:8000)",
          code: `GET  /api/health       # HydraDB readiness, namespace, entity/relation/source counts
GET  /api/portfolio    # Covered tickers, filing years, and superseded edge alerts
GET  /api/examples     # FinReflectKG-MultiHopQA test questions & gold sources
POST /api/query        # Run Kaya vs Vector RAG concurrently (mode: compare|kaya|vector)
POST /api/temporal-diff # Compare as_of state at two fiscal dates side by side
POST /api/ingest       # Ingest raw filing text (ticker, fiscal_year, title, text) live into HydraDB + VectorIndex
POST /api/ingest-file  # Upload PDF/TXT/MD filing (file, ticker, fiscal_year) via pypdf -> SelfGraph supersede
GET  /api/corpus       # Search & paginate chunks (q, ticker, year, offset, limit)
GET  /api/benchmarks   # eval/results/benchmark.json + baselines + load metrics
POST /api/cypher       # Guarded read-only OpenCypher via kaya/guard.py`,
        },
        {
          heading: "Quick cURL Examples",
          code: `# 1. Check issuer portfolio & retired relation alerts
curl -s http://127.0.0.1:8000/api/portfolio | jq '.issuers[:3]'

# 2. Ask a temporal question comparing Kaya vs Vector RAG
curl -s -X POST http://127.0.0.1:8000/api/query \\
  -H "Content-Type: application/json" \\
  -d '{"question": "What debt facilities did JPM disclose in FY2022?", "mode": "compare", "as_of": "2022-12-31"}'`,
        },
        {
          heading: "Claude Desktop / Cursor MCP Config",
          paragraphs: [
            "All Cypher inputs sent via /api/cypher or the MCP cypher tool pass through kaya/guard.py before touching HydraDB. CREATE, MERGE, DELETE, SET, DROP, REMOVE, and semicolon multi-statements are rejected before execution.",
          ],
          code: `{
  "mcpServers": {
    "kaya": {
      "command": "uv",
      "args": ["run", "--directory", "/path/to/kaya", "python", "-m", "kaya.mcp_server"]
    }
  }
}`,
        },
      ],
    },
  ];
}

export function DocsPage() {
  const [benchData, setBenchData] = useState<Record<string, unknown> | null>(null);
  const sections = buildDocSections(benchData);
  const [activeId, setActiveId] = useState<string>(sections[0].id);
  const current = sections.find((d) => d.id === activeId) ?? sections[0];

  useEffect(() => {
    fetchBenchmarks().then(setBenchData).catch(() => setBenchData(null));
  }, []);

  return (
    <div className="container page-section">
      <div style={{ marginBottom: "var(--space-xl)" }}>
        <h1>Kaya Documentation</h1>
        <p className="lead" style={{ marginTop: "var(--space-xs)" }}>
          Architecture, reproducible benchmark methodology, engineering decision log, API &amp; MCP setup, and go-to-market plan.
        </p>
      </div>

      <div className="docs-layout">
        <aside className="v-card" style={{ padding: "var(--space-md)" }}>
          <div className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)", marginBottom: "var(--space-sm)" }}>
            SECTIONS
          </div>
          <nav style={{ display: "flex", flexDirection: "column", gap: "var(--space-xs)" }} aria-label="Documentation sections">
            {sections.map((sec) => (
              <button
                key={sec.id}
                type="button"
                className={`v-pill ${activeId === sec.id ? "v-pill--active" : ""}`}
                style={{ justifyContent: "flex-start", width: "100%" }}
                onClick={() => setActiveId(sec.id)}
              >
                {sec.label}
              </button>
            ))}
          </nav>

          <div style={{ marginTop: "var(--space-lg)", paddingTop: "var(--space-md)", borderTop: "1px solid var(--color-rule)", display: "flex", flexDirection: "column", gap: "var(--space-xs)" }}>
            <Link to="/workbench" className="btn btn--sm btn--wide">
              Open Terminal
            </Link>
            <Link to="/benchmarks" className="btn btn--line btn--sm btn--wide">
              View Eval Numbers
            </Link>
          </div>
        </aside>

        <article className="v-card ticks" style={{ padding: "var(--space-xl)" }}>
          <div className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-accent)" }}>
            KAYA SPEC · {current.id.toUpperCase()}
          </div>
          <h2 style={{ marginTop: "var(--space-xs)" }}>{current.label}</h2>
          <p className="lead" style={{ marginTop: "var(--space-xs)", marginBottom: "var(--space-xl)" }}>
            {current.subtitle}
          </p>

          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-xl)" }}>
            {current.blocks.map((block) => (
              <section key={block.heading} style={{ borderTop: "1px solid var(--color-rule)", paddingTop: "var(--space-lg)" }}>
                <h3 style={{ marginBottom: "var(--space-md)" }}>{block.heading}</h3>

                {block.paragraphs?.map((p, idx) => (
                  <p key={idx} style={{ color: "var(--color-ink-2)", marginBottom: "var(--space-sm)" }}>
                    {p}
                  </p>
                ))}

                {block.bullets && (
                  <ul style={{ margin: 0, paddingLeft: "1.25rem", display: "flex", flexDirection: "column", gap: "var(--space-sm)", color: "var(--color-ink-2)" }}>
                    {block.bullets.map((b, idx) => (
                      <li key={idx}>{b}</li>
                    ))}
                  </ul>
                )}

                {block.code && (
                  <pre className="v-well mono" style={{ marginTop: "var(--space-md)", fontSize: "var(--text-xs)", overflowX: "auto" }}>
                    {block.code}
                  </pre>
                )}
              </section>
            ))}
          </div>
        </article>
      </div>
    </div>
  );
}
