export interface HealthResponse {
  status: string;
  hydradb_ready: boolean;
  namespace: string;
  llm_model: string;
  embed_model: string;
  corpus_chunks: number;
  benchmark_questions: number;
  graph_counts: Record<string, unknown>;
}

export interface ExampleQuestion {
  question_id: number;
  question: string;
  gold_answer: string;
  hop_count: number;
  document_relationship: string;
  pattern: string;
  tickers: string[];
  years: number[];
  gold_sources: string[];
}

export interface SourceItem {
  n: number;
  source_id: string;
  source_file: string;
  ticker: string;
  fiscal_year: number;
  page_id: string;
  chunk_id: string;
  score?: number;
  text: string;
}

export interface GraphNode {
  id: string;
  name: string;
  type: string;
  aliases: string[];
}

export interface GraphEdge {
  id: string;
  from: string;
  type: string;
  to: string;
  properties: Record<string, unknown>;
  event_time: string | null;
  is_current: boolean;
  invalidated_at: string | null;
}

export interface PathStep {
  from_id: string;
  relation: string;
  to_id: string;
  entity_name: string;
  event_time: string | null;
  is_current: boolean;
}

export interface QueryResult {
  question: string;
  as_of: string | null;
  kaya?: {
    answer: string;
    answerability: string;
    missing_terms: string[];
    retrieval_ms: number;
    llm_ms: number;
    total_ms: number;
    input_tokens: number;
    output_tokens: number;
    cost_usd: number;
    sources: SourceItem[];
    nodes: GraphNode[];
    edges: GraphEdge[];
    path_steps: PathStep[];
    conflicts: Array<Record<string, unknown>>;
  };
  vector_rag?: {
    answer: string;
    retrieval_ms: number;
    llm_ms: number;
    total_ms: number;
    input_tokens: number;
    output_tokens: number;
    cost_usd: number;
    sources: SourceItem[];
  };
  filtered_hybrid_rag?: {
    answer: string;
    retrieval_ms: number;
    llm_ms: number;
    total_ms: number;
    input_tokens: number;
    output_tokens: number;
    cost_usd: number;
    sources: SourceItem[];
  };
}

export interface CorpusChunkItem {
  source_id: string;
  source_file: string;
  ticker: string;
  fiscal_year: number;
  page_id: string;
  chunk_id: string;
  uploaded?: boolean;
  text: string;
}

export interface CorpusResponse {
  total_filings: number;
  total_chunks: number;
  total_filtered: number;
  offset: number;
  limit: number;
  tickers: string[];
  years: number[];
  filings: Array<{ source_file: string; ticker: string; fiscal_year: number; chunks: number }>;
  chunks: CorpusChunkItem[];
  schema: { entities: string[]; relations: string[] };
}

export interface RetiredRelationItem {
  from_entity: string;
  from_name?: string | null;
  relation: string;
  to_entity: string;
  to_name?: string | null;
  event_time: string | null;
  invalidated_at: string | null;
}

export interface PortfolioIssuer {
  ticker: string;
  fiscal_years: number[];
  chunk_count: number;
  uploaded_count: number;
  filings: Array<{ source_file: string; fiscal_year: number; chunks: number; uploaded?: boolean }>;
  retired_disclosures: RetiredRelationItem[];
}

export interface PortfolioResponse {
  total_issuers: number;
  issuers: PortfolioIssuer[];
}

export interface IngestResponse {
  ok: boolean;
  source_ids: string[];
  chunks_added: number;
  entities_extracted: number;
  relations_extracted: number;
  nodes: Array<{ id: string; name: string; type: string }>;
  edges: Array<{ from: string; type: string; to: string; is_current: boolean; event_time: string }>;
  superseded_edges: RetiredRelationItem[];
  warnings: string[];
}

export interface TemporalDiffResult {
  question: string;
  earlier_as_of: string;
  later_as_of: string;
  synthesis: string;
  llm_ms: number;
  cost_usd: number;
  earlier: {
    retrieval_ms: number;
    answerability: string;
    sources: SourceItem[];
    edges: GraphEdge[];
  };
  later: {
    retrieval_ms: number;
    answerability: string;
    sources: SourceItem[];
    edges: GraphEdge[];
  };
  delta: {
    retired_or_superseded: GraphEdge[];
    newly_active: GraphEdge[];
    persisted: GraphEdge[];
    hydradb_invalidated_relations: RetiredRelationItem[];
    total_invalidated_in_graph: number;
  };
}

export async function fetchHealth(): Promise<HealthResponse> {
  const r = await fetch("/api/health");
  if (!r.ok) throw new Error(`Health check failed: ${r.status}`);
  return r.json();
}

export async function fetchExamples(limit = 12): Promise<{ examples: ExampleQuestion[]; total_questions: number }> {
  const r = await fetch(`/api/examples?limit=${limit}`);
  if (!r.ok) throw new Error(`Examples fetch failed: ${r.status}`);
  return r.json();
}

export async function runQuery(
  question: string,
  asOf: string | null,
  mode: "compare" | "kaya" | "vector" = "compare"
): Promise<QueryResult> {
  const r = await fetch("/api/query", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, as_of: asOf, mode }),
  });
  if (!r.ok) {
    const err = await r.text();
    throw new Error(err || `Query failed: ${r.status}`);
  }
  return r.json();
}

export async function fetchBenchmarks(): Promise<Record<string, unknown>> {
  const r = await fetch("/api/benchmarks");
  if (!r.ok) throw new Error(`Benchmarks fetch failed: ${r.status}`);
  return r.json();
}

export async function fetchCorpus(
  ticker?: string,
  year?: number,
  q?: string,
  offset = 0,
  limit = 24
): Promise<CorpusResponse> {
  const params = new URLSearchParams();
  if (ticker) params.set("ticker", ticker);
  if (year) params.set("year", String(year));
  if (q && q.trim()) params.set("q", q.trim());
  params.set("offset", String(offset));
  params.set("limit", String(limit));
  const r = await fetch(`/api/corpus?${params.toString()}`);
  if (!r.ok) throw new Error(`Corpus fetch failed: ${r.status}`);
  return r.json();
}

export async function fetchPortfolio(ticker?: string): Promise<PortfolioResponse> {
  const qs = ticker ? `?ticker=${encodeURIComponent(ticker)}` : "";
  const r = await fetch(`/api/portfolio${qs}`);
  if (!r.ok) throw new Error(`Portfolio fetch failed: ${r.status}`);
  return r.json();
}

export async function ingestText(payload: {
  ticker: string;
  fiscal_year: number;
  title: string;
  text: string;
}): Promise<IngestResponse> {
  const r = await fetch("/api/ingest", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!r.ok) {
    const body = await r.json().catch(() => ({}));
    throw new Error(body?.detail || `Ingestion failed: ${r.status}`);
  }
  return r.json();
}

export async function ingestFile(file: File, ticker: string, fiscalYear: number): Promise<IngestResponse> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("ticker", ticker);
  fd.append("fiscal_year", String(fiscalYear));
  const r = await fetch("/api/ingest-file", { method: "POST", body: fd });
  if (!r.ok) {
    const body = await r.json().catch(() => ({}));
    throw new Error(body?.detail || `File ingestion failed: ${r.status}`);
  }
  return r.json();
}

export async function runCypher(query: string): Promise<{ columns: string[]; rows: unknown[][] }> {
  const r = await fetch("/api/cypher", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  });
  if (!r.ok) {
    const body = await r.json().catch(() => ({}));
    throw new Error(body?.detail?.message || `Cypher failed: ${r.status}`);
  }
  return r.json();
}

export async function runTemporalDiff(
  question: string,
  earlierAsOf = "2022-12-31T23:59:59Z",
  laterAsOf = "",
  ticker?: string
): Promise<TemporalDiffResult> {
  const r = await fetch("/api/temporal-diff", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      question,
      ticker: ticker || null,
      earlier_as_of: earlierAsOf,
      later_as_of: laterAsOf,
      include_synthesis: true,
    }),
  });
  if (!r.ok) {
    const err = await r.text();
    throw new Error(err || `Temporal diff failed: ${r.status}`);
  }
  return r.json();
}
