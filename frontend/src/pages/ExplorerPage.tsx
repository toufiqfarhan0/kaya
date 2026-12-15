import { FormEvent, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  CorpusChunkItem,
  fetchCorpus,
  fetchPortfolio,
  ingestFile,
  ingestText,
  IngestResponse,
  PortfolioIssuer,
  runCypher,
} from "../api";
import { MarkdownContent } from "../components/MarkdownContent";

const ENTITY_LABELS: Record<string, string> = {
  ORG: "Public Issuer / Corp",
  ORG_REG: "Regulator / Agency",
  COMP: "Subsidiary / JV",
  PERSON: "Executive / Officer",
  SEGMENT: "Business Segment",
  FIN_INST: "Debt / Instrument",
  FIN_METRIC: "Financial KPI",
  RISK_FACTOR: "Risk Disclosure",
  PRODUCT: "Product / Platform",
  GPE: "Jurisdiction",
};

const SAMPLE_FILING_TEXT = `### Intel Corporation — FY2025 Credit Facility Update

Effective February 10, 2025, Intel Corporation replaced its 2022 $5.0 billion 5-year revolving credit agreement with an amended $7.0 billion senior unsecured sustainability-linked revolving credit facility maturing in February 2030. Under the updated agreement, commitment fees are tied to domestic foundry capex milestones and Intel Foundry operating margin targets.`;

export function ExplorerPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get("tab") || "portfolio";
  const [tab, setTab] = useState<"portfolio" | "filings" | "ingest" | "console">(
    initialTab === "filings" || initialTab === "ingest" || initialTab === "console" ? initialTab : "portfolio"
  );

  // Portfolio state
  const [issuers, setIssuers] = useState<PortfolioIssuer[]>([]);
  const [portErr, setPortErr] = useState<string | null>(null);
  const [selectedIssuer, setSelectedIssuer] = useState<string>("");

  // Corpus search + pagination state
  const [corpusMeta, setCorpusMeta] = useState<{ total_filings: number; total_chunks: number; total_filtered: number; tickers: string[]; years: number[]; schema: { entities: string[]; relations: string[] } }>({
    total_filings: 0,
    total_chunks: 0,
    total_filtered: 0,
    tickers: [],
    years: [],
    schema: { entities: [], relations: [] },
  });
  const [chunks, setChunks] = useState<CorpusChunkItem[]>([]);
  const [ticker, setTicker] = useState<string>("");
  const [year, setYear] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [offset, setOffset] = useState<number>(0);
  const [corpusErr, setCorpusErr] = useState<string | null>(null);

  // Live Ingest state
  const [ingTicker, setIngTicker] = useState("INTC");
  const [ingYear, setIngYear] = useState(2025);
  const [ingTitle, setIngTitle] = useState("FY2025 Credit Facility Update");
  const [ingText, setIngText] = useState(SAMPLE_FILING_TEXT);
  const [ingFile, setIngFile] = useState<File | null>(null);
  const [ingLoading, setIngLoading] = useState(false);
  const [ingError, setIngError] = useState<string | null>(null);
  const [ingResult, setIngResult] = useState<IngestResponse | null>(null);

  // Developer Cypher state
  const [cypher, setCypher] = useState<string>(
    "MATCH (n:Entity {ns: 'kaya_v2'}) RETURN n.id AS id, n.name AS name, n.type AS type LIMIT 15"
  );
  const [cypherRes, setCypherRes] = useState<{ columns: string[]; rows: unknown[][] } | null>(null);
  const [cypherErr, setCypherErr] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const loadPortfolio = () => {
    fetchPortfolio()
      .then((d) => {
        setIssuers(d.issuers);
        setPortErr(null);
      })
      .catch((err) => setPortErr(err instanceof Error ? err.message : "Failed to load portfolio"));
  };

  useEffect(() => {
    loadPortfolio();
  }, []);

  useEffect(() => {
    const tParam = searchParams.get("tab");
    if (tParam === "portfolio" || tParam === "filings" || tParam === "ingest" || tParam === "console") {
      setTab(tParam);
    }
  }, [searchParams]);

  useEffect(() => {
    fetchCorpus(ticker || undefined, year ? Number(year) : undefined, searchQuery, offset, 18)
      .then((d) => {
        setCorpusMeta({
          total_filings: d.total_filings,
          total_chunks: d.total_chunks,
          total_filtered: d.total_filtered,
          tickers: d.tickers,
          years: d.years,
          schema: d.schema,
        });
        setChunks(d.chunks);
        setCorpusErr(null);
      })
      .catch((err) => setCorpusErr(err instanceof Error ? err.message : "Failed to load filings"));
  }, [ticker, year, searchQuery, offset]);

  function switchTab(next: "portfolio" | "filings" | "ingest" | "console") {
    setTab(next);
    setSearchParams({ tab: next }, { replace: true });
  }

  async function handleIngestSubmit(e: FormEvent) {
    e.preventDefault();
    setIngLoading(true);
    setIngError(null);
    setIngResult(null);
    try {
      const res = ingFile
        ? await ingestFile(ingFile, ingTicker, ingYear)
        : await ingestText({ ticker: ingTicker, fiscal_year: ingYear, title: ingTitle, text: ingText });
      setIngResult(res);
      loadPortfolio();
    } catch (err) {
      setIngError(err instanceof Error ? err.message : "Live ingestion failed");
    } finally {
      setIngLoading(false);
    }
  }

  async function handleCypher(e: FormEvent) {
    e.preventDefault();
    setRunning(true);
    setCypherErr(null);
    try {
      const res = await runCypher(cypher);
      setCypherRes(res);
    } catch (err) {
      setCypherErr(err instanceof Error ? err.message : "Cypher error");
      setCypherRes(null);
    } finally {
      setRunning(false);
    }
  }

  const shownIssuers = selectedIssuer ? issuers.filter((i) => i.ticker === selectedIssuer) : issuers;

  return (
    <div className="container page-section">
      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "var(--space-md)", marginBottom: "var(--space-xl)" }}>
        <div>
          <h1>Portfolios, Filings &amp; Live Ingest</h1>
          <p className="lead" style={{ marginTop: "var(--space-xs)" }}>
            Inspect issuer filing timelines, superseded risk alerts across {corpusMeta.total_filings || "S&P 100"} SEC filings, or upload a new 10-K/PDF right into the live graph.
          </p>
        </div>
        <div style={{ display: "flex", gap: "var(--space-xs)", flexWrap: "wrap" }} role="tablist" aria-label="Explorer sections">
          {(
            [
              ["portfolio", "Issuer Portfolios"],
              ["filings", `Filing Browser (${corpusMeta.total_chunks || "…"})`],
              ["ingest", "Live Ingest (PDF / Text)"],
              ["console", "Developer Cypher & MCP"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`v-pill ${tab === id ? "v-pill--active" : ""}`}
              onClick={() => switchTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: ISSUER PORTFOLIOS & SUPERSEDED RISK MONITOR */}
      {tab === "portfolio" && (
        <section>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "var(--space-md)", marginBottom: "var(--space-lg)", minHeight: "48px" }}>
            <h2>Tracked Issuers &amp; Temporal Contradictions ({issuers.length})</h2>
            <select
              className="v-select"
              style={{ width: "auto", minWidth: "220px" }}
              value={selectedIssuer}
              onChange={(e) => setSelectedIssuer(e.target.value)}
              aria-label="Filter issuers"
            >
              <option value="">All tracked issuers ({issuers.length})</option>
              {issuers.map((iss) => (
                <option key={iss.ticker} value={iss.ticker}>
                  {iss.ticker} ({iss.retired_disclosures.length} retired)
                </option>
              ))}
            </select>
          </div>
          {portErr && <p style={{ color: "var(--color-error)", marginBottom: "var(--space-md)" }}>{portErr}</p>}

          <div className="two-col" style={{ minHeight: issuers.length === 0 && !portErr ? "960px" : undefined }}>
            {issuers.length === 0 && !portErr && (
              Array.from({ length: 6 }).map((_, idx) => (
                <div key={`skel-${idx}`} className="v-card" style={{ minHeight: "176px", opacity: 0.45 }} aria-hidden="true" />
              ))
            )}
            {shownIssuers.slice(0, 24).map((iss) => (
              <article key={iss.ticker} className="v-card ticks">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "var(--space-xs)", marginBottom: "var(--space-sm)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "var(--space-sm)" }}>
                    <h3>{iss.ticker}</h3>
                    {iss.uploaded_count > 0 && <span className="tag tag--found">+{iss.uploaded_count} uploaded</span>}
                  </div>
                  <span className={`tag ${iss.retired_disclosures.length > 0 ? "tag--retired" : "tag"}`}>
                    {iss.retired_disclosures.length} superseded links
                  </span>
                </div>

                <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-xs)", marginBottom: "var(--space-md)" }}>
                  {iss.fiscal_years.map((fy) => (
                    <span key={fy} className="tag mono">FY{fy}</span>
                  ))}
                  <span className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)", alignSelf: "center" }}>
                    {iss.filings.length} filings · {iss.chunk_count} sections
                  </span>
                </div>

                {iss.retired_disclosures.length > 0 && (
                  <div style={{ marginBottom: "var(--space-md)" }}>
                    <strong style={{ fontSize: "var(--text-xs)", color: "var(--color-error)" }}>Superseded / Retired Disclosures</strong>
                    <div style={{ display: "flex", flexDirection: "column", gap: "4px", marginTop: "4px" }}>
                      {iss.retired_disclosures.slice(0, 3).map((rel, i) => (
                        <div key={i} className="v-well mono" style={{ padding: "6px 8px", fontSize: "var(--text-xs)" }}>
                          {rel.from_entity.split(":").slice(-1)[0]} -[{rel.relation}]-&gt; {rel.to_entity.split(":").slice(-1)[0]}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div style={{ display: "flex", gap: "var(--space-xs)", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() =>
                      navigate(
                        `/workbench?mode=temporal&autorun=1&q=${encodeURIComponent(
                          `How did ${iss.ticker} operating segments, debt facilities, or risk disclosures change between FY2022 and FY2024?`
                        )}`
                      )
                    }
                  >
                    Run Temporal Audit
                  </button>
                  <button
                    type="button"
                    className="btn btn--sm btn--line"
                    onClick={() => {
                      setTicker(iss.ticker);
                      setOffset(0);
                      switchTab("filings");
                    }}
                  >
                    View Filings
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* TAB 2: ALL FILINGS SEARCH + PAGINATION */}
      {tab === "filings" && (
        <section className="v-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "var(--space-md)", marginBottom: "var(--space-md)" }}>
            <h2>
              SEC 10-K Sections ({corpusMeta.total_filtered === 0 ? 0 : offset + 1}–{Math.min(offset + chunks.length, corpusMeta.total_filtered)} of {corpusMeta.total_filtered})
            </h2>
            <div style={{ display: "flex", gap: "var(--space-sm)", flexWrap: "wrap" }}>
              <input
                type="search"
                className="v-select"
                style={{ width: "220px" }}
                placeholder="Search filing text or file..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setOffset(0);
                }}
                aria-label="Search filing chunks"
              />
              <select
                id="filter-ticker"
                name="ticker"
                className="v-select"
                style={{ width: "auto" }}
                value={ticker}
                onChange={(e) => {
                  setTicker(e.target.value);
                  setOffset(0);
                }}
                aria-label="Filter by company ticker"
              >
                <option value="">All tickers ({corpusMeta.tickers.length})</option>
                {corpusMeta.tickers.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
              <select
                id="filter-year"
                name="year"
                className="v-select"
                style={{ width: "auto" }}
                value={year}
                onChange={(e) => {
                  setYear(e.target.value);
                  setOffset(0);
                }}
                aria-label="Filter by fiscal year"
              >
                <option value="">All years</option>
                {corpusMeta.years.map((y) => (
                  <option key={y} value={String(y)}>FY{y}</option>
                ))}
              </select>
            </div>
          </div>

          {corpusErr && <p style={{ color: "var(--color-error)", marginBottom: "var(--space-md)" }}>{corpusErr}</p>}

          <div className="two-col">
            {chunks.map((c) => (
              <article key={c.source_id} className="v-well" style={{ overflow: "hidden" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: "var(--space-xs)", marginBottom: "var(--space-xs)", flexWrap: "wrap" }}>
                  <strong className="mono" style={{ fontSize: "var(--text-xs)" }}>{c.source_file}</strong>
                  <div style={{ display: "flex", gap: "4px" }}>
                    {c.uploaded && <span className="tag tag--found">Uploaded</span>}
                    <span className="tag">{c.page_id}, FY{c.fiscal_year}</span>
                  </div>
                </div>
                <MarkdownContent text={c.text.length > 720 ? `${c.text.slice(0, 720)}…` : c.text} />
              </article>
            ))}
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "var(--space-lg)" }}>
            <button
              type="button"
              className="btn btn--sm btn--line"
              disabled={offset === 0}
              onClick={() => setOffset((o) => Math.max(0, o - 18))}
            >
              ← Previous
            </button>
            <span className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)" }}>
              Page {Math.floor(offset / 18) + 1} of {Math.max(1, Math.ceil(corpusMeta.total_filtered / 18))}
            </span>
            <button
              type="button"
              className="btn btn--sm btn--line"
              disabled={offset + 18 >= corpusMeta.total_filtered}
              onClick={() => setOffset((o) => o + 18)}
            >
              Next →
            </button>
          </div>
        </section>
      )}

      {/* TAB 3: LIVE FILING UPLOAD & GRAPH INGEST */}
      {tab === "ingest" && (
        <section className="two-col">
          <form onSubmit={handleIngestSubmit} className="v-card ticks">
            <h2 style={{ marginBottom: "var(--space-xs)" }}>Ingest New Filing Into HydraDB</h2>
            <p style={{ fontSize: "var(--text-sm)", color: "var(--color-muted)", marginBottom: "var(--space-md)" }}>
              Upload a PDF/TXT/MD filing or paste a new 10-K/8-K disclosure. SelfGraph extracts typed entities &amp; relations, detects contradictions against earlier fiscal years, and indexes the document immediately for querying.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--space-sm)", marginBottom: "var(--space-sm)" }}>
              <label style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)" }}>
                Ticker
                <input
                  type="text"
                  className="v-select"
                  value={ingTicker}
                  onChange={(e) => setIngTicker(e.target.value.toUpperCase())}
                  required
                />
              </label>
              <label style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)" }}>
                Fiscal Year
                <input
                  type="number"
                  min={2015}
                  max={2030}
                  className="v-select"
                  value={ingYear}
                  onChange={(e) => setIngYear(Number(e.target.value))}
                  required
                />
              </label>
            </div>
            <label style={{ display: "block", fontSize: "var(--text-xs)", color: "var(--color-muted)", marginBottom: "var(--space-sm)" }}>
              Upload PDF / TXT / Markdown (optional — overrides text box)
              <input
                type="file"
                accept=".pdf,.txt,.md"
                className="v-select"
                onChange={(e) => setIngFile(e.target.files?.[0] || null)}
              />
            </label>
            {!ingFile && (
              <>
                <label style={{ display: "block", fontSize: "var(--text-xs)", color: "var(--color-muted)", marginBottom: "var(--space-sm)" }}>
                  Document Title
                  <input
                    type="text"
                    className="v-select"
                    value={ingTitle}
                    onChange={(e) => setIngTitle(e.target.value)}
                  />
                </label>
                <label style={{ display: "block", fontSize: "var(--text-xs)", color: "var(--color-muted)", marginBottom: "var(--space-md)" }}>
                  Filing Text / Disclosure Excerpt
                  <textarea
                    className="v-textarea"
                    value={ingText}
                    onChange={(e) => setIngText(e.target.value)}
                    rows={6}
                  />
                </label>
              </>
            )}
            <div style={{ display: "flex", gap: "var(--space-sm)", alignItems: "center" }}>
              <button type="submit" className="btn" disabled={ingLoading}>
                {ingLoading ? "Extracting & Writing to HydraDB..." : "Ingest into Live Graph"}
              </button>
              {ingFile && (
                <button type="button" className="v-pill" onClick={() => setIngFile(null)}>
                  Clear file
                </button>
              )}
            </div>
            {ingError && <p style={{ color: "var(--color-error)", marginTop: "var(--space-sm)", fontSize: "var(--text-sm)" }}>{ingError}</p>}
          </form>

          <section className="v-card">
            <h3 style={{ marginBottom: "var(--space-sm)" }}>Live Extraction &amp; Supersession Result</h3>
            {!ingResult ? (
              <p style={{ color: "var(--color-muted)", fontSize: "var(--text-sm)" }}>
                Submit a filing on the left to watch SelfGraph write dated entities and temporal edges directly into HydraDB 0.5.0.
              </p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-md)" }}>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-xs)" }}>
                  <span className="tag tag--found mono">+{ingResult.chunks_added} chunks</span>
                  <span className="tag tag--found mono">+{ingResult.entities_extracted} entities</span>
                  <span className="tag tag--found mono">+{ingResult.relations_extracted} relations</span>
                  <span className="tag tag--retired mono">{ingResult.superseded_edges.length} superseded matches</span>
                </div>
                {ingResult.edges.length > 0 && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                    <strong style={{ fontSize: "var(--text-xs)" }}>Extracted Graph Triples</strong>
                    {ingResult.edges.slice(0, 8).map((ed, i) => (
                      <div key={i} className="v-well mono" style={{ padding: "6px 8px", fontSize: "var(--text-xs)" }}>
                        {ed.from} -[{ed.type}]-&gt; {ed.to} ({ed.event_time.slice(0, 10)})
                      </div>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() =>
                    navigate(
                      `/workbench?mode=kaya&autorun=1&q=${encodeURIComponent(
                        `Summarize ${ingTicker} disclosures in FY${ingYear} including any updated credit facilities or risk changes.`
                      )}`
                    )
                  }
                >
                  Query {ingTicker} FY{ingYear} in Terminal →
                </button>
              </div>
            )}
          </section>
        </section>
      )}

      {/* TAB 4: DEVELOPER CYPHER & MCP CONSOLE */}
      {tab === "console" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-xl)" }}>
          <div className="two-col">
            <section className="v-card ticks">
              <h3 style={{ marginBottom: "var(--space-sm)" }}>Financial Knowledge Graph Schema</h3>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-xs)", marginBottom: "var(--space-md)" }}>
                {corpusMeta.schema.entities.map((e) => (
                  <span key={e} className="tag tag--found mono" title={ENTITY_LABELS[e] || e}>
                    {e}: {ENTITY_LABELS[e] || e}
                  </span>
                ))}
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-xs)" }}>
                {corpusMeta.schema.relations.map((r) => (
                  <span key={r} className="tag mono">{r}</span>
                ))}
              </div>
            </section>

            <section className="v-card">
              <h3 style={{ marginBottom: "var(--space-sm)" }}>MCP Agent Integration</h3>
              <p style={{ fontSize: "var(--text-sm)", color: "var(--color-ink-2)", marginBottom: "var(--space-sm)" }}>
                Expose `health`, `schema`, `list_portfolio`, `check_answerable`, `trace_question`, and read-only `cypher` to Claude Desktop or Cursor:
              </p>
              <pre className="v-well mono" style={{ fontSize: "var(--text-xs)", overflowX: "auto", margin: 0 }}>
{`{
  "mcpServers": {
    "kaya": {
      "command": "uv",
      "args": ["run", "--directory", "/path/to/kaya", "python", "-m", "kaya.mcp_server"]
    }
  }
}`}
              </pre>
            </section>
          </div>

          <section className="v-card ticks">
            <h2 style={{ marginBottom: "var(--space-xs)" }}>Read-Only HydraDB OpenCypher</h2>
            <p style={{ fontSize: "var(--text-sm)", color: "var(--color-muted)", marginBottom: "var(--space-md)" }}>
              All mutations (`DELETE`, `MERGE`, `CREATE`, `SET`, multi-statement injections) are blocked before hitting HydraDB.
            </p>
            <form onSubmit={handleCypher}>
              <textarea
                id="cypher-query"
                name="cypher_query"
                className="v-textarea mono"
                style={{ fontSize: "var(--text-sm)" }}
                value={cypher}
                onChange={(e) => setCypher(e.target.value)}
                aria-label="OpenCypher read query"
              />
              <div style={{ marginTop: "var(--space-md)", display: "flex", gap: "var(--space-sm)", flexWrap: "wrap", alignItems: "center" }}>
                <button type="submit" className="btn btn--sm" disabled={running}>
                  {running ? "Running..." : "Execute read query"}
                </button>
                <button
                  type="button"
                  className="v-pill"
                  onClick={() => setCypher("MATCH (s:Source {ns: 'kaya_v2'}) RETURN s.id AS id, s.source_id AS source_id LIMIT 15")}
                >
                  List sources
                </button>
                <button
                  type="button"
                  className="v-pill"
                  onClick={() => setCypher("MATCH (a:Entity {ns: 'kaya_v2'})-[r:OPERATES]->(b:Entity {ns: 'kaya_v2'}) WHERE r.is_current = false RETURN a.sid AS src, r.etype AS rel, b.sid AS dst LIMIT 10")}
                >
                  Retired OPERATES edges
                </button>
                <button
                  type="button"
                  className="v-pill"
                  onClick={() => setCypher("MATCH (n:Entity) DELETE n")}
                >
                  Test mutation guard
                </button>
              </div>
            </form>

            {cypherErr && (
              <div className="v-well" style={{ marginTop: "var(--space-md)", borderColor: "var(--color-error)" }}>
                <strong style={{ color: "var(--color-error)" }}>Blocked / Error: </strong>
                <span className="mono" style={{ fontSize: "var(--text-xs)" }}>{cypherErr}</span>
              </div>
            )}

            {cypherRes && (
              <div style={{ marginTop: "var(--space-md)", overflowX: "auto" }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      {cypherRes.columns.map((c) => (
                        <th key={c} className="mono">{c}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {cypherRes.rows.map((row, idx) => (
                      <tr key={idx}>
                        {row.map((val, cIdx) => (
                          <td key={cIdx} className="mono" style={{ fontSize: "var(--text-xs)" }}>
                            {typeof val === "object" ? JSON.stringify(val) : String(val ?? "")}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
