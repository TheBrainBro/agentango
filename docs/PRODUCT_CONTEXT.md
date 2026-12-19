# Agentango product context

What the maintainer wants Agentango to be, and the decisions already taken. Read it before
changing product behavior. For how the code works today, see
[architecture.md](architecture.md) and [api.md](api.md). For the work that is planned, see the
[GitHub issues](https://github.com/TheBrainBro/agentango/issues).

This document describes the target, so parts of it are not built yet.

## Product vision

Agentango is a visual, local-first command center for independent, collaborative software-development agents. It is part of the BrainBro ecosystem, with optional BrainBro integration. It is open source under Apache-2.0. The name was selected after rejecting AgentOS, AgentDeck, AgentHub and other overlapping names. Do not rename the product without maintainer approval. The idea of tango conveys coordination and movement.

The initial user runs several concurrent VS Code instances and Claude Code sessions, frequently switches repositories, monitors issues, opens/reviews PRs, coordinates frontend handoffs and promotes changes through environments. The problem is cognitive load and operational friction, not simply code generation. Agentango must enable more parallel agents, not merely monitor them. A source workflow analysis identified product decisions, frontend coordination, large promotions and repeated permission prompts as bottlenecks. Do not embed customer data, repository-specific rules, private workflow documents or sample customer names into a public product. Keep personal demo configurations separate from distributable defaults.

## Product principles

- Agent-first: each agent is an independent persistent entity, not a task card or a provider-wide group.
- Visual-first: spatial interaction and typed relationships are first-class; chat is available but not the only interaction.
- Local-first: local repositories, sessions, event history and credentials remain under user control. No mandatory cloud account or Docker/Redis.
- Provider-agnostic and workflow-agnostic: support distinct agent implementations and configurable project policies. Opinionated about coordination, not branch names or development conventions.
- Reduce cognitive overhead: surface actions that need human attention; do not require manually checking every agent.
- Project isolation: prevent context, credentials, messages, artifacts and code from one client/project leaking into another.

## UX decisions (latest user feedback takes precedence)

- Infinite XYFlow canvas with pan, zoom, draggable individual agent nodes, project/repository groupings, and a very subtle low-contrast dot grid. Clean, spacious, modern, refined visual design, not another IDE or Kanban. Dragging the header of a project moves it with all its agents; the rest of its area pans the canvas. Projects stay where they are dropped, also when they overlap. Prior HTML prototype was a good start but its aesthetic and intense grid were rejected.
- Display each agent individually, e.g. Claude Code agent 1, Claude Code agent 2, Codex agent 1; do not collapse all sessions into provider cards. Use recognizable provider logos, following [branding.md](branding.md), descriptive short agent names, status, active task/issue, and meaningful animations.
- Agent and project creation via toolbar AND right-click canvas context menu, creating agents at the clicked position. A project only needs a name and a folder, and can be empty. The sidebar edits, deletes and reorders projects. Choose project/repository/provider/name/instruction and eventually worktree settings. The first task is optional: the dialog says that without it the agent stays idle until the user or another agent gives it work, and the button reads Create agent or Create and start. Dropping a connection from an agent's output on empty canvas opens agent creation at that point, in the source's project, and then the relationship dialog between both agents. The providers are cards with their logos, and the task is the main field, with the model, the effort and the approvals next to it as in the composer. Models always show their version. Allow more agents to launch while others run.
- Clicking an agent opens a centered modal by default, not a permanent sidebar. Provide GitHub Projects-style dock-to-right and undock controls; preserve selected agent, tab and composer state. Tabs exactly **Activity | Environments | Handoff** initially. Activity: agent definition, chronological activity (tools/results/decisions), instruction composer and conversation. The chat only shows the current conversation, and the previous ones are in the history of the agent, to read or to continue them. Environments: changes and their promotion state, project-specific transitions. Handoff: inbound/outbound handoffs, messages/artifacts, status and accept/review actions.
- Three modes: Canvas (overview), Focus (redesign for deep work with one agent), Inbox (only actionable errors, approvals, questions, blockers, decisions and ready-to-review work). Agents show one of three states on the canvas: Working (green), Idle (gray) or Blocked (red, with a pulsing border), which is an approval, a question, an error or a lost connection. Their project is not marked. Each agent has its own robot face, always the same one, whose eyes show the state: they look ahead when idle, move while it works and stare when blocked. The card also shows what the agent does now and, small at the bottom right, its model and the logo of the provider.
- Brand: the interface uses the logo, the mascot (only in empty places), the Inter typeface and the colors of the brand kit, without exaggeration. Tango orange is only for the main action, the selection and the focus. Violet is decoration, and the neutral colors have a slight violet tint. Green and red stay for Working and Blocked. Never recolor or deform the logo, and never show the head smaller than 32px. Details in [branding.md](branding.md).
- Use Projects, not Workspace, as the label for the project list.
- Visualize communication via typed, animated edges only when meaningful; click edge to see the actual exchanged payload and artifact references, or to delete it. The arrow follows the order of the work: in a dependency, the target waits for the source. Never show a relationship as delivered when no agent received it. Messages, handoffs and reviews are really sent. The ones that the user creates need no other approval, and the handoffs and reviews that an agent asks for wait in Inbox until the user allows them. By default the user creates relationships that last, to build workflows without drawing them again: each time the source ends a turn, the target gets what it was asked and what it answered, until the user pauses or deletes the arrow. Sending once, now, is still possible. A dependency is still only a drawing. Support graphical assignment of issues, PR review requests, dependencies, handoffs and eventual batch operations. Semantic zoom: project overview at distance, agents at middle, actionable details close up.
- Settings contains sound on/off, per-event preferences, sound previews, do-not-disturb, deduplication; not a prominent global sound switch. Native notifications eventually, including when UI is closed but daemon remains active. Prioritize decision/approval/blocker alerts over noisy routine updates.
- Usage: provider/session/project breakdown, tokens and real limits where supported. Explicitly differentiate quota, token counts, estimates and unknown. Never fabricate percentages or suggest estimated API cost is a subscription bill.
- History is a first-class event stream, not merely chat history: issue assigned, plan approved, changes, tests, PR opened, review, merge, handoff, promotion, failure. Persist events, correlate actors and artifacts, and support replay/reconnect.

## Architecture (agreed direction)

- React + TypeScript + Vite + Tailwind + @xyflow/react; D3-force for optional layouts, TanStack Query, CodeMirror/diff, lucide, react-markdown and remark-gfm. Vitest and oxlint. Follow BrainBro conventions where useful. Yjs is optional for future multi-user collaboration; Three.js not needed initially.
- Django + Django REST Framework, ASGI, Python 3.12+, Uvicorn; async runtime supervisor using asyncio subprocesses and PTY where needed. WebSockets or suitable ASGI event transport, with durable replay. Runtime lifecycle independent of HTTP requests. Python MCP SDK. Do not add Node backend simply for subprocesses; Node remains frontend tooling.
- SQLite default (WAL, batched writes, avoid per-token transactions and contention); PostgreSQL optional for team/self-hosted use. Django ORM and migrations; no mandatory Celery or Redis. Secure loopback binding, origin checks and mutation protection; do not expose arbitrary local shell/API to web origins. Use least privilege and test failure cases.
- Future desktop shell: Tauri, not Electron by default. Independent local daemon so closing UI does not stop sessions. Native notification support via shell/helper later. Keep the memory footprint low: it runs next to several agents on a laptop.
- Git worktrees per agent for concurrent development in the same repo. Detect dirty worktrees, avoid touching unrelated changes, no destructive cleanup by default. GitHub is first integration, not hard-coded sole source forever.
- Provider adapters: Claude Code native CLI / supported SDK and hooks; Codex App Server JSON-RPC, streaming, approvals, sessions and real supported usage/rate limits. Verify actual installed versions, auth modes, provider terms and official docs; do not intercept credentials, bypass plan limits or assume SDK subscription access. PTY fallback only where useful. ACP may normalize client-to-agent integrations; MCP for shared tools/context; evaluate A2A for interoperability instead of implementing all three wholesale on day one. Later adapters could include Gemini CLI, OpenCode, Copilot CLI, Cursor, Goose, Cline, Qwen Code, Mistral Vibe, etc., subject to actual supported capabilities. Document plugin/adapter interface.
- Existing externally started sessions: discover/observe where supported; attaching/resuming arbitrary sessions is not guaranteed. Start with sessions owned by Agentango, then validate import/observation.

## Coordination protocol

Versioned, project-scoped shared context, containing concise summaries of what other agents are doing (not complete transcripts), identities, tasks, state, dependencies and artifact pointers. Atomic task claims, durable messages, explicit acknowledgement/handoff states, audit trail, safe delivery at turn boundaries and capability checks. Agents may request reviews, handoffs, new agents or decisions, subject to configured permissions/concurrency. MCP tools proposed: list_agents, get_agent_status, claim_issue, send_message, publish_artifact, request_review, request_handoff, report_blocker, request_decision. Event examples: agent.spawned, agent.status_changed, agent.message_sent, task.claimed, handoff.requested, handoff.accepted, review.requested, decision.required, artifact.published, promotion.requested. Validate project boundaries server-side, not only in prompts. Treat agent messages and external issue contents as untrusted data; never grant privileges by message alone.

## Git, promotions and workflows

Each project can define multiple repositories, environments and directed transitions, with optional versioned YAML configuration and UI editing. Support develop -> staging -> preproduction -> production (production may map to main), simpler flows and trunk-based development. Review promotion diffs, commits, linked issues/PRs, CI, migrations, breaking changes and frontend handoffs. Agents can prepare promotion PRs; protected branch pushes, merges and production deployment need explicit human approval and repository policies. Do not implement silent auto-merge or deploy. Initial maintainer workflow permits commits/pushes to work branches and opening PRs, but reserves protected branch merges/promotions for human. Do not impose this on every future user beyond safe defaults. dotclaude is an optional external rules source, not a dependency: https://github.com/CarlosLugones/dotclaude. Keep agent configuration independent; respect AGENTS.md/CLAUDE.md and project workflows. BrainBro memory is optional and scoped, not required for operation.

## Existing projects to learn from, not clone

- BrainBro: https://github.com/TheBrainBro/brainbro. Reuse compatible dependencies/conventions, not its entire UI. BrainBro is AGPL-3.0-only, which Apache-2.0 code cannot include: verify the rights before copying code.
- The maintainer's earlier private prototype, `ai-orchestration`: it had CLI event parsing, session resumption, a message queue, repository discovery, diffs, attachments and usage estimates, over shared checkouts, JSON state and a Kanban board. Reuse only useful ideas and test cases. Do not replicate its interface or architecture, and do not modify that repository. Agentango replaces shared checkouts with worktrees, and Markdown coordination with a durable protocol.
- Other products reviewed conceptually: Conductor, Paradev (formerly Superset), Conductor Agents. Useful for inspiration, but their IDE/technical orientation is not the desired product.

## Scope limits

- Do not build an IDE, a Kanban board, a full cloud stack or every provider adapter at once.
- Sample data belongs in tests and documentation, never in the running application. Simulated
  events are always marked as simulated.
- Worktrees (#19) come before enabling concurrent writes to the same repository.
- The license is Apache-2.0, with a DCO sign-off for outside contributions. The maintainer decides any change to it and every operation on protected branches.
