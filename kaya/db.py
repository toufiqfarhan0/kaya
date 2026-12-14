"""HydraDB + SelfGraph client helpers (adapted from hydrahack/db.py + SelfGraph HydraDBStore)."""

from __future__ import annotations

import asyncio
import glob
import os
import sys
import threading
import uuid
from typing import Any

import httpx
import numpy as np
from selfgraph import HydraDBStore, LLMConfig, Schema, SelfGraph

from .config import Settings, get_settings
from .guard import assert_read_only

_EMBEDDER_CACHE: dict[str, LocalBGEEmbedder] = {}


class _LowMemORTEmbedder:
    """Ephemeral ORT session for Qdrant BGE-small weights (~65 MiB resting after malloc_trim vs 340+ MiB FastEmbed)."""

    def __init__(self, snapshot_dir: str, threads: int = 1):
        self._model_path = os.path.join(snapshot_dir, "model_optimized.onnx")
        self._tok_path = os.path.join(snapshot_dir, "tokenizer.json")
        if not (os.path.isfile(self._model_path) and os.path.isfile(self._tok_path)):
            raise FileNotFoundError(f"Missing ONNX BGE assets in {snapshot_dir}")
        self._threads = threads
        self._lock = threading.Lock()

    def embed(self, texts: list[str], batch_size: int = 32):
        import ctypes
        import gc

        import onnxruntime as ort
        from tokenizers import Tokenizer

        with self._lock:
            tok = Tokenizer.from_file(self._tok_path)
            tok.enable_truncation(max_length=512)
            tok.enable_padding(pad_id=0, pad_token="[PAD]")

            so = ort.SessionOptions()
            so.intra_op_num_threads = self._threads
            so.inter_op_num_threads = self._threads
            so.enable_cpu_mem_arena = False
            so.enable_mem_pattern = False
            so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_DISABLE_ALL
            sess = ort.InferenceSession(
                self._model_path,
                sess_options=so,
                providers=["CPUExecutionProvider"],
            )
            needs_token_type = any(i.name == "token_type_ids" for i in sess.get_inputs())
            chunks: list[np.ndarray] = []
            try:
                for i in range(0, len(texts), max(1, batch_size)):
                    batch = texts[i : i + max(1, batch_size)]
                    enc = tok.encode_batch(batch)
                    ids = np.array([e.ids for e in enc], dtype=np.int64)
                    mask = np.array([e.attention_mask for e in enc], dtype=np.int64)
                    feeds: dict[str, np.ndarray] = {"input_ids": ids, "attention_mask": mask}
                    if needs_token_type:
                        feeds["token_type_ids"] = np.zeros_like(ids)
                    cls = sess.run(None, feeds)[0][:, 0, :].astype(np.float32, copy=False)
                    norms = np.linalg.norm(cls, axis=1, keepdims=True)
                    norms[norms == 0] = 1.0
                    chunks.append((cls / norms).copy())
            finally:
                del sess, tok, so
                gc.collect()
                try:
                    ctypes.CDLL("libc.so.6").malloc_trim(0)
                except OSError:
                    pass
        for mat in chunks:
            yield from mat


def _find_cached_bge_snapshot(model_name: str) -> str | None:
    if model_name != "BAAI/bge-small-en-v1.5":
        return None
    cache_root = os.getenv("FASTEMBED_CACHE_PATH") or "/data/fastembed"
    for candidate in sorted(glob.glob(os.path.join(cache_root, "models--Qdrant--bge-small-en-v1.5-onnx-Q", "snapshots", "*"))):
        if os.path.isfile(os.path.join(candidate, "model_optimized.onnx")) and os.path.isfile(os.path.join(candidate, "tokenizer.json")):
            return candidate
    return None


class LocalBGEEmbedder:
    """FastEmbed-backed async Embedder satisfying selfgraph's Embedder protocol."""

    def __init__(self, model_name: str = "BAAI/bge-small-en-v1.5"):
        self.model_name = model_name
        self._model: Any = None

    def _get_model(self):
        if self._model is None:
            t = os.getenv("ORT_NUM_THREADS")
            threads = int(t) if t and t.isdigit() else None
            if os.getenv("KAYA_LOW_MEMORY") == "1":
                snap = _find_cached_bge_snapshot(self.model_name)
                if snap is not None:
                    self._model = _LowMemORTEmbedder(snap, threads=threads or 1)
                    return self._model

            from fastembed import TextEmbedding

            kwargs: dict[str, Any] = {
                "model_name": self.model_name,
                "threads": threads,
            }
            if os.getenv("KAYA_LOW_MEMORY") == "1":
                kwargs["providers"] = ["CPUExecutionProvider"]
            self._model = TextEmbedding(**kwargs)
        return self._model

    async def embed(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []

        def _run() -> list[list[float]]:
            model = self._get_model()
            return [vec.tolist() for vec in model.embed(texts, batch_size=32)]

        return await asyncio.to_thread(_run)


def get_local_embedder(model_name: str) -> LocalBGEEmbedder:
    if model_name not in _EMBEDDER_CACHE:
        _EMBEDDER_CACHE[model_name] = LocalBGEEmbedder(model_name=model_name)
    return _EMBEDDER_CACHE[model_name]

FIN_SCHEMA = Schema(
    entities=[
        {"name": "ORG", "aliases": ["Company", "Issuer", "Corporation"], "synonyms": ["company", "firm", "issuer"]},
        {"name": "ORG_REG", "aliases": ["Regulator", "Agency"], "synonyms": ["regulator", "commission", "authority"]},
        {"name": "COMP", "aliases": ["Subsidiary", "JointVenture", "Entity"], "synonyms": ["subsidiary", "affiliate", "joint venture"]},
        {"name": "PERSON", "aliases": ["Executive", "Officer", "Director"], "synonyms": ["ceo", "chair", "executive", "officer"]},
        {"name": "SEGMENT", "aliases": ["Division", "BusinessUnit"], "synonyms": ["segment", "division", "unit"]},
        {"name": "FIN_INST", "aliases": ["CreditFacility", "Instrument", "Bond", "Fund"], "synonyms": ["loan", "facility", "debt", "bond", "fund"]},
        {"name": "FIN_METRIC", "aliases": ["Metric", "KPI"], "synonyms": ["revenue", "income", "loss", "margin", "provision", "ebitda"]},
        {"name": "RISK_FACTOR", "aliases": ["Risk"], "synonyms": ["risk", "exposure", "litigation", "compliance"]},
        {"name": "PRODUCT", "aliases": ["Service"], "synonyms": ["product", "platform", "service"]},
        {"name": "GPE", "aliases": ["Location", "Country", "State"], "synonyms": ["state", "country", "city", "jurisdiction"]},
    ],
    relations=[
        {"type": "HAS_STAKE_IN", "from": {"types": ["ORG", "COMP"]}, "to": {"types": ["ORG", "COMP", "SEGMENT"]}},
        {"type": "OPERATES", "from": {"types": ["ORG", "COMP"]}, "to": {"types": ["SEGMENT", "PRODUCT"]}},
        {"type": "DISCLOSES", "from": {"types": ["ORG", "COMP", "SEGMENT"]}, "to": {"types": ["FIN_METRIC", "FIN_INST", "RISK_FACTOR"]}},
        {"type": "REGULATES", "from": {"types": ["ORG_REG"]}, "to": {"types": ["ORG", "COMP", "SEGMENT"]}},
        {"type": "MEMBER_OF", "from": {"types": ["PERSON"]}, "to": {"types": ["ORG", "COMP"]}},
        {"type": "ISSUES", "from": {"types": ["ORG", "COMP"]}, "to": {"types": ["FIN_INST"]}},
        {"type": "PARTNERS_WITH", "from": {"types": ["ORG", "COMP"]}, "to": {"types": ["ORG", "COMP"]}},
        {"type": "INVESTS_IN", "from": {"types": ["ORG", "COMP"]}, "to": {"types": ["ORG", "COMP", "FIN_INST"]}},
        {"type": "IMPACTS", "from": {"types": ["RISK_FACTOR", "ORG_REG", "FIN_INST"]}, "to": {"types": ["FIN_METRIC", "ORG", "SEGMENT"]}},
        {"type": "LOCATED_IN", "from": {"types": ["ORG", "COMP"]}, "to": {"types": ["GPE"]}},
    ],
)


def decode_cell(cell: dict[str, Any]) -> Any:
    kind = cell.get("type")
    value = cell.get("value")
    if kind == "null" or value is None:
        return None
    if kind == "list":
        return [decode_cell(item) for item in value]
    if kind == "path":
        return {
            "nodes": [
                {
                    "id": n["id"],
                    "labels": n.get("labels", []),
                    "properties": {k: _untag(v) for k, v in n.get("properties", {}).items()},
                }
                for n in value["nodes"]
            ],
            "relationships": [
                {
                    "type": r["edge_type"],
                    "src": r["src"],
                    "dst": r["dst"],
                    "properties": {k: _untag(v) for k, v in r.get("properties", {}).items()},
                }
                for r in value["relationships"]
            ],
        }
    return value


def _untag(tagged: Any) -> Any:
    if isinstance(tagged, dict) and len(tagged) == 1:
        return next(iter(tagged.values()))
    return tagged


class HydraHTTPClient:
    """Thin HTTP client for HydraDB healthcheck and read-only explorer Cypher."""

    def __init__(self, settings: Settings | None = None):
        self.settings = settings or get_settings()

    def ready(self) -> bool:
        try:
            resp = httpx.get(f"{self.settings.hydradb_admin_url}/readyz", timeout=3.0)
            return resp.status_code == 200
        except httpx.HTTPError:
            return False

    def query(
        self,
        cypher: str,
        *,
        read_only: bool = True,
        parameters: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        if read_only:
            assert_read_only(cypher)
        payload: dict[str, Any] = {
            "cell_id": "cell-0",
            "query_id": f"kaya-{uuid.uuid4().hex[:12]}",
            "query": cypher,
        }
        if parameters:
            payload["parameters"] = parameters
        resp = httpx.post(
            f"{self.settings.hydradb_http_url}/v1/graphs/default/query",
            headers={
                "Authorization": f"Bearer {self.settings.hydradb_token}",
                "X-Graph-Namespace": "default",
                "Content-Type": "application/json",
            },
            json=payload,
            timeout=240.0 if os.getenv("KAYA_LOW_MEMORY") == "1" else 90.0,
        )
        resp.raise_for_status()
        data = resp.json()
        columns = data.get("columns", [])
        rows = [[decode_cell(c) for c in row] for row in data.get("rows", [])]
        return {"columns": columns, "rows": rows}


def make_selfgraph(
    settings: Settings | None = None,
    *,
    with_llm: bool = True,
    entities_model: str | None = None,
    relations_model: str | None = None,
) -> SelfGraph:
    s = settings or get_settings()
    store = HydraDBStore(s.hydradb_bolt_uri, auth=("neo4j", s.hydradb_token))
    llm = (
        LLMConfig(
            provider=s.llm_provider,
            model=entities_model or s.llm_model,
            api_key=s.gemini_api_key,
            concurrency=4,
            timeout=60.0,
        )
        if with_llm and s.gemini_api_key
        else None
    )
    llm_tasks: dict[str, Any] = {
        "preferences": {"enabled": False},
        "decisions": {"enabled": False},
    }
    if with_llm and s.gemini_api_key and relations_model:
        llm_tasks["relations"] = {
            "enabled": True,
            "model": LLMConfig(
                provider=s.llm_provider,
                model=relations_model,
                api_key=s.gemini_api_key,
                concurrency=4,
                timeout=60.0,
            ),
        }
    return SelfGraph(
        store=store,
        llm=llm,
        llm_tasks=llm_tasks,
        namespace=s.namespace,
        schema=FIN_SCHEMA,
        schema_mode="warn",
        contradiction="supersede",
        resolver="exact",
        seeds="embeddings",
        embedder=get_local_embedder(s.embed_model),
    )


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "health":
        client = HydraHTTPClient()
        ok = client.ready()
        if not ok:
            print("HydraDB not ready")
            sys.exit(1)
        res = client.query("MATCH (probe:HealthProbe {id: 1}) RETURN probe.id AS ok")
        print("HydraDB HTTP ready! Probe rows:", res["rows"])
