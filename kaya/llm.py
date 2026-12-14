"""Shared LLM synthesis client (Gemini via google-genai) with exact token, latency, and cost tracking."""

from __future__ import annotations

import time
from dataclasses import dataclass

from google import genai
from google.genai import types

from .config import Settings, get_settings

# Gemini Flash pricing (USD per 1M tokens)
GEMINI_PRICES_PER_M: dict[str, tuple[float, float]] = {
    "gemma-4-26b-a4b-it": (0.05, 0.20),
    "gemma-4-31b-it": (0.08, 0.30),
    "gemini-3.8-flash": (0.15, 0.60),
    "gemini-3.7-flash": (0.15, 0.60),
    "gemini-4-hydrogen": (0.15, 0.60),
    "gemini-3.5-flash-lite": (0.075, 0.30),
    "gemini-3.1-flash-lite": (0.075, 0.30),
    "gemini-3.5-flash": (0.15, 0.60),
    "gemini-3.6-flash": (0.15, 0.60),
    "gemini-3-flash-preview": (0.15, 0.60),
    "gemini-2.5-flash": (0.15, 0.60),
    "gemini-2.5-pro": (1.25, 10.00),
}

FALLBACK_MODELS: tuple[str, ...] = (
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemma-4-26b-a4b-it",
    "gemini-4-hydrogen",
)

QA_SYSTEM_PROMPT = (
    "You are a financial research analyst answering multi-hop filing questions from SEC Form 10-K excerpts "
    "(and any traversed knowledge graph paths provided). Cite supporting sources inline using bracketed numbers "
    "[1], [2], etc. matching the numbered filing excerpts. Trace and explain how the entities, standards, regulators, "
    "or financial figures across all cited excerpts link step by step from the text, naming each filing and fiscal year. "
    "Even when two companies are bridged through a shared agency, standard, or topic, summarize each company's facts "
    "and how they relate across the excerpts. Only state insufficient evidence if the key company or metric is absent from every excerpt."
)


class LLMRateLimitError(RuntimeError):
    """Raised when all Gemini fallback models are exhausted by rate limits."""


@dataclass(frozen=True)
class LLMReply:
    text: str
    input_tokens: int
    output_tokens: int
    latency_ms: float
    cost_usd: float


def compute_cost_usd(model: str, input_tokens: int, output_tokens: int) -> float:
    in_price, out_price = GEMINI_PRICES_PER_M.get(model, (0.15, 0.60))
    return (input_tokens * in_price + output_tokens * out_price) / 1_000_000.0


def _is_retryable_error(exc: Exception) -> bool:
    msg = str(exc).upper()
    return any(tok in msg for tok in ("429", "RESOURCE_EXHAUSTED", "503", "UNAVAILABLE", "504", "DEADLINE_EXCEEDED", "TIMED OUT", "TIMEOUT"))


class KayaLLM:
    def __init__(self, settings: Settings | None = None):
        self.settings = settings or get_settings()
        http_opts = types.HttpOptions(
            timeout=65_000,
            retry_options=types.HttpRetryOptions(attempts=1),
        )
        self.client = genai.Client(
            api_key=self.settings.gemini_api_key,
            http_options=http_opts,
        )
        extra_keys = [
            k
            for k in (self.settings.gemini_api_keys or ())
            if k and k != self.settings.gemini_api_key
        ]
        self._backup_clients = [
            genai.Client(api_key=key, http_options=http_opts) for key in extra_keys
        ]
        self.model = self.settings.llm_model

    def _model_candidates(self) -> list[str]:
        seen: list[str] = [self.model]
        for candidate in FALLBACK_MODELS:
            if candidate not in seen:
                seen.append(candidate)
        return seen

    def _generate_with_retry(
        self,
        contents: str,
        *,
        system_instruction: str | None = None,
        temperature: float = 0.0,
        max_output_tokens: int = 1536,
    ) -> tuple[object, str]:
        candidates = self._model_candidates()
        clients = [self.client, *self._backup_clients]
        last_exc: Exception | None = None
        for client in clients:
            for model in candidates:
                is_gemma = "gemma" in model.lower()
                supports_thinking_zero = "gemini" in model.lower() and "lite" not in model.lower()
                effective_contents = f"{system_instruction}\n\n{contents}" if (is_gemma and system_instruction) else contents
                cfg_kwargs: dict[str, object] = {
                    "temperature": temperature,
                    "max_output_tokens": max(max_output_tokens, 2048) if is_gemma else max_output_tokens,
                }
                if system_instruction and not is_gemma:
                    cfg_kwargs["system_instruction"] = system_instruction
                if supports_thinking_zero:
                    cfg_kwargs["thinking_config"] = types.ThinkingConfig(thinking_budget=0)
                config = types.GenerateContentConfig(**cfg_kwargs)
                for sub_attempt in range(2):
                    try:
                        resp = client.models.generate_content(
                            model=model,
                            contents=effective_contents,
                            config=config,
                        )
                        return resp, model
                    except Exception as exc:
                        last_exc = exc
                        msg = str(exc)
                        if not _is_retryable_error(exc):
                            raise
                        if "PerDay" in msg or "404" in msg or "NOT_FOUND" in msg:
                            break
                        if sub_attempt == 0:
                            time.sleep(5.0)
        raise LLMRateLimitError(f"Gemini quota exhausted across {candidates}: {last_exc}") from last_exc

    def answer(self, question: str, context: str, *, system_prompt: str = QA_SYSTEM_PROMPT) -> LLMReply:
        prompt = f"Context from SEC 10-K filings:\n{context}\n\nQuestion: {question}\n\nAnswer concisely and accurately with exact numbers, dates, and filing sources:"
        t0 = time.perf_counter()
        resp, used_model = self._generate_with_retry(
            prompt,
            system_instruction=system_prompt,
            temperature=0.0,
            max_output_tokens=1536,
        )
        latency_ms = (time.perf_counter() - t0) * 1000.0
        usage = resp.usage_metadata
        in_tok = int(getattr(usage, "prompt_token_count", 0) or 0)
        out_tok = int(getattr(usage, "candidates_token_count", 0) or 0)
        text = (resp.text or "").strip()
        return LLMReply(
            text=text,
            input_tokens=in_tok,
            output_tokens=out_tok,
            latency_ms=latency_ms,
            cost_usd=compute_cost_usd(used_model, in_tok, out_tok),
        )

    def judge_verdict(self, question: str, gold_answer: str, candidate_answer: str) -> tuple[str, str, int, int, float]:
        """Grade candidate_answer against gold_answer as 'correct', 'partial', or 'wrong'."""
        judge_prompt = (
            "Grade the candidate financial answer against the gold reference answer.\n"
            "Rules:\n"
            "- 'correct': captures the key entities, figures/percentages, temporal facts, and conclusion.\n"
            "- 'partial': gets part of the multi-hop answer right (e.g., one company/year) but misses another hop or number.\n"
            "- 'wrong': incorrect figures, misses the answer, or states insufficient evidence when gold has an answer.\n\n"
            f"Question: {question}\n"
            f"Gold Answer: {gold_answer}\n"
            f"Candidate Answer: {candidate_answer}\n\n"
            "Respond on line 1 with ONLY one word: correct, partial, or wrong.\n"
            "Line 2: one brief sentence explaining why."
        )
        resp, used_model = self._generate_with_retry(
            judge_prompt,
            temperature=0.0,
            max_output_tokens=256,
        )
        usage = resp.usage_metadata
        in_tok = int(getattr(usage, "prompt_token_count", 0) or 0)
        out_tok = int(getattr(usage, "candidates_token_count", 0) or 0)
        raw = (resp.text or "").strip().splitlines()
        label = raw[0].strip().lower() if raw else "wrong"
        if label not in {"correct", "partial", "wrong"}:
            if "correct" in label:
                label = "correct"
            elif "partial" in label:
                label = "partial"
            else:
                label = "wrong"
        reason = " ".join(raw[1:]).strip() if len(raw) > 1 else ""
        return label, reason, in_tok, out_tok, compute_cost_usd(used_model, in_tok, out_tok)
