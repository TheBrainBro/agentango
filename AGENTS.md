# Agentango contributor instructions

Agentango is a visual, local-first control center for coding agents: a React canvas on top of a
local Django API that runs Claude Code and Codex sessions.

Read before changing code:

- [docs/PRODUCT_CONTEXT.md](docs/PRODUCT_CONTEXT.md): the product vision, UX decisions and limits
  set by the maintainer.
- [docs/architecture.md](docs/architecture.md): how sessions, events and providers work today.
- [docs/coordination.md](docs/coordination.md): how agents send work to each other.
- [docs/api.md](docs/api.md): the local HTTP API and the event stream.
- [CONTRIBUTING.md](CONTRIBUTING.md): setup, branches, commits and pull requests.
- The GitHub issue you are working on.

## Commands

```sh
make start          # the installed app on 127.0.0.1:8765, with its data in ~/.agentango
make desktop        # the macOS desktop app, installed in /Applications (needs Rust)
make energy         # the processor that the open desktop app uses, by process
make install        # frontend packages and backend/.venv
make migrate        # create or update the development database
make dev            # API on 127.0.0.1:8000 and frontend on 127.0.0.1:5173
make check          # lint, tests and build: run it before every pull request
make format         # format the backend with ruff
```

One backend test: `cd backend && .venv/bin/python manage.py test agents.tests.test_runtime`.
One frontend test: `cd frontend && npx vitest run src/runtime/session.test.ts`.
Desktop app tests: `cd desktop/src-tauri && cargo test`.

## Layout

```
backend/config/             Django settings, URLs and ASGI entry point
backend/agents/models/      domain models, all scoped to a project
backend/agents/api/         REST views, serializers, errors and origin checks
backend/agents/services/    event writer, event stream, coordination, agent lifecycle, simulator
backend/agents/mcp/         tools that the agents use to work together
backend/agents/runtime/     provider processes: Claude Code, Codex and their supervisor
backend/agents/tests/       backend tests, with a mock Codex App Server
frontend/src/api/           HTTP client, API types and event stream
frontend/src/runtime/       runtime contract and the projection of events into agents
frontend/src/coordination/  what the agents send to each other and the issues they claim
frontend/src/canvas/, focus/, inbox/, inspector/, onboarding/, settings/   the views
desktop/                    the Tauri desktop app: starts the backend, window, menu bar icon
docs/                       product context, architecture and API
```

## Code rules

- Django is the source of truth. The browser only stores layout, visual relationships and UI
  preferences.
- Every query and command is scoped to a project. Never trust an id without its project.
- Runtime state changes only by appending events with `append_events`, never by editing rows.
- Never run a provider CLI or wait for a process inside a database transaction: SQLite has one
  writer, so it would stop every other agent.
- Imports go at the top of the file. The only exceptions are unavoidable, with a comment saying why.
- Text in the interface is in English.
- A bug fix comes with a test that fails without it.
- Update the docs in the same pull request when behavior, commands or the API change.

## Boundaries

- Never silently merge, push protected branches (`main`, `develop`), deploy or intercept provider
  credentials.
- Never delete SQLite `-wal` or `-shm` files while the backend is running. Stop the backend
  cleanly before handling SQLite sidecar files.
- Keep customer-specific data out of committed examples and public artifacts.
- Preserve unrelated changes. Use isolated work branches or worktrees where appropriate.
- Look for an existing GitHub issue before proposing a new one, and do not duplicate the roadmap.
- Do not modify the maintainer's earlier `ai-orchestration` repository.
- The license is Apache-2.0. Do not copy third-party or BrainBro source (AGPL-3.0, incompatible)
  without verifying its license and the maintainer's intent. Provider logos follow
  [docs/branding.md](docs/branding.md), and security reports [SECURITY.md](SECURITY.md).
- Verify lint, tests and build, and say which ones you ran. Clearly distinguish simulated behavior
  from real integrations.

## Language

Code, issues, pull requests and documentation are in English. Talk to Carlos in Spanish if
requested.
