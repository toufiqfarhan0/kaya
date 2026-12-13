.PHONY: up down health setup-data baselines ingest eval test lint

up:
	docker compose up -d --wait hydradb

down:
	docker compose down

health:
	uv run python -m kaya.db health

setup-data:
	uv run python -m kaya.data download

baselines:
	uv run python -m eval.run_baselines

ingest:
	uv run python -m kaya.ingest

eval:
	uv run python -m eval.run_eval
	uv run python -m eval.report

test:
	uv run pytest

lint:
	uv run ruff check kaya eval tests
