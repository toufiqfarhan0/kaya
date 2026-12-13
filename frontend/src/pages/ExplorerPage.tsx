import { FormEvent, useEffect, useState } from "react";
import { fetchCorpus, runCypher } from "../api";

interface CorpusChunk {
  source_id: string;
  source_file: string;
  ticker: string;
  fiscal_year: number;
  page_id: string;
  chunk_id: string;
  text: string;
}

function cleanChunkPreview(raw: string): string {
  return raw
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\|+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function ExplorerPage() {
  const [corpus, setCorpus] = useState<Record<string, unknown> | null>(null);
  const [ticker, setTicker] = useState<string>("");
  const [year, setYear] = useState<string>("");
  const [cypher, setCypher] = useState<string>(
    "MATCH (n:Entity {ns: 'kaya_v2'}) RETURN n.id AS id, n.name AS name, n.type AS type LIMIT 15"
  );
  const [cypherRes, setCypherRes] = useState<{ columns: string[]; rows: unknown[][] } | null>(null);
  const [cypherErr, setCypherErr] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    fetchCorpus(ticker || undefined, year ? Number(year) : undefined)
      .then((d) => setCorpus(d))
      .catch(() => {});
  }, [ticker, year]);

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

  const tickers = (corpus?.tickers as string[]) ?? [];
  const years = (corpus?.years as number[]) ?? [];
  const chunks = (corpus?.chunks as CorpusChunk[]) ?? [];
  const schema = (corpus?.schema as { entities: string[]; relations: string[] }) ?? { entities: [], relations: [] };

  return (
    <div className="container page-section">
      <div style={{ marginBottom: "var(--space-xl)" }}>
        <h1>Corpus &amp; HydraDB Explorer</h1>
        <p className="lead" style={{ marginTop: "var(--space-xs)" }}>
          Browse the {String(corpus?.total_filings ?? 157)} S&amp;P 100 10-K filings, inspect the SelfGraph schema, or run read-only OpenCypher queries.
        </p>
      </div>

      {/* Schema & MCP surface */}
      <div className="two-col" style={{ marginBottom: "var(--space-xl)" }}>
        <section className="v-card ticks">
          <h3 style={{ marginBottom: "var(--space-sm)" }}>SelfGraph Financial Ontology</h3>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-xs)", marginBottom: "var(--space-md)" }}>
            {schema.entities.map((e) => (
              <span key={e} className="tag tag--found mono">{e}</span>
            ))}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-xs)" }}>
            {schema.relations.map((r) => (
              <span key={r} className="tag mono">{r}</span>
            ))}
          </div>
        </section>

        <section className="v-card">
          <h3 style={{ marginBottom: "var(--space-sm)" }}>MCP Server Endpoint</h3>
          <p style={{ fontSize: "var(--text-sm)", color: "var(--color-ink-2)", marginBottom: "var(--space-sm)" }}>
            Connect Claude Desktop or Cursor directly to HydraDB via Kaya&apos;s read-only guarded MCP server:
          </p>
          <pre className="v-well mono" style={{ fontSize: "var(--text-xs)", overflowX: "auto", margin: 0 }}>
{`{
  "mcpServers": {
    "kaya": {
      "command": "python",
      "args": ["-m", "kaya.mcp_server"]
    }
  }
}`}
          </pre>
        </section>
      </div>

      {/* Read-only Cypher console */}
      <section className="v-card ticks" style={{ marginBottom: "var(--space-xl)" }}>
        <h2 style={{ marginBottom: "var(--space-xs)" }}>Read-only HydraDB Cypher</h2>
        <p style={{ fontSize: "var(--text-sm)", color: "var(--color-muted)", marginBottom: "var(--space-md)" }}>
          Guarded by <code className="mono">kaya/guard.py</code> (mutations and multi-statement queries are rejected before execution).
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

      {/* 10-K Chunks filter */}
      <section className="v-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "var(--space-md)", marginBottom: "var(--space-md)" }}>
          <h2>
            Ingested 10-K Filing Chunks (showing {Math.min(12, chunks.length)} of{" "}
            {ticker || year ? chunks.length : String(corpus?.total_chunks ?? chunks.length)})
          </h2>
          <div style={{ display: "flex", gap: "var(--space-sm)", flexWrap: "wrap" }}>
            <select
              id="filter-ticker"
              name="ticker"
              className="v-select"
              style={{ width: "auto" }}
              value={ticker}
              onChange={(e) => setTicker(e.target.value)}
              aria-label="Filter by company ticker"
            >
              <option value="">All tickers ({tickers.length})</option>
              {tickers.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
            <select
              id="filter-year"
              name="year"
              className="v-select"
              style={{ width: "auto" }}
              value={year}
              onChange={(e) => setYear(e.target.value)}
              aria-label="Filter by fiscal year"
            >
              <option value="">All years</option>
              {years.map((y) => (
                <option key={y} value={String(y)}>FY{y}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="two-col">
          {chunks.slice(0, 12).map((c) => {
            const preview = cleanChunkPreview(c.text);
            return (
              <article key={c.source_id} className="v-well">
                <div style={{ display: "flex", justifyContent: "space-between", gap: "var(--space-xs)", marginBottom: "var(--space-xs)" }}>
                  <strong className="mono" style={{ fontSize: "var(--text-xs)" }}>{c.source_file}</strong>
                  <span className="tag">{c.page_id}, FY{c.fiscal_year}</span>
                </div>
                <p style={{ fontSize: "var(--text-sm)", color: "var(--color-ink-2)" }}>
                  {preview.length > 240 ? `${preview.slice(0, 240)}…` : preview}
                </p>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
