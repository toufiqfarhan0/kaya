import { useState } from "react";
import { Link } from "react-router-dom";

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

const DOC_SECTIONS: DocSection[] = [
  {
    id: "architecture",
    label: "Architecture",
    subtitle: "HydraDB 0.5.0 + SelfGraph multi-hop pipeline from SEC 10-K filings to cited paths.",
    blocks: [
      {
        heading: "End-to-End Data Flow",
        bullets: [
          "Corpus ingestion (kaya/ingest.py): reads FinReflectKG-MultiHopQA (157 S&P 100 Form 10-K filings across FY2022–FY2024, 826 chunks total; 316 / 316 cohort chunks + 35 earlier chunks indexed in kaya_v2 -> 4,368 entities, 3,422 relations). Chunks enter chronologically via SelfGraph.insert.text with contradiction=\"supersede\", resolver=\"exact\", and BAAI/bge-small-en-v1.5 node embeddings.",
          "Financial ontology (kaya/db.py): 10 entity types (ORG, COMP, ORG_REG, PERSON, SEGMENT, FIN_INST, FIN_METRIC, RISK_FACTOR, PRODUCT, GPE) and 10 relations (HAS_STAKE_IN, OPERATES, DISCLOSES, REGULATES, MEMBER_OF, ISSUES, PARTNERS_WITH, INVESTS_IN, IMPACTS, LOCATED_IN).",
          "Dual-seed PPR retrieval (kaya/graph_rag.py): runs Personalized PageRank (strategy=\"ppr\") pairing seeds=\"embeddings\" with seeds=\"synonyms\", resolves historical as_of snapshots for prior fiscal years, and returns PathStep shortest paths using a persistent warmed engine session.",
          "Fair synthesis (kaya/llm.py): passes up to top_k=6 retrieved 10-K excerpts (capped cleanly to 4,000 tokens via o200k_base across all arms) to the exact same Gemini model (gemini-3.5-flash-lite) across Plain Vector RAG, Filtered Hybrid RAG, and Kaya.",
        ],
      },
      {
        heading: "Key Modules",
        code: `kaya/config.py       # Settings, namespace (kaya_v2), primary + backup Gemini keys
kaya/db.py           # HydraDB client + LocalBGEEmbedder + 10-entity SelfGraph schema
kaya/ingest.py       # Chronological FY2022 -> FY2024 ingestion with supersede semantics
kaya/graph_rag.py    # Dual-seed PPR + as_of snapshots + PathStep extraction
kaya/vector_rag.py   # Fair Vector RAG & Metadata-Filtered Hybrid RAG baselines
kaya/guard.py        # Read-only OpenCypher AST/keyword validator
kaya/mcp_server.py   # FastMCP stdio server (health, schema, trace_question, cypher)
eval/run_eval.py     # Reproducible make eval script generating benchmark.json & docs/results.md`,
      },
    ],
  },
  {
    id: "benchmark",
    label: "Benchmark & Results",
    subtitle: "Reproducible Prove It numbers from make eval on FinReflectKG-MultiHopQA.",
    blocks: [
      {
        heading: "Verified Results (N=208 cohort retrieval, N=15 E2E)",
        paragraphs: [
          "Dataset: domyn/FinMultiHopQA test split filtered deterministically to our pre-committed 15-company / 5-sector cohort (316 chunks, 208 complete multi-hop test questions; 351 / 826 total chunks ingested in kaya_v2). Embedder: BAAI/bge-small-en-v1.5. LLM: gemini-3.5-flash-lite. Top-K: 6. Equal 4,000-token context parity.",
        ],
        bullets: [
          "Retrieval Hop-Complete Recall@6 (N=208): Kaya 35.1% (mean hop recall 66.2%) vs Filtered Hybrid 26.4% (59.4%) vs Plain Vector 16.8% (47.4%).",
          "Cross-Year Same-Company Recall@6 (N=103): Kaya 42.7% vs Filtered Hybrid 20.4% vs Plain Vector 14.6% (+28.1 pts / 2.9x over Plain Vector).",
          "3-Hop Multi-Filing Recall@6: Kaya 28.3% vs Filtered Hybrid 18.9% vs Plain Vector 13.2% (+15.1 pts / 2.1x over Plain Vector).",
          "End-to-End Accuracy (N=15, same LLM & 4K tokens): Kaya 33.3% (95% CI [13.3%, 53.3%]) vs Plain Vector RAG 26.7% ([6.7%, 53.3%]) vs Filtered Hybrid RAG 20.0% ([0.0%, 40.0%]).",
          "Cost & Latency (E2E): Kaya $0.00043/q (p50 retrieval 8.71 s, p50 total 22.3 s) vs Plain Vector $0.00039/q (22.3 ms retrieval, 2.03 s total) vs Filtered Hybrid $0.00040/q (17.6 ms retrieval, 2.05 s total).",
        ],
      },
      {
        heading: "Reproduce Every Number",
        code: `docker compose up -d
make eval
# Writes eval/results/benchmark.json and docs/results.md`,
      },
    ],
  },
  {
    id: "decisions",
    label: "Engineering Decisions",
    subtitle: "Five concrete bugs discovered and resolved against real HydraDB & 10-K data.",
    blocks: [
      {
        heading: "Decision Log",
        bullets: [
          "1. Real public dataset: chose FinReflectKG-MultiHopQA because every question carries gold [Filing, Page, Chunk] citations, making Hop-Complete Recall@6 deterministic without an LLM judge.",
          "2. Switched from fuzzy to exact resolver (kaya_v2): boilerplate legal language ('the Company', 'Corporation') caused resolver=\"fuzzy\" to merge distinct S&P 100 issuers into mega-hubs. Isolating kaya_v2 with resolver=\"exact\" and BGE entity vectors restored crisp per-company subgraphs.",
          "3. Dual-seed PPR traversal: embedding-only seeding captured paraphrases but missed short ticker tokens (GS, JPM, INTC). Pairing seeds=\"embeddings\" with seeds=\"synonyms\" and raising retrieve budget_tokens to 5500 kept both sides of multi-company queries reachable.",
          "4. Sources placed before graph lines in prompt: placing verified 10-K text excerpts ahead of compact 10-line HydraDB paths prevented long path dumps from crowding out numerical evidence under output limits.",
          "5. Multi-model + backup key resilience: added deterministic retry and fallback across gemini-3.5-flash-lite, gemini-3.1-flash-lite, gemma-4-26b-a4b-it, and secondary API keys (GEMINI_API_KEY_1) with clean Gemma thinking-budget handling.",
        ],
      },
    ],
  },
  {
    id: "gtm",
    label: "Go-To-Market",
    subtitle: "Target buyers in financial research and why they pay for provable provenance.",
    blocks: [
      {
        heading: "Who Needs Kaya and Why",
        bullets: [
          "Credit & Covenant Risk Analysts (buy-side & commercial banking): cross-check Item 7 and debt footnotes across multi-year 10-K filings to confirm whether facilities retired, amended, or moved between subsidiaries.",
          "M&A & Corporate Development Diligence Teams: trace indirect equity stakes, expense allocations, and joint-venture terms across separate filings across 2-hop and 3-hop paths (28.3% Kaya 3-hop Recall@6 vs 13.2% Vector / 18.9% Hybrid).",
          "Equity Research Copilots (MCP): integrate read-only OpenCypher and path tracing into internal analyst tools (`kaya.mcp_server`) where ungrounded LLM answers fail compliance review.",
        ],
      },
      {
        heading: "Commercial Deployment vs Incumbent Platforms",
        paragraphs: [
          "Institutional terminals and enterprise financial search suites (AlphaSense, Hebbia, Capital IQ) cost $1,000 to $3,000 per analyst seat monthly. Kaya ships MIT self-hosted core and deploys into a Team or Enterprise VPC with audit provenance packets and zero unverified claims.",
        ],
      },
    ],
  },
  {
    id: "hydradb-notes",
    label: "HydraDB Field Notes",
    subtitle: "Bugs found integrating HydraDB 0.5.0 and SelfGraph on SEC 10-K filings.",
    blocks: [
      {
        heading: "Verified Findings in kaya_v2",
        bullets: [
          "Fuzzy resolver collapse on boilerplate: SEC 10-Ks repeat generic strings such as 'the Company' and 'Corporation'. Moving to namespace kaya_v2 with resolver='exact' and BAAI/bge-small-en-v1.5 entity vectors fixed cross-company hub collapse.",
          "Dual-seed PPR: combining seeds='embeddings' with seeds='synonyms' and budget_tokens=5500 kept exact tickers (INTC, NVDA, GS, JPM) reachable alongside multi-hop paraphrases.",
          "PathStep endpoints: selfgraph PathStep stores endpoints on step.relation.from_entity and step.relation.to_entity rather than top-level attributes.",
          "Prompt ordering: placing VERIFIED 10-K SOURCES before compact HYDRADB GRAPH PATHS prevents long path lines from crowding out footnote numbers.",
        ],
      },
    ],
  },
  {
    id: "api-mcp",
    label: "API & MCP Reference",
    subtitle: "HTTP endpoints, read-only Cypher validation, and FastMCP stdio server.",
    blocks: [
      {
        heading: "HTTP Endpoints (127.0.0.1:8000)",
        code: `GET  /api/health       # HydraDB readiness, namespace, node/relation counts
GET  /api/examples     # FinReflectKG-MultiHopQA test questions & gold sources
POST /api/query        # Run Kaya vs Vector RAG concurrently (mode: compare|kaya|vector)
GET  /api/benchmarks   # eval/results/benchmark.json + baselines
GET  /api/corpus       # Filter 10-K chunks by ticker/year + ontology tags
POST /api/cypher       # Guarded read-only OpenCypher via kaya/guard.py`,
      },
      {
        heading: "Claude Desktop / Cursor MCP Config",
        paragraphs: [
          "All Cypher inputs sent via /api/cypher or the MCP cypher tool pass through kaya/guard.py before touching HydraDB. CREATE, MERGE, DELETE, SET, DROP, REMOVE, and semicolon multi-statements are blocked before execution.",
        ],
        code: `{
  "mcpServers": {
    "kaya": {
      "command": "python",
      "args": ["-m", "kaya.mcp_server"]
    }
  }
}`,
      },
    ],
  },
];

export function DocsPage() {
  const [activeId, setActiveId] = useState<string>(DOC_SECTIONS[0].id);
  const current = DOC_SECTIONS.find((d) => d.id === activeId) ?? DOC_SECTIONS[0];

  return (
    <div className="container page-section">
      <div style={{ marginBottom: "var(--space-xl)" }}>
        <h1>Kaya Documentation</h1>
        <p className="lead" style={{ marginTop: "var(--space-xs)" }}>
          Architecture, reproducible benchmark methodology, engineering decision log, MCP setup, and go-to-market plan.
        </p>
      </div>

      <div className="docs-layout">
        <aside className="v-card" style={{ padding: "var(--space-md)" }}>
          <div className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)", marginBottom: "var(--space-sm)" }}>
            SECTIONS
          </div>
          <nav style={{ display: "flex", flexDirection: "column", gap: "var(--space-xs)" }} aria-label="Documentation sections">
            {DOC_SECTIONS.map((sec) => (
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
              Open Workbench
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
