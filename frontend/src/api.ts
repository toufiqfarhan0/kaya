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

export async function runQuery(question: string, asOf: string | null, mode: "compare" | "kaya" | "vector" = "compare"): Promise<QueryResult> {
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

export async function fetchCorpus(ticker?: string, year?: number): Promise<Record<string, unknown>> {
  const params = new URLSearchParams();
  if (ticker) params.set("ticker", ticker);
  if (year) params.set("year", String(year));
  const r = await fetch(`/api/corpus?${params.toString()}`);
  if (!r.ok) throw new Error(`Corpus fetch failed: ${r.status}`);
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
