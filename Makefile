.PHONY: install migrate dev dev-frontend dev-backend lint format test tests build check

install:
	cd frontend && npm ci
	test -x backend/.venv/bin/python || python3 -m venv backend/.venv
	backend/.venv/bin/python -m pip install -r backend/requirements.lock

migrate:
	backend/.venv/bin/python backend/manage.py migrate

dev:
	$(MAKE) --no-print-directory -j2 dev-backend dev-frontend

dev-frontend:
	cd frontend && npm run dev

dev-backend:
	backend/.venv/bin/python backend/manage.py migrate --check
	cd backend && .venv/bin/python -m uvicorn config.asgi:application --host 127.0.0.1 --port 8000 --timeout-graceful-shutdown 5

lint:
	cd frontend && npm run lint
	cd backend && .venv/bin/ruff check .
	cd backend && .venv/bin/ruff format --check .
	cd backend && .venv/bin/python manage.py makemigrations --check --dry-run

format:
	cd backend && .venv/bin/ruff check --fix . && .venv/bin/ruff format .

test:
	cd frontend && npm test
	cd backend && .venv/bin/python manage.py test

tests: test

build:
	cd frontend && npm run build

check: lint test build
