.PHONY: install start desktop energy migrate dev dev-frontend dev-backend lint format test tests build check

# Where `make start` keeps the data of the installed app.
AGENTANGO_DATA_DIR ?= $(HOME)/.agentango
FRONTEND_SOURCES := $(shell find frontend/src frontend/public -type f) frontend/index.html \
	frontend/package.json frontend/tsconfig.json frontend/vite.config.ts
CHECK_NODE = node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 20 || (a === 20 && b >= 19) ? 0 : 1)' 2>/dev/null \
	&& command -v npm >/dev/null \
	|| { echo "Agentango needs Node.js 20.19 or newer, with npm: https://nodejs.org" >&2; exit 1; }

install:
	cd frontend && npm ci
	test -x backend/.venv/bin/python || python3 -m venv backend/.venv
	backend/.venv/bin/python -m pip install -r backend/requirements.lock

# Installs what is missing, builds the interface when it changed, updates the database and runs
# Agentango until Ctrl+C. Run it again after updating the code.
start: frontend/dist/index.html backend/.venv/.installed
	AGENTANGO_DATA_DIR="$(AGENTANGO_DATA_DIR)" backend/.venv/bin/python backend/manage.py start $(START_ARGS)

frontend/node_modules/.package-lock.json: frontend/package-lock.json
	@$(CHECK_NODE)
	cd frontend && npm ci

frontend/dist/index.html: frontend/node_modules/.package-lock.json $(FRONTEND_SOURCES)
	@$(CHECK_NODE)
	cd frontend && npm run build

backend/.venv/.installed: backend/requirements.lock
	@test -x backend/.venv/bin/python || python3 -c 'import sys; sys.exit(sys.version_info < (3, 12))' 2>/dev/null \
		|| { echo "Agentango needs Python 3.12 or newer: https://www.python.org" >&2; exit 1; }
	test -x backend/.venv/bin/python || python3 -m venv backend/.venv
	backend/.venv/bin/python -m pip install -q -r backend/requirements.lock
	touch $@

# The desktop app, built from this checkout and installed in /Applications. It runs `make start`
# from here, so update the code as before: the app picks up the changes when it starts.
DESKTOP_APP := desktop/src-tauri/target/release/bundle/macos/Agentango.app
CARGO_PATH := $(HOME)/.cargo/bin
LSREGISTER := /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister

desktop: desktop/node_modules/.package-lock.json
	@[ "$$(uname)" = Darwin ] || { echo "The desktop app is only built for macOS for now." >&2; exit 1; }
	@PATH="$(CARGO_PATH):$$PATH" command -v cargo >/dev/null \
		|| { echo "The desktop app needs Rust: https://rustup.rs" >&2; exit 1; }
	cd desktop && PATH="$(CARGO_PATH):$$PATH" npm run build
	@[ -w /Applications ] || { echo "Your user cannot write to /Applications. Ask an administrator, or copy $(DESKTOP_APP) yourself." >&2; exit 1; }
	ditto "$(DESKTOP_APP)" /Applications/Agentango.app
	@# The version does not change between builds, so macOS would keep showing the old icon.
	@touch /Applications/Agentango.app
	@$(LSREGISTER) -f /Applications/Agentango.app
	@echo "Agentango.app is in /Applications."

desktop/node_modules/.package-lock.json: desktop/package-lock.json
	@$(CHECK_NODE)
	cd desktop && npm ci

# Measures the open desktop app for a few seconds. It only reads.
energy:
	@[ "$$(uname)" = Darwin ] || { echo "The desktop app is only built for macOS for now." >&2; exit 1; }
	@python3 scripts/energy.py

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
