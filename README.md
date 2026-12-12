# Agentango

A visual, local-first control center for collaborative coding agents. Agentango is part of the BrainBro ecosystem, with optional BrainBro integration.

## Current status

The repository contains the first development bootstrap:

- React, TypeScript, Vite, Tailwind CSS and XYFlow frontend.
- Django REST Framework ASGI backend with local SQLite configuration.
- Frontend and backend linting and automated tests.
- A persistent visual workspace backed by the local Django API.
- A normalized provider runtime contract, persistent test runtime, Claude Code sessions and Codex
  App Server sessions.
- Persistent project, repository, agent, session, event and environment graph models.
- A project-scoped REST API and Server-Sent Events stream with durable replay.

The application connects to locally installed Claude Code through Anthropic's official Python Agent
SDK and to Codex through its App Server JSON-RPC protocol. It does not yet connect to GitHub, Git
operations or native notifications. Provider marks are provisional glyphs, not official logos.

## Runtime

The frontend uses a provider-neutral runtime contract for session start, instructions, cancellation,
approvals, capabilities and ordered events. Django implements that contract with a persistent internal
test runtime, a Claude Code provider and a Codex provider. Claude Code runs as one SDK-managed
subprocess per active Agentango session. Codex runs one local `codex app-server --stdio` subprocess
per active session and uses the v2 thread and turn lifecycle. Agentango checks availability through
the providers' official CLI status commands; it never reads or stores provider credentials.

Codex command execution and file change requests are routed to Agentango as explicit approvals. The
App Server request remains pending until the user approves or rejects it. Agentango requests Codex
rate-limit snapshots and publishes only fields returned by the server, including supported reset times
and utilization. Missing quota fields remain unavailable and are never estimated.

Runtime data is marked as simulated at the point of use. Unsupported capabilities are shown as unavailable rather than estimated. Commands and event subscriptions are project-scoped, and mismatched project, agent and session identifiers are rejected.

Django is always the canonical source for projects, repositories, agents, sessions, ordered events, messages and approvals. The frontend reconnects through a Server-Sent Events stream and replays missed events by durable project cursor. Browser storage remains limited to visual layout, visual relationships and UI preferences.

## Persistent domain

Django uses stable UUID identifiers for projects, repositories, agents, sessions, events and configurable environment graphs. Runtime event fields map to the normalized frontend contract: `Event.id` is `eventId`, `session_sequence` is the session-local `sequence`, and the additional `project_sequence` is a durable project cursor for future replay.

Event writes use a transaction to reserve session and project sequences and update message or approval projections atomically. Events are the canonical history. Messages and approvals provide queryable projections for future Focus and Inbox integration. Usage records, artifacts, coordination delivery and handoff semantics remain deferred until their contracts are defined.

Every operational model carries or validates project ownership. Cross-project agent, repository, session, event, approval and environment graph references are rejected by model validation and the event writer resolves all identities inside the requested project scope.

SQLite is configured with foreign keys, a 20-second busy timeout, WAL journaling and `synchronous=NORMAL`. Runtime integrations should append complete event batches rather than create a transaction for every streamed token. The current writer prepares durable ordering but does not expose transport or replay APIs.

## Visual canvas

The canvas provides project and repository context, independently draggable agent nodes, accessible zoom and pan controls, a subtle spatial grid and three semantic zoom levels. Agent positions, visual relationships and viewport are stored locally in the browser with a versioned schema. Domain and runtime data always reload from Django.

Provider marks remain Agentango-specific placeholders while redistribution terms for official assets and the project license are undecided.

An empty installation opens a persistent setup flow for the first project, codebase, agent and task. Additional agents can be created from the toolbar at the center of the current view or from the canvas context menu at an exact position. Runtime implementation details remain hidden from the product-facing forms.

The interface uses dark mode by default. Dark and light preferences can be changed in Settings and are stored locally in the browser.

Selecting an agent opens a centered inspector with Activity and Environments sections and a direct route to Focus. The inspector can be docked to the right without losing the active tab or unsent drafts, and each agent keeps its own in-memory inspector state for the current browser session. Agents are reusable identities: completing a task leaves the agent idle, and assigning another task starts a new persistent session. Environment configuration and handoff delivery remain deferred.

Focus provides a dedicated project view for one agent with its current task, persistent conversation and activity, and a task composer. Inbox projects persistent approvals from Django. Opening an item navigates to the related Focus context without approving or changing any external system by itself. The active view, project and Focus selection are stored locally with a versioned schema, while unsent drafts remain limited to the current browser session.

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

Start the backend and frontend together:

```sh
make migrate
make dev
```

The API binds only to `127.0.0.1:8000`, and Vite prints the frontend URL. Stop both processes with `Ctrl+C`.

To run them separately, start the backend:

```sh
make migrate
make dev-backend
```

Verify the backend with:

```sh
curl http://127.0.0.1:8000/api/health/
```

Then start the frontend in a second terminal:

```sh
make dev-frontend
```

Open the local URL printed by Vite. Django is always the canonical data source. On an empty database,
the application asks for the first project, codebase, agent and instruction. Install and authenticate at
least one provider before creating the first agent. For Claude Code, run `claude auth login`. For Codex,
run `codex login`. Full process recovery after restarting Agentango and worktrees remain unavailable.

Claude Code permissions are never granted automatically. Requests appear in Inbox and the active agent views, where they can be approved or rejected. A successful Claude turn remains available for follow-up input. Agentango persists the Claude session ID for explicit resume, but automatic recovery after an Agentango restart remains deferred.

Codex follows the same explicit approval boundary. A successful turn remains available for follow-up
input, and Agentango persists the Codex thread ID for explicit resume. Agentango does not import
arbitrary external Codex threads or recover running App Server processes after a restart.

Each agent stores its provider model, reasoning effort and approval preference. The creation and first
project flows expose only the options supported by the selected provider. `Ask every time` is the
default. `Auto review safe actions` uses the provider's native review mode without disabling its
sandbox or granting blanket permission. Pending approvals remain visible in Inbox, Focus and the
Canvas agent inspector, and can be resolved without leaving the agent's conversation.

Focus presents provider activity as a conversation-oriented timeline. Internal hook transport events
are hidden, while tool use, commands, file updates and provider-supplied reasoning summaries are
shown with readable labels. Agentango never invents reasoning or exposes hidden chain-of-thought.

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
- Provider quota values must be supported or marked unavailable. SDK cost fields are estimates, not billing data.
- Versioned, project-scoped coordination protocol.
- Django domain history is canonical; browser state is only for layout and UI preferences.
- Project-scoped REST resources and SSE replay use durable project cursors.
- License selection remains a maintainer decision.

See [docs/PRODUCT_CONTEXT.md](docs/PRODUCT_CONTEXT.md) and the [GitHub roadmap](https://github.com/TheBrainBro/agentango/issues).
