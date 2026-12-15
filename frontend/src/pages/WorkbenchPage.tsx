import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ExampleQuestion,
  fetchExamples,
  QueryResult,
  runQuery,
  runTemporalDiff,
  TemporalDiffResult,
} from "../api";
import { EvidenceGraph } from "../components/EvidenceGraph";
import { MarkdownContent } from "../components/MarkdownContent";

const AS_OF_OPTIONS = [
  { label: "Current (FY2024)", value: "" },
  { label: "As of FY2023", value: "2023-12-31T23:59:59Z" },
  { label: "As of FY2022", value: "2022-12-31T23:59:59Z" },
];

const EARLIER_OPTIONS = [
  { label: "FY2022 (2022-12-31)", value: "2022-12-31T23:59:59Z" },
  { label: "FY2023 (2023-12-31)", value: "2023-12-31T23:59:59Z" },
];

const LATER_OPTIONS = [
  { label: "Current (FY2024)", value: "" },
  { label: "FY2023 (2023-12-31)", value: "2023-12-31T23:59:59Z" },
];

interface HistoryEntry {
  question: string;
  mode: "kaya" | "compare" | "temporal";
  timestamp: string;
}

const HISTORY_KEY = "kaya_diligence_history_v1";

function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? (JSON.parse(raw) as HistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function saveHistory(entry: HistoryEntry): HistoryEntry[] {
  const prev = loadHistory().filter((h) => h.question !== entry.question);
  const next = [entry, ...prev].slice(0, 6);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  return next;
}

function downloadBlob(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function isPipeTableLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith("|") && trimmed.includes("|", 1);
}

function isPipeSeparatorLine(line: string): boolean {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  if (!trimmed) return false;
  return trimmed.split("|").every((cell) => /^:?-{2,}:?$/.test(cell.trim()) || cell.trim() === "");
}

function buildCollapsedPreview(text: string, maxChars = 540): string {
  if (text.length <= maxChars) return text;
  let cut = text.slice(0, maxChars);
  const lastNl = cut.lastIndexOf("\n");
  if (lastNl > 200) {
    cut = cut.slice(0, lastNl);
  }

  const lines = cut.split("\n");
  while (lines.length > 0) {
    const tail = lines[lines.length - 1].trim();
    if (!tail || /^\|[\s|:-]*$/.test(tail) || (tail.startsWith("|") && !tail.endsWith("|"))) {
      lines.pop();
    } else {
      break;
    }
  }

  let tableStart = lines.length;
  while (tableStart > 0 && isPipeTableLine(lines[tableStart - 1])) {
    tableStart -= 1;
  }
  if (tableStart < lines.length && tableStart > 0) {
    const trailingTable = lines.slice(tableStart);
    const hasDataRow = trailingTable.some((l, idx) => idx > 0 && !isPipeSeparatorLine(l));
    const prefixText = lines.slice(0, tableStart).join("\n").trim();
    if (!hasDataRow && prefixText.length >= 80) {
      lines.length = tableStart;
      while (lines.length > 0 && !lines[lines.length - 1].trim()) {
        lines.pop();
      }
    }
  }

  const cleaned = lines.join("\n").trimEnd();
  return cleaned ? `${cleaned}\n…` : `${cut.trimEnd()}\n…`;
}

function buildMemoMarkdown(res: QueryResult): string {
  const k = res.kaya;
  if (!k) return `# Kaya Diligence Memo\n\nQuestion: ${res.question}\n`;
  const lines = [
    `# Investment Committee Diligence Memo`,
    ``,
    `- **Generated:** ${new Date().toISOString()}`,
    `- **Snapshot (` + "`as_of`" + `):** ${res.as_of || "Current (Latest Filings)"}`,
    `- **Answerability:** ${k.answerability}`,
    `- **Retrieval / Total Latency:** ${k.retrieval_ms} ms / ${k.total_ms} ms (Cost: $${k.cost_usd.toFixed(5)})`,
    ``,
    `## Question`,
    res.question,
    ``,
    `## Grounded Synthesis`,
    k.answer,
    ``,
  ];
  if (k.path_steps.length > 0) {
    lines.push(`## Verified Graph Reasoning Path`);
    k.path_steps.forEach((s, idx) => {
      lines.push(`${idx + 1}. \`${s.from_id}\` —[${s.relation}]→ \`${s.to_id}\` (${s.entity_name || s.to_id}, ${s.is_current ? "Current" : "Superseded"})`);
    });
    lines.push(``);
  }
  if (k.conflicts.length > 0) {
    lines.push(`## Superseded Disclosures & Temporal Conflicts`);
    k.conflicts.forEach((c) => {
      const rels = Array.isArray(c.relations) ? c.relations.join("; ") : "";
      lines.push(`- **${String(c.type || "CONFLICT")}**: ${rels || `${String(c.endpoint)} -> ${String(c.side)}`}`);
    });
    lines.push(``);
  }
  if (k.sources.length > 0) {
    lines.push(`## Cited SEC 10-K Sources`);
    k.sources.forEach((s) => {
      lines.push(`### [${s.n}] ${s.source_file} (${s.page_id}, FY${s.fiscal_year})`);
      lines.push(s.text.slice(0, 1200));
      lines.push(``);
    });
  }
  return lines.join("\n");
}

export function WorkbenchPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [examples, setExamples] = useState<ExampleQuestion[]>([]);
  const [selectedExample, setSelectedExample] = useState<ExampleQuestion | null>(null);
  const [question, setQuestion] = useState(
    () => searchParams.get("q") || ""
  );
  const [asOf, setAsOf] = useState<string>(() => {
    const p = searchParams.get("as_of") || "";
    if (p === "2024-12-31" || p === "2024-12-31T23:59:59Z") return "";
    if (p && !p.includes("T")) return `${p}T23:59:59Z`;
    return p;
  });
  const [earlierAsOf, setEarlierAsOf] = useState("2022-12-31T23:59:59Z");
  const [laterAsOf, setLaterAsOf] = useState("");
  const [mode, setMode] = useState<"compare" | "kaya" | "temporal">(() => {
    const m = searchParams.get("mode");
    if (m === "compare") return "compare";
    if (m === "temporal") return "temporal";
    return "kaya";
  });
  const [expandedSources, setExpandedSources] = useState<Record<string, boolean>>({});
  const [activeCitation, setActiveCitation] = useState<number | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>(() => loadHistory());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<QueryResult | null>(null);
  const [diffResult, setDiffResult] = useState<TemporalDiffResult | null>(null);
  const [copiedMemo, setCopiedMemo] = useState(false);

  const sourceRefs = useRef<Record<number, HTMLElement | null>>({});
  const autoranRef = useRef(false);
  const userTouchedRef = useRef(false);
  const lastAppliedQRef = useRef<string | null>(searchParams.get("q"));

  useEffect(() => {
    let active = true;
    fetchExamples(8)
      .then((d) => {
        if (!active) return;
        setExamples(d.examples);
        if (d.examples.length > 0 && !userTouchedRef.current && !searchParams.get("q")) {
          setQuestion((prev) => (prev.trim() ? prev : d.examples[0].question));
          setSelectedExample((prev) => prev ?? d.examples[0]);
        }
      })
      .catch(() => {
        if (active) setExamples([]);
      });
    return () => {
      active = false;
    };
    // Load preset examples once on mount; URL changes must not reset user edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const qParam = searchParams.get("q");
    if (qParam && qParam !== lastAppliedQRef.current) {
      lastAppliedQRef.current = qParam;
      userTouchedRef.current = true;
      setSelectedExample(null);
      setQuestion(qParam);
    }
  }, [searchParams]);

  const executeQuery = useCallback(
    async (qText: string, runMode: "compare" | "kaya" | "temporal", snapAsOf: string, earlier: string, later: string, exMatch: ExampleQuestion | null) => {
      const trimmed = qText.trim();
      if (!trimmed) return;
      setLoading(true);
      setError(null);
      setActiveCitation(null);
      setResult(null);
      setDiffResult(null);
      setHistory(saveHistory({ question: trimmed, mode: runMode, timestamp: new Date().toISOString() }));
      try {
        if (runMode === "temporal") {
          const tickerHint = exMatch && exMatch.question === trimmed ? exMatch.tickers?.[0] : undefined;
          const res = await runTemporalDiff(trimmed, earlier, later, tickerHint);
          setDiffResult(res);
        } else {
          const res = await runQuery(trimmed, snapAsOf || null, runMode);
          setResult(res);
        }
      } catch (err) {
        setResult(null);
        setDiffResult(null);
        setError(err instanceof Error ? err.message : "Query failed");
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (searchParams.get("autorun") === "1" && !autoranRef.current && question.trim()) {
      autoranRef.current = true;
      executeQuery(question, mode, asOf, earlierAsOf, laterAsOf, selectedExample);
    }
  }, [searchParams, question, mode, asOf, earlierAsOf, laterAsOf, selectedExample, executeQuery]);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    userTouchedRef.current = true;
    const nextParams = new URLSearchParams();
    nextParams.set("mode", mode);
    if (asOf) nextParams.set("as_of", asOf);
    setSearchParams(nextParams, { replace: true });
    executeQuery(question, mode, asOf, earlierAsOf, laterAsOf, selectedExample);
  }

  function handleCitationClick(n: number) {
    setActiveCitation(n);
    const el = sourceRefs.current[n];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  const humanNameFor = (id: string) => {
    const match = result?.kaya?.nodes?.find((n) => n.id === id);
    if (match?.name) return match.name;
    const parts = id.split(":");
    return (parts.length > 1 ? parts.slice(1).join(":") : id).replace(/-/g, " ");
  };

  return (
    <div className="container page-section">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: "var(--space-md)", marginBottom: "var(--space-xl)" }}>
        <div>
          <h1>SEC 10-K Diligence Terminal</h1>
          <p className="lead" style={{ marginTop: "var(--space-xs)" }}>
            Trace multi-filing claims across corporate entities, segments, credit facilities, and superseded disclosures with exact source citations.
          </p>
        </div>
        {result?.kaya && (
          <div style={{ display: "flex", gap: "var(--space-xs)", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn--sm btn--line"
              onClick={() => {
                navigator.clipboard?.writeText(buildMemoMarkdown(result)).catch(() => {});
                setCopiedMemo(true);
                setTimeout(() => setCopiedMemo(false), 2000);
              }}
            >
              {copiedMemo ? "Copied IC Memo" : "Copy Memo MD"}
            </button>
            <button
              type="button"
              className="btn btn--sm btn--line"
              onClick={() => downloadBlob("kaya-ic-memo.md", buildMemoMarkdown(result), "text/markdown;charset=utf-8")}
            >
              Export .md
            </button>
            <button
              type="button"
              className="btn btn--sm btn--line"
              onClick={() => downloadBlob("kaya-provenance.json", JSON.stringify(result, null, 2), "application/json")}
            >
              Export JSON
            </button>
          </div>
        )}
      </div>

      {/* Query controls */}
      <form onSubmit={handleSubmit} className="v-card ticks" style={{ marginBottom: "var(--space-xl)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "var(--space-xs)", flexWrap: "wrap", gap: "var(--space-sm)" }}>
          <label htmlFor="wb-question" style={{ fontWeight: 400 }}>
            Research prompt
          </label>
          <div style={{ display: "flex", gap: "var(--space-xs)" }} role="tablist" aria-label="Analysis mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "kaya"}
              className={`v-pill ${mode === "kaya" ? "v-pill--active" : ""}`}
              onClick={() => setMode("kaya")}
            >
              Diligence Brief
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "compare"}
              className={`v-pill ${mode === "compare" ? "v-pill--active" : ""}`}
              onClick={() => setMode("compare")}
            >
              Compare vs Vector
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "temporal"}
              className={`v-pill ${mode === "temporal" ? "v-pill--active" : ""}`}
              onClick={() => setMode("temporal")}
            >
              Temporal Audit (as_of diff)
            </button>
          </div>
        </div>

        <textarea
          id="wb-question"
          name="question"
          className="v-textarea"
          value={question}
          onChange={(e) => {
            userTouchedRef.current = true;
            setQuestion(e.target.value);
            if (selectedExample && e.target.value !== selectedExample.question) {
              setSelectedExample(null);
            }
          }}
          placeholder="Ask a multi-filing, cross-year, or uploaded-document question..."
        />

        <div style={{ marginTop: "var(--space-md)", display: "flex", flexWrap: "wrap", gap: "var(--space-xs)" }}>
          {examples.map((ex) => (
            <button
              key={ex.question_id}
              type="button"
              className={`v-pill ${selectedExample?.question_id === ex.question_id ? "v-pill--active" : ""}`}
              onClick={() => {
                userTouchedRef.current = true;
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
          {mode === "temporal" ? (
            <div style={{ display: "flex", gap: "var(--space-sm)", flexWrap: "wrap", alignItems: "center" }}>
              <label className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)" }}>
                Earlier:
                <select
                  className="v-select"
                  style={{ width: "auto", marginLeft: "6px" }}
                  value={earlierAsOf}
                  onChange={(e) => setEarlierAsOf(e.target.value)}
                >
                  {EARLIER_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </label>
              <label className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)" }}>
                Later:
                <select
                  className="v-select"
                  style={{ width: "auto", marginLeft: "6px" }}
                  value={laterAsOf}
                  onChange={(e) => setLaterAsOf(e.target.value)}
                >
                  {LATER_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </label>
            </div>
          ) : (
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
            </div>
          )}

          <button type="submit" className="btn" disabled={loading}>
            {loading
              ? mode === "temporal"
                ? `Auditing ${earlierAsOf.slice(0, 4)} vs ${laterAsOf ? laterAsOf.slice(0, 4) : "Current"}...`
                : mode === "compare"
                ? "Running Kaya + Vector Baseline..."
                : "Tracing Provenance Graph..."
              : mode === "temporal"
              ? "Run Temporal Audit"
              : mode === "compare"
              ? "Compare Kaya vs Vector RAG"
              : "Run Diligence Query"}
          </button>
        </div>

        {history.length > 0 && (
          <div style={{ marginTop: "var(--space-md)", paddingTop: "var(--space-sm)", borderTop: "1px solid var(--color-rule)", display: "flex", gap: "var(--space-xs)", flexWrap: "wrap", alignItems: "center" }}>
            <span className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)" }}>Recent:</span>
            {history.map((h, i) => (
              <button
                key={i}
                type="button"
                className="v-pill"
                style={{ maxWidth: "min(320px, 100%)" }}
                onClick={() => {
                  userTouchedRef.current = true;
                  setSelectedExample(null);
                  setQuestion(h.question);
                  setMode(h.mode);
                }}
                title={h.question}
              >
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0, display: "block" }}>
                  {h.question}
                </span>
              </button>
            ))}
          </div>
        )}

        {error && (
          <p style={{ marginTop: "var(--space-sm)", color: "var(--color-error)", fontSize: "var(--text-sm)" }}>
            {error}
          </p>
        )}
      </form>

      {/* Collapsible eval reference only if a preset question is active */}
      {selectedExample && selectedExample.question === question && (
        <details className="v-well" style={{ marginBottom: "var(--space-xl)" }}>
          <summary style={{ cursor: "pointer", fontSize: "var(--text-sm)", color: "var(--color-muted)" }}>
            Show benchmark reference answer ({selectedExample.document_relationship.replace(/_/g, " ")} · {selectedExample.pattern})
          </summary>
          <p style={{ fontSize: "var(--text-sm)", color: "var(--color-ink-2)", marginTop: "var(--space-sm)" }}>
            {selectedExample.gold_answer}
          </p>
        </details>
      )}

      {/* Temporal Supersession Audit Result */}
      {diffResult && (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-xl)", marginBottom: "var(--space-xl)" }}>
          <section className="v-card ticks" aria-label="Temporal supersession synthesis">
            <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "var(--space-xs)", marginBottom: "var(--space-sm)" }}>
              <h3>
                Temporal Supersession Audit ({diffResult.earlier_as_of.slice(0, 10)} vs{" "}
                {diffResult.later_as_of === "current" ? "Current FY2024" : diffResult.later_as_of.slice(0, 10)})
              </h3>
              <span className="tag tag--retired mono">
                {diffResult.delta.total_invalidated_in_graph} retired edges in graph
              </span>
            </div>
            <div style={{ marginBottom: "var(--space-md)" }}>
              <MarkdownContent text={diffResult.synthesis || "Temporal graph diff complete."} />
            </div>
            <div className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)", display: "flex", gap: "var(--space-md)", flexWrap: "wrap" }}>
              <span>Earlier Retrieval: {diffResult.earlier.retrieval_ms} ms ({diffResult.earlier.sources.length} sources)</span>
              <span>Later Retrieval: {diffResult.later.retrieval_ms} ms ({diffResult.later.sources.length} sources)</span>
              <span>Superseded in Walk: {diffResult.delta.retired_or_superseded.length}</span>
              <span>Newly Active: {diffResult.delta.newly_active.length}</span>
              <span>Persisted: {diffResult.delta.persisted.length}</span>
            </div>
          </section>

          <div className="two-col">
            <section className="v-card" aria-label="Superseded HydraDB facts">
              <h3 style={{ marginBottom: "var(--space-sm)" }}>Retired / Superseded Disclosures</h3>
              {diffResult.delta.hydradb_invalidated_relations.length === 0 && diffResult.delta.retired_or_superseded.length === 0 ? (
                <p style={{ color: "var(--color-muted)", fontSize: "var(--text-sm)" }}>
                  No invalidated edges found matching this query in the active graph.
                </p>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-xs)" }}>
                  {diffResult.delta.hydradb_invalidated_relations.map((rel, idx) => (
                    <div key={`inv-${idx}`} className="v-well" style={{ padding: "var(--space-sm)" }}>
                      <div className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-ink)" }}>
                        {rel.from_name || humanNameFor(rel.from_entity)} -[{rel.relation}]-&gt; {rel.to_name || humanNameFor(rel.to_entity)}
                      </div>
                      <div className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)", marginTop: "2px" }}>
                        Filed: {rel.event_time?.slice(0, 10) || "—"} | Superseded: {rel.invalidated_at?.slice(0, 10) || "retired"}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="v-card" aria-label="Snapshot source delta">
              <h3 style={{ marginBottom: "var(--space-sm)" }}>Snapshot Source &amp; Edge Delta</h3>
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-sm)" }}>
                <div>
                  <strong style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)" }}>
                    SNAPSHOT A ({diffResult.earlier_as_of.slice(0, 10)})
                  </strong>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-xs)", marginTop: "4px" }}>
                    {diffResult.earlier.sources.map((s, idx) => (
                      <span key={s.source_id || `a-${idx}`} className="tag mono">
                        A#{s.n || idx + 1} · {s.source_file} ({s.page_id}, FY{s.fiscal_year})
                      </span>
                    ))}
                  </div>
                </div>
                <div>
                  <strong style={{ fontSize: "var(--text-xs)", color: "var(--color-accent)" }}>
                    SNAPSHOT B ({diffResult.later_as_of === "current" ? "CURRENT" : diffResult.later_as_of.slice(0, 10)})
                  </strong>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-xs)", marginTop: "4px" }}>
                    {diffResult.later.sources.map((s, idx) => (
                      <span key={s.source_id || `b-${idx}`} className="tag tag--found mono">
                        B#{s.n || idx + 1} · {s.source_file} ({s.page_id}, FY{s.fiscal_year})
                      </span>
                    ))}
                  </div>
                </div>
                {diffResult.delta.newly_active.length > 0 && (
                  <div>
                    <strong style={{ fontSize: "var(--text-xs)", color: "var(--color-ink)" }}>
                      NEWLY ACTIVE RELATIONS ({diffResult.delta.newly_active.length})
                    </strong>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-xs)", marginTop: "4px" }}>
                      {diffResult.delta.newly_active.slice(0, 6).map((e, i) => (
                        <span key={i} className="tag tag--found mono">
                          {humanNameFor(e.from)} -[{e.type}]-&gt; {humanNameFor(e.to)}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* Results: Kaya Diligence Brief / Side-by-side comparison + Evidence Graph */}
      {result && (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-xl)" }}>
          <div className={result.vector_rag ? "two-col" : undefined}>
            {result.kaya && (
              <section className="v-card ticks" aria-label="Kaya Graph result">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "var(--space-xs)", marginBottom: "var(--space-sm)" }}>
                  <h3>Kaya Provenance Brief</h3>
                  <span className={`tag ${result.kaya.answerability === "not_answerable" ? "tag--retired" : "tag--found"}`}>
                    {result.kaya.answerability === "answerable" ? "Grounded in Filings" : result.kaya.answerability}
                  </span>
                </div>
                <div style={{ marginBottom: "var(--space-md)" }}>
                  <MarkdownContent
                    text={result.kaya.answer}
                    activeCitation={activeCitation}
                    onCitationClick={handleCitationClick}
                  />
                </div>
                {result.kaya.missing_terms?.length > 0 && (
                  <p className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-error)", marginBottom: "var(--space-sm)" }}>
                    Unmatched terms: {result.kaya.missing_terms.join(", ")}
                  </p>
                )}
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
                  <h3>Vector RAG (Baseline Comparison)</h3>
                  <span className="tag">Top-6 cosine</span>
                </div>
                <div style={{ marginBottom: "var(--space-md)" }}>
                  <MarkdownContent text={result.vector_rag.answer} />
                </div>
                <div className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)", display: "flex", gap: "var(--space-md)", flexWrap: "wrap" }}>
                  <span>Retrieval: {result.vector_rag.retrieval_ms} ms</span>
                  <span>Total: {result.vector_rag.total_ms} ms</span>
                  <span>Cost: ${result.vector_rag.cost_usd.toFixed(5)}</span>
                  <span>
                    Baseline passages: {result.vector_rag.sources.map((s) => `${s.ticker} FY${s.fiscal_year} p.${s.page_id.replace("page_", "")}`).join(", ")}
                  </span>
                </div>
              </section>
            )}
          </div>

          {result.kaya && (
            <div className="split-work">
              <section className="v-card" aria-label="Evidence graph">
                <h3 style={{ marginBottom: "var(--space-xs)" }}>Evidence &amp; Provenance Subgraph</h3>
                <p style={{ fontSize: "var(--text-sm)", color: "var(--color-muted)", marginBottom: "var(--space-md)" }}>
                  Click any entity box or relation pill to inspect its aliases, filing date, and supersession state.
                </p>
                <EvidenceGraph
                  nodes={result.kaya.nodes}
                  edges={result.kaya.edges}
                  pathSteps={result.kaya.path_steps}
                  highlightedText={
                    activeCitation != null
                      ? result.kaya.sources.find((s) => s.n === activeCitation)?.text
                      : undefined
                  }
                  highlightedLabel={activeCitation != null ? `Source #${activeCitation}` : undefined}
                />

                {result.kaya.path_steps.length > 0 && (
                  <div style={{ marginTop: "var(--space-md)" }}>
                    <strong style={{ fontSize: "var(--text-sm)" }}>Traversed Graph Chain</strong>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-xs)", marginTop: "var(--space-xs)" }}>
                      {result.kaya.path_steps.map((s, i) => (
                        <span key={i} className={`tag mono ${s.is_current ? "tag--found" : "tag--retired"}`}>
                          {humanNameFor(s.from_id)} -[{s.relation}]-&gt; {s.entity_name || humanNameFor(s.to_id)}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {result.kaya.conflicts.length > 0 && (
                  <div style={{ marginTop: "var(--space-md)" }}>
                    <strong style={{ fontSize: "var(--text-sm)" }}>Temporal Conflicts &amp; Superseded Facts ({result.kaya.conflicts.length})</strong>
                    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-xs)", marginTop: "var(--space-xs)" }}>
                      {result.kaya.conflicts.slice(0, 6).map((c, i) => (
                        <div key={i} className="v-well" style={{ padding: "var(--space-xs) var(--space-sm)" }}>
                          <span className="tag tag--retired mono" style={{ marginRight: "8px" }}>{String(c.type || "CONFLICT")}</span>
                          <span className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-ink-2)" }}>
                            {Array.isArray(c.relations) ? c.relations.join("; ") : `${humanNameFor(String(c.endpoint || ""))} -> ${humanNameFor(String(c.side || ""))}`}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>

              <section className="v-card" aria-label="Verified 10-K sources">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "var(--space-md)", gap: "var(--space-sm)" }}>
                  <h3>Verified 10-K Sources</h3>
                  {activeCitation != null && (
                    <button type="button" className="v-pill" onClick={() => setActiveCitation(null)}>
                      Clear highlight #{activeCitation}
                    </button>
                  )}
                </div>
                {result.kaya.sources.length === 0 ? (
                  <p style={{ color: "var(--color-muted)", fontSize: "var(--text-sm)" }}>
                    No grounded 10-K chunks returned for this query yet. Rephrase with a company ticker or fiscal year.
                  </p>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-md)" }}>
                    {result.kaya.sources.map((src) => {
                      const isExpanded = Boolean(expandedSources[src.source_id]) || activeCitation === src.n;
                      const previewText = isExpanded ? src.text : buildCollapsedPreview(src.text);
                      const isActive = activeCitation === src.n;
                      return (
                        <article
                          key={src.source_id}
                          ref={(el) => {
                            sourceRefs.current[src.n] = el;
                          }}
                          className="v-well"
                          style={{
                            overflow: "hidden",
                            borderColor: isActive ? "var(--color-accent)" : undefined,
                            boxShadow: isActive ? "0 0 0 1px var(--color-accent)" : undefined,
                          }}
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
                            <strong className="mono" style={{ fontSize: "var(--text-xs)", color: isActive ? "var(--color-accent)" : "var(--color-ink)" }}>
                              [{src.n}] {src.source_file}
                            </strong>
                            <span className="tag">
                              {src.page_id}, FY{src.fiscal_year}
                            </span>
                          </div>
                          <MarkdownContent text={previewText} />
                          {src.text.length > 540 && (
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
