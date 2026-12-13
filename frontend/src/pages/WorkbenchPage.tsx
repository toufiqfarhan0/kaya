import { FormEvent, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ExampleQuestion, fetchExamples, QueryResult, runQuery } from "../api";
import { EvidenceGraph } from "../components/EvidenceGraph";

const AS_OF_OPTIONS = [
  { label: "Current (FY2024)", value: "" },
  { label: "As of FY2023", value: "2023-12-31T23:59:59Z" },
  { label: "As of FY2022", value: "2022-12-31T23:59:59Z" },
];

function cleanSourcePreview(raw: string): string {
  return raw
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*$/gm, " ")
    .replace(/-{5,}/g, " ")
    .replace(/\|+/g, " · ")
    .replace(/\s+/g, " ")
    .trim();
}

function renderInlineParts(text: string) {
  const normalized = text.replace(/\$\(([^$]+)\)\$/g, "($1)").replace(/\$([^$\n]+)\$/g, "$1");
  const parts = normalized.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`)/g);
  return parts.map((part, j) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={j}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return <em key={j}>{part.slice(1, -1)}</em>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={j} className="mono" style={{ fontSize: "0.9em" }}>
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={j}>{part.replace(/\*\*/g, "")}</span>;
  });
}

function renderFormattedText(text: string) {
  return text.split("\n").map((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) return <br key={i} />;
    if (/^-{3,}$/.test(trimmed)) {
      return <hr key={i} style={{ border: 0, borderTop: "1px solid var(--color-rule)", marginBlock: "0.75rem" }} />;
    }
    const hMatch = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (hMatch) {
      return (
        <strong
          key={i}
          style={{
            display: "block",
            marginTop: "0.75rem",
            marginBottom: "0.35rem",
            color: "var(--color-ink)",
            fontWeight: 500,
          }}
        >
          {renderInlineParts(hMatch[2])}
        </strong>
      );
    }
    const cleaned = trimmed.startsWith("* ") ? `- ${trimmed.slice(2)}` : line;
    return (
      <span key={i} style={{ display: "block", marginBottom: "0.35rem" }}>
        {renderInlineParts(cleaned)}
      </span>
    );
  });
}

export function WorkbenchPage() {
  const [searchParams] = useSearchParams();
  const [examples, setExamples] = useState<ExampleQuestion[]>([]);
  const [selectedExample, setSelectedExample] = useState<ExampleQuestion | null>(null);
  const [question, setQuestion] = useState(
    () =>
      searchParams.get("q") ||
      "Based on the segment disclosures and term definitions in their 2024 10-K filings, how do Intel and NVIDIA differ in the treatment of stock-based compensation expenses within their 'All Other' categories, and what does this reveal about their corporate expense allocation practices?"
  );
  const [asOf, setAsOf] = useState<string>(() => {
    const p = searchParams.get("as_of") || "";
    if (p && !p.includes("T")) return `${p}T23:59:59Z`;
    return p;
  });
  const [mode, setMode] = useState<"compare" | "kaya">(() =>
    searchParams.get("mode") === "kaya" ? "kaya" : "compare"
  );
  const [expandedSources, setExpandedSources] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<QueryResult | null>(null);

  useEffect(() => {
    fetchExamples(8)
      .then((d) => {
        setExamples(d.examples);
        if (d.examples.length > 0 && !searchParams.get("q")) {
          setSelectedExample(d.examples[0]);
          setQuestion(d.examples[0].question);
        }
      })
      .catch(() => {});
  }, [searchParams]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!question.trim()) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await runQuery(question.trim(), asOf || null, mode);
      setResult(res);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : "Query failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="container page-section">
      <div style={{ marginBottom: "var(--space-xl)" }}>
        <h1>10-K Graph Workbench</h1>
        <p className="lead" style={{ marginTop: "var(--space-xs)" }}>
          Run the same question through Kaya (SelfGraph + HydraDB) and Vector RAG on the exact same 10-K chunks and Gemini LLM.
        </p>
      </div>

      {/* Query controls */}
      <form onSubmit={handleSubmit} className="v-card ticks" style={{ marginBottom: "var(--space-xl)" }}>
        <label htmlFor="wb-question" style={{ display: "block", fontWeight: 400, marginBottom: "var(--space-xs)" }}>
          Analyst question
        </label>
        <textarea
          id="wb-question"
          name="question"
          className="v-textarea"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask a multi-hop or cross-year SEC 10-K question..."
        />

        <div style={{ marginTop: "var(--space-md)", display: "flex", flexWrap: "wrap", gap: "var(--space-xs)" }}>
          {examples.map((ex) => (
            <button
              key={ex.question_id}
              type="button"
              className={`v-pill ${selectedExample?.question_id === ex.question_id ? "v-pill--active" : ""}`}
              onClick={() => {
                setSelectedExample(ex);
                setQuestion(ex.question);
              }}
            >
              <span>{ex.tickers.join(" / ") || `Q#${ex.question_id}`}</span>
              <span className="mono" style={{ fontSize: "var(--text-xs)", opacity: 0.78 }}>
                {ex.years.length > 0 ? `${ex.years[0]}–${ex.years[ex.years.length - 1]}` : `${ex.hop_count}h`}
              </span>
              <span className="mono" style={{ fontSize: "var(--text-xs)", opacity: 0.78 }}>
                {ex.hop_count}-hop
              </span>
            </button>
          ))}
        </div>

        <div style={{ marginTop: "var(--space-md)", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "var(--space-md)" }}>
          <div style={{ display: "flex", gap: "var(--space-xs)", flexWrap: "wrap" }} role="group" aria-label="Temporal snapshot selector">
            {AS_OF_OPTIONS.map((opt) => (
              <button
                key={opt.label}
                type="button"
                className={`v-pill ${asOf === opt.value ? "v-pill--active" : ""}`}
                onClick={() => setAsOf(opt.value)}
              >
                {opt.label}
              </button>
            ))}
            <button
              type="button"
              className={`v-pill ${mode === "kaya" ? "v-pill--active" : ""}`}
              onClick={() => setMode((m) => (m === "compare" ? "kaya" : "compare"))}
            >
              {mode === "compare" ? "Mode: Compare both" : "Mode: Kaya only"}
            </button>
          </div>

          <button type="submit" className="btn" disabled={loading}>
            {loading ? "Tracing HydraDB + Vector RAG..." : mode === "compare" ? "Compare Kaya vs Vector RAG" : "Run Kaya Graph"}
          </button>
        </div>

        {error && (
          <p style={{ marginTop: "var(--space-sm)", color: "var(--color-error)", fontSize: "var(--text-sm)" }}>
            {error}
          </p>
        )}
      </form>

      {/* Gold reference if selected from curated test questions */}
      {selectedExample && selectedExample.question === question && (
        <div className="v-well" style={{ marginBottom: "var(--space-xl)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "var(--space-sm)", marginBottom: "var(--space-xs)" }}>
            <strong>Gold reference answer ({selectedExample.document_relationship})</strong>
            <span className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)" }}>
              Pattern: {selectedExample.pattern}
            </span>
          </div>
          <p style={{ fontSize: "var(--text-sm)", color: "var(--color-ink-2)" }}>{selectedExample.gold_answer}</p>
        </div>
      )}

      {/* Results: Side-by-side comparison + Evidence Graph */}
      {result && (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-xl)" }}>
          <div className={result.vector_rag ? "two-col" : undefined}>
            {result.kaya && (
              <section className="v-card ticks" aria-label="Kaya Graph result">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "var(--space-xs)", marginBottom: "var(--space-sm)" }}>
                  <h3>Kaya (SelfGraph + HydraDB)</h3>
                  <span className="tag tag--found">{result.kaya.answerability}</span>
                </div>
                <div style={{ marginBottom: "var(--space-md)" }}>{renderFormattedText(result.kaya.answer)}</div>
                <div className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)", display: "flex", gap: "var(--space-md)", flexWrap: "wrap" }}>
                  <span>Retrieval: {result.kaya.retrieval_ms} ms</span>
                  <span>Total: {result.kaya.total_ms} ms</span>
                  <span>Cost: ${result.kaya.cost_usd.toFixed(5)}</span>
                  <span>Sources: {result.kaya.sources.length}</span>
                </div>
              </section>
            )}

            {result.vector_rag && (
              <section className="v-card" aria-label="Vector RAG baseline result">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "var(--space-xs)", marginBottom: "var(--space-sm)" }}>
                  <h3>Vector RAG (Baseline)</h3>
                  <span className="tag">bge-small top-6</span>
                </div>
                <div style={{ marginBottom: "var(--space-md)" }}>{renderFormattedText(result.vector_rag.answer)}</div>
                <div className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)", display: "flex", gap: "var(--space-md)", flexWrap: "wrap" }}>
                  <span>Retrieval: {result.vector_rag.retrieval_ms} ms</span>
                  <span>Total: {result.vector_rag.total_ms} ms</span>
                  <span>Cost: ${result.vector_rag.cost_usd.toFixed(5)}</span>
                  <span>Sources: {result.vector_rag.sources.length}</span>
                </div>
              </section>
            )}
          </div>

          {result.kaya && (
            <div className="split-work">
              <section className="v-card" aria-label="Evidence graph">
                <h3 style={{ marginBottom: "var(--space-xs)" }}>Traversed HydraDB subgraph</h3>
                <p style={{ fontSize: "var(--text-sm)", color: "var(--color-muted)", marginBottom: "var(--space-md)" }}>
                  Nodes and edges extracted by SelfGraph and walked during retrieval. Click any node to inspect its ID.
                </p>
                <EvidenceGraph
                  nodes={result.kaya.nodes}
                  edges={result.kaya.edges}
                  pathSteps={result.kaya.path_steps}
                />

                {result.kaya.path_steps.length > 0 && (
                  <div style={{ marginTop: "var(--space-md)" }}>
                    <strong style={{ fontSize: "var(--text-sm)" }}>Shortest path trace</strong>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-xs)", marginTop: "var(--space-xs)" }}>
                      {result.kaya.path_steps.map((s, i) => (
                        <span key={i} className="tag mono">
                          {s.from_id} -[{s.relation}]-&gt; {s.to_id}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </section>

              <section className="v-card" aria-label="Verified 10-K sources">
                <h3 style={{ marginBottom: "var(--space-md)" }}>Verified 10-K sources</h3>
                {result.kaya.sources.length === 0 ? (
                  <p style={{ color: "var(--color-muted)", fontSize: "var(--text-sm)" }}>
                    No grounded 10-K chunks returned for this query yet. Rephrase with a company ticker or fiscal year.
                  </p>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-md)" }}>
                    {result.kaya.sources.map((src) => {
                      const cleaned = cleanSourcePreview(src.text);
                      const isExpanded = Boolean(expandedSources[src.source_id]);
                      const display =
                        isExpanded || cleaned.length <= 280 ? cleaned : `${cleaned.slice(0, 280)}…`;
                      return (
                        <article
                          key={src.source_id}
                          className="v-well"
                          style={{ overflow: "hidden", overflowWrap: "anywhere" }}
                        >
                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: "var(--space-xs)",
                              marginBottom: "var(--space-xs)",
                              flexWrap: "wrap",
                            }}
                          >
                            <strong className="mono" style={{ fontSize: "var(--text-xs)" }}>
                              #{src.n} {src.source_file}
                            </strong>
                            <span className="tag">
                              {src.page_id}, FY{src.fiscal_year}
                            </span>
                          </div>
                          <p
                            style={{
                              fontSize: "var(--text-sm)",
                              color: "var(--color-ink-2)",
                              overflowWrap: "anywhere",
                              wordBreak: "break-word",
                            }}
                          >
                            {display}
                          </p>
                          {cleaned.length > 280 && (
                            <button
                              type="button"
                              className="v-pill"
                              style={{ marginTop: "var(--space-xs)", minHeight: "28px", fontSize: "var(--text-xs)" }}
                              onClick={() =>
                                setExpandedSources((prev) => ({
                                  ...prev,
                                  [src.source_id]: !prev[src.source_id],
                                }))
                              }
                            >
                              {isExpanded ? "Collapse excerpt" : "Read full excerpt"}
                            </button>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
