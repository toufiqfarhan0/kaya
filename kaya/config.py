"""Configuration loader for Kaya."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
RAW_DATASET_PATH = DATA_DIR / "raw" / "finreflectkg_multihopqa.json"
EVAL_RESULTS_DIR = ROOT_DIR / "eval" / "results"

load_dotenv(ROOT_DIR / ".env")


@dataclass(frozen=True)
class Settings:
    gemini_api_key: str
    hydradb_token: str
    hydradb_bolt_uri: str
    hydradb_http_url: str
    hydradb_admin_url: str
    llm_provider: str
    llm_model: str
    embed_model: str
    namespace: str = "kaya_v2"
    gemini_api_keys: tuple[str, ...] = ()

    @classmethod
    def from_env(cls) -> Settings:
        primary_key = os.getenv("GEMINI_API_KEY", "").strip()
        keys = tuple(
            dict.fromkeys(
                k.strip()
                for k in (
                    primary_key,
                    os.getenv("GEMINI_API_KEY_1", ""),
                    os.getenv("GEMINI_API_KEY_2", ""),
                )
                if k and k.strip()
            )
        )
        return cls(
            gemini_api_key=primary_key,
            hydradb_token=os.getenv("HYDRADB_TOKEN", "local-development-token-32-bytes"),
            hydradb_bolt_uri=os.getenv("HYDRADB_BOLT_URI", "bolt://127.0.0.1:7687"),
            hydradb_http_url=os.getenv("HYDRADB_HTTP_URL", "http://127.0.0.1:8443"),
            hydradb_admin_url=os.getenv("HYDRADB_ADMIN_URL", "http://127.0.0.1:9090"),
            llm_provider=os.getenv("KAYA_LLM_PROVIDER", "gemini"),
            llm_model=os.getenv("KAYA_LLM_MODEL", "gemini-3.5-flash-lite"),
            embed_model=os.getenv("KAYA_EMBED_MODEL", "BAAI/bge-small-en-v1.5"),
            namespace=os.getenv("KAYA_NAMESPACE", "kaya_v2"),
            gemini_api_keys=keys,
        )


def get_settings() -> Settings:
    return Settings.from_env()
