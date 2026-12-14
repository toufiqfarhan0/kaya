.PHONY: up down health doctor setup-data baselines ingest eval load test lint

up:
	docker compose up -d --wait hydradb

down:
	docker compose down

health:
	uv run python -m kaya.db health

doctor:
	uv run python -c "from kaya.config import get_settings; from kaya.db import HydraHTTPClient; s=get_settings(); print('namespace:', s.namespace, 'llm:', s.llm_model, 'api_key:', bool(s.gemini_api_key), 'hydradb_ready:', HydraHTTPClient(s).ready())"
	uv run ruff check kaya eval tests
	uv run pytest -v

setup-data:
	uv run python -m kaya.data download

baselines:
	uv run python -m eval.run_baselines

ingest:
	uv run python -m kaya.ingest

eval:
	uv run python -m eval.run_eval
	uv run python -m eval.report

load:
	uv run python -m eval.load_test --host http://127.0.0.1:8000 --concurrency 4 --requests 8

test:
	uv run pytest

lint:
	uv run ruff check kaya eval tests
