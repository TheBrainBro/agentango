# Agentango

A visual, local-first control center for collaborative coding agents. Agentango is part of the BrainBro ecosystem, with optional BrainBro integration.

## Current status

The repository contains the first development bootstrap:

- React, TypeScript, Vite, Tailwind CSS and XYFlow frontend.
- Django REST Framework ASGI backend with local SQLite configuration.
- Frontend and backend linting and automated tests.
- A simulated visual prototype for product feedback.
- A normalized provider runtime contract and deterministic in-browser simulator.
- Persistent project, repository, agent, session, event and environment graph models.
- A project-scoped REST API and Server-Sent Events stream with durable replay.

The prototype does not connect to real provider sessions, GitHub, Git operations or native notifications. Provider marks are provisional glyphs, not official logos.

## Runtime simulator

The frontend uses a provider-neutral runtime contract for session start, resume, instructions, cancellation, approvals, capabilities and ordered events. The bundled simulator implements that contract without launching processes, reading credentials or accessing repositories. Its clock and identifier sources are injectable so automated scenarios are deterministic.

Runtime data is marked as simulated at the point of use. Unsupported capabilities are shown as unavailable rather than estimated. Commands and event subscriptions are project-scoped, and mismatched project, agent and session identifiers are rejected.

The default demo keeps its sessions in memory. Connected local mode uses Django for durable project-scoped sessions, ordered events, messages and approvals. It reconnects through a Server-Sent Events stream and replays missed events by durable project cursor. Browser storage remains limited to visual layout, visual relationships and UI preferences; stored provider sessions are never resumed by the simulator or imported as canonical domain data.

## Persistent domain

Django uses stable UUID identifiers for projects, repositories, agents, sessions, events and configurable environment graphs. Runtime event fields map to the normalized frontend contract: `Event.id` is `eventId`, `session_sequence` is the session-local `sequence`, and the additional `project_sequence` is a durable project cursor for future replay.

Event writes use a transaction to reserve session and project sequences and update message or approval projections atomically. Events are the canonical history. Messages and approvals provide queryable projections for future Focus and Inbox integration. Usage records, artifacts, coordination delivery and handoff semantics remain deferred until their contracts are defined.

Every operational model carries or validates project ownership. Cross-project agent, repository, session, event, approval and environment graph references are rejected by model validation and the event writer resolves all identities inside the requested project scope.

SQLite is configured with foreign keys, a 20-second busy timeout, WAL journaling and `synchronous=NORMAL`. Runtime integrations should append complete event batches rather than create a transaction for every streamed token. The current writer prepares durable ordering but does not expose transport or replay APIs.

## Visual canvas

The demo canvas provides project and repository context, independently draggable agent nodes, accessible zoom and pan controls, a subtle spatial grid and three semantic zoom levels. Agent positions, relationships and viewport are stored locally in the browser with a versioned schema. Invalid saved state falls back to the bundled generic demo layout. Runtime session identifiers are discarded when stored state is loaded.

Provider marks remain Agentango-specific placeholders while redistribution terms for official assets and the project license are undecided.

Agents can be created from the toolbar at the center of the current view or from the canvas context menu at an exact position. The demo requires a descriptive name, project, repository and initial instruction, but does not launch a provider session or worktree.

The interface uses dark mode by default. Dark and light preferences can be changed in Settings and are stored locally in the browser.

Selecting an agent opens a centered inspector with Activity, Environments and Handoff sections. The inspector can be docked to the right without losing the active tab or unsent drafts, and each agent keeps its own in-memory inspector state for the current browser session. Instructions, environment status and handoffs remain simulated. Demo handoffs are limited to agents in the same project.

Focus provides a dedicated workspace for one agent with its conversation and activity, an instruction composer and a simulated change summary. Inbox contains only explicit demo approvals, blockers, decisions and ready-for-review items. Opening an Inbox item navigates to the related Focus context without approving or changing any external system. The active view, project and Focus selection are stored locally with a versioned schema, while unsent drafts remain limited to the current browser session.

Canvas relationships are typed as messages, dependencies, handoffs or review requests. Dragging between agents in the same project opens a confirmation dialog for a summary and optional artifact references. Selecting a relationship shows its simulated payload, status and artifacts. Cross-project, self and duplicate relationships are rejected, and no relationship delivers a real message or changes an external system.

## Requirements

- Node.js 20.19 or newer.
- Python 3.12 or newer.
- npm 11 or newer is recommended.

Docker and Redis are not required.

## Install

```sh
make install
```

This installs frontend dependencies from `package-lock.json`, creates `backend/.venv` when needed and installs the pinned Python development dependencies.

## Run locally

Start the backend:

```sh
make dev-backend
```

The API binds only to `127.0.0.1:8000`. Verify it with:

```sh
curl http://127.0.0.1:8000/api/health/
```

In a second terminal, start the frontend:

```sh
make dev-frontend
```

Open the local URL printed by Vite.

The default URL opens the isolated demo. To use Django as the canonical local data source, open:

```text
http://127.0.0.1:5173/?mode=local
```

Connected local mode lists persistent projects, repositories and agents, and can run only the persistent Simulator provider. Create projects and repositories through the versioned API before creating agents in the UI. Real provider adapters, process recovery and worktrees remain unavailable.

## Local API and event stream

The API is rooted at `/api/v1/`. Dependent resources are nested below a project UUID. Mutations require the CSRF token returned by `GET /api/v1/csrf/`. Requests carrying an `Origin` header must use an explicitly allowed loopback origin.

Project snapshots are available from `GET /api/v1/projects/{project_id}/bootstrap/`. Ordered replay uses `GET /api/v1/projects/{project_id}/events/?afterProjectSequence={cursor}`. Live events use `GET /api/v1/projects/{project_id}/events/stream/`. Each SSE `id` is the durable `projectSequence`, and reconnect accepts `Last-Event-ID` or `afterProjectSequence`.

Development defaults allow `http://127.0.0.1:5173` and `http://localhost:5173`. Override them with the comma-separated `AGENTANGO_ALLOWED_ORIGINS` environment variable. The backend must remain bound to loopback unless a later security design explicitly changes that boundary.

## Quality checks

Run the complete local verification suite:

```sh
make check
```

Individual commands are available as `make lint`, `make test` and `make build`.

## Architecture constraints

- Agent-first, visual-first, provider-agnostic and workflow-agnostic.
- Local SQLite default, with PostgreSQL as a later option.
- No mandatory Docker, Redis or cloud account.
- Separate worktrees for concurrent real agent sessions.
- No silent protected-branch merge or deployment.
- Provider quota values must be supported or marked unavailable.
- Versioned, project-scoped coordination protocol.
- Django domain history is canonical; browser state is only for layout and UI preferences.
- Project-scoped REST resources and SSE replay use durable project cursors.
- License selection remains a maintainer decision.

See [docs/PRODUCT_CONTEXT.md](docs/PRODUCT_CONTEXT.md) and the [GitHub roadmap](https://github.com/TheBrainBro/agentango/issues).
