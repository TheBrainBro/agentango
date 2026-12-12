# Agentango

A visual, local-first control center for collaborative coding agents. Agentango is part of the BrainBro ecosystem, with optional BrainBro integration.

## Current status

The repository contains the first development bootstrap:

- React, TypeScript, Vite, Tailwind CSS and XYFlow frontend.
- Django REST Framework ASGI backend with local SQLite configuration.
- Frontend and backend linting and automated tests.
- A simulated visual prototype for product feedback.

The prototype does not connect to provider sessions, GitHub, Git operations or native notifications. Provider marks are provisional glyphs, not official logos.

## Visual canvas

The demo canvas provides project and repository context, independently draggable agent nodes, accessible zoom and pan controls, a subtle spatial grid and three semantic zoom levels. Agent positions, relationships and viewport are stored locally in the browser with a versioned schema. Invalid saved state falls back to the bundled generic demo layout.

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
- License selection remains a maintainer decision.

See [docs/PRODUCT_CONTEXT.md](docs/PRODUCT_CONTEXT.md) and the [GitHub roadmap](https://github.com/TheBrainBro/agentango/issues).
