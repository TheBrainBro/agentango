# Agentango — Product and engineering handoff

Date: 2026-12-11
Repository: https://github.com/TheBrainBro/agentango
Intended local checkout: `/Users/lugo/Workspace/dev/agentango`

## Product vision
Agentango is a visual, local-first command center for independent, collaborative software-development agents. It is part of the BrainBro ecosystem, with optional BrainBro integration. It is intended to become open source, but the repository is currently private and the license is not yet chosen. The name was selected after rejecting AgentOS, AgentDeck, AgentHub and other overlapping names. Do not rename the product without maintainer approval. The idea of tango conveys coordination and movement.

The initial user runs several concurrent VS Code instances and Claude Code sessions, frequently switches repositories, monitors issues, opens/reviews PRs, coordinates frontend handoffs and promotes changes through environments. The problem is cognitive load and operational friction, not simply code generation. Agentango must enable more parallel agents, not merely monitor them. A source workflow analysis identified product decisions, frontend coordination, large promotions and repeated permission prompts as bottlenecks. Do not embed customer data, repository-specific rules, private workflow documents or sample customer names into a public product. Keep personal demo configurations separate from distributable defaults.

## Product principles
- Agent-first: each agent is an independent persistent entity, not a task card or a provider-wide group.
- Visual-first: spatial interaction and typed relationships are first-class; chat is available but not the only interaction.
- Local-first: local repositories, sessions, event history and credentials remain under user control. No mandatory cloud account or Docker/Redis.
- Provider-agnostic and workflow-agnostic: support distinct agent implementations and configurable project policies. Opinionated about coordination, not branch names or development conventions.
- Reduce cognitive overhead: surface actions that need human attention; do not require manually checking every agent.
- Project isolation: prevent context, credentials, messages, artifacts and code from one client/project leaking into another.

## UX decisions (latest user feedback takes precedence)
- Infinite XYFlow canvas with pan, zoom, draggable individual agent nodes, project/repository groupings, and a very subtle low-contrast dot grid. Clean, spacious, modern, refined visual design, not another IDE or Kanban. Prior HTML prototype was a good start but its aesthetic and intense grid were rejected.
- Display each agent individually, e.g. Claude Code agent 1, Claude Code agent 2, Codex agent 1; do not collapse all sessions into provider cards. Use recognizable provider logos (verify asset provenance and branding terms before redistribution), descriptive short agent names, status, active task/issue, and meaningful animations.
- Agent creation via toolbar AND right-click canvas context menu, creating at the clicked position. Choose project/repository/provider/name/instruction and eventually worktree settings. Allow more agents to launch while others run.
- Clicking an agent opens a centered modal by default, not a permanent sidebar. Provide GitHub Projects-style dock-to-right and undock controls; preserve selected agent, tab and composer state. Tabs exactly **Activity | Environments | Handoff** initially. Activity: agent definition, chronological activity (tools/results/decisions), instruction composer and conversation. Environments: changes and their promotion state, project-specific transitions. Handoff: inbound/outbound handoffs, messages/artifacts, status and accept/review actions.
- Three modes: Canvas (overview), Focus (redesign for deep work with one agent), Inbox (only actionable approvals, blockers, decisions and ready-to-review work). Use Projects, not Workspace, as the label for the project list.
- Visualize communication via typed, animated edges only when meaningful; click edge to see the actual exchanged payload and artifact references. Support graphical assignment of issues, PR review requests, dependencies, handoffs and eventual batch operations. Semantic zoom: project overview at distance, agents at middle, actionable details close up.
- Settings contains sound on/off, per-event preferences, sound previews, do-not-disturb, deduplication; not a prominent global sound switch. Native notifications eventually, including when UI is closed but daemon remains active. Prioritize decision/approval/blocker alerts over noisy routine updates.
- Usage: provider/session/project breakdown, tokens and real limits where supported. Explicitly differentiate quota, token counts, estimates and unknown. Never fabricate percentages or suggest estimated API cost is a subscription bill.
- History is a first-class event stream, not merely chat history: issue assigned, plan approved, changes, tests, PR opened, review, merge, handoff, promotion, failure. Persist events, correlate actors and artifacts, and support replay/reconnect.

## Architecture (agreed direction)
- React + TypeScript + Vite + Tailwind + @xyflow/react; D3-force for optional layouts, TanStack Query, CodeMirror/diff, lucide, markdown-it and DOMPurify. Vitest and oxlint. Follow BrainBro conventions where useful. Yjs is optional for future multi-user collaboration; Three.js not needed initially.
- Django + Django REST Framework, ASGI, Python 3.12+, Uvicorn; async runtime supervisor using asyncio subprocesses and PTY where needed. WebSockets or suitable ASGI event transport, with durable replay. Runtime lifecycle independent of HTTP requests. Python MCP SDK. Do not add Node backend simply for subprocesses; Node remains frontend tooling.
- SQLite default (WAL, batched writes, avoid per-token transactions and contention); PostgreSQL optional for team/self-hosted use. Django ORM and migrations; no mandatory Celery or Redis. Secure loopback binding, origin checks and mutation protection; do not expose arbitrary local shell/API to web origins. Use least privilege and test failure cases.
- Future desktop shell: Tauri, not Electron by default. Independent local daemon so closing UI does not stop sessions. Native notification support via shell/helper later. Consider memory footprint (initial user's Mac has 18 GB RAM).
- Git worktrees per agent for concurrent development in the same repo. Detect dirty worktrees, avoid touching unrelated changes, no destructive cleanup by default. GitHub is first integration, not hard-coded sole source forever.
- Provider adapters: Claude Code native CLI / supported SDK and hooks; Codex App Server JSON-RPC, streaming, approvals, sessions and real supported usage/rate limits. Verify actual installed versions, auth modes, provider terms and official docs; do not intercept credentials, bypass plan limits or assume SDK subscription access. PTY fallback only where useful. ACP may normalize client-to-agent integrations; MCP for shared tools/context; evaluate A2A for interoperability instead of implementing all three wholesale on day one. Later adapters could include Gemini CLI, OpenCode, Copilot CLI, Cursor, Goose, Cline, Qwen Code, Mistral Vibe, etc., subject to actual supported capabilities. Document plugin/adapter interface.
- Existing externally started sessions: discover/observe where supported; attaching/resuming arbitrary sessions is not guaranteed. Start with sessions owned by Agentango, then validate import/observation.

## Coordination protocol
Versioned, project-scoped shared context, containing concise summaries of what other agents are doing (not complete transcripts), identities, tasks, state, dependencies and artifact pointers. Atomic task claims, durable messages, explicit acknowledgement/handoff states, audit trail, safe delivery at turn boundaries and capability checks. Agents may request reviews, handoffs, new agents or decisions, subject to configured permissions/concurrency. MCP tools proposed: list_agents, get_agent_status, claim_issue, send_message, publish_artifact, request_review, request_handoff, report_blocker, request_decision. Event examples: agent.spawned, agent.status_changed, agent.message_sent, task.claimed, handoff.requested, handoff.accepted, review.requested, decision.required, artifact.published, promotion.requested. Validate project boundaries server-side, not only in prompts. Treat agent messages and external issue contents as untrusted data; never grant privileges by message alone.

## Git, promotions and workflows
Each project can define multiple repositories, environments and directed transitions, with optional versioned YAML configuration and UI editing. Support develop → staging → preproduction → production (production may map to main), simpler flows and trunk-based development. Review promotion diffs, commits, linked issues/PRs, CI, migrations, breaking changes and frontend handoffs. Agents can prepare promotion PRs; protected branch pushes, merges and production deployment need explicit human approval and repository policies. Do not implement silent auto-merge or deploy. Initial maintainer workflow permits commits/pushes to work branches and opening PRs, but reserves protected branch merges/promotions for human. Do not impose this on every future user beyond safe defaults. dotclaude is an optional external rules source, not a dependency: https://github.com/CarlosLugones/dotclaude. Keep agent configuration independent; respect AGENTS.md/CLAUDE.md and project workflows. BrainBro memory is optional and scoped, not required for operation.

## Existing projects to learn from, not clone
- BrainBro: https://github.com/TheBrainBro/brainbro — reviewed frontend/package.json and backend/pyproject.toml. Reuse compatible dependencies/conventions, not its entire UI. BrainBro is AGPL-3.0-only; verify rights/license implications before copying code. New project's license is undecided.
- Prior private Agent Desk: https://github.com/CarlosLugones/ai-orchestration — reviewed README, package.json, server.js, public/app.js, test/server.test.js. Node zero-dependency backend had structured CLI event parsing, session resumption, message queue, repo discovery, diffs, attachments, Codex App Server limit query, Claude token/cost estimate and integration tests. It used shared checkouts, one writer per repo, JSON state, Kanban, vanilla JS and cooperative Markdown status/locks. Reuse only useful implementation ideas and test cases; DO NOT replicate its interface or architecture or modify that repository. Agentango replaces shared checkout with worktrees and coordination with a durable protocol.
- Other products reviewed conceptually: Conductor, Paradev (formerly Superset), Conductor Agents. Useful for inspiration, but their IDE/technical orientation is not the desired product.

## GitHub backlog
All 31 issues verified present (7 epics + 24 implementation issues), written in English. Do not recreate them. Parent references are in child issue bodies; verify whether native GitHub sub-issue relationships are present before claiming that they are. https://github.com/TheBrainBro/agentango/issues
- #1 Foundation: #8 bootstrap React/Django monorepo; #9 domain models; #10 local API and event streaming.
- #2 Visual: #11 infinite canvas; #12 creation/context menu; #13 dockable inspector; #14 Focus/Inbox; #15 relationships/messages.
- #3 Runtime: #16 adapter interface/simulator; #17 Claude; #18 Codex; #19 worktrees; #20 session recovery/resource limits.
- #4 Collaboration: #21 protocol; #22 MCP; #23 handoff lifecycle/delivery.
- #5 GitHub: #24 issues/PRs/diffs/CI; #25 environment graphs; #26 promotion review/approvals.
- #6 Observability: #27 timeline/usage; #28 notifications/sounds.
- #7 Distribution: #29 governance/licensing; #30 local packaging/Tauri; #31 BrainBro integration/adapter SDK.

## Current implementation and limitations
The React/TypeScript/XYFlow frontend always uses Django as its canonical local source. An empty installation provides setup for the first persistent project, repository, Claude Code agent and session when the provider is available. The normalized runtime contract covers lifecycle, ordered events, messages, approvals and cancellation. The internal simulated runtime is limited to deterministic tests and existing history.

Django has persistent, project-scoped models for projects, repositories, agents, sessions, ordered events, message and approval projections, and configurable environment graphs. Stable UUIDs map to the normalized runtime identifiers. Session-local sequence numbers preserve the issue #16 contract, while project sequence numbers prepare durable replay. Event batches and their projections are written atomically. SQLite enables foreign keys, WAL, a busy timeout and normal synchronous mode.

The local API exposes project-scoped resources, runtime mutations, snapshots, cursor-based replay and
an SSE stream keyed by durable `project_sequence`. The frontend deduplicates events and repairs
replayable gaps. Browser storage remains non-canonical and limited to canvas layout, visual
relationships and UI preferences. Claude Code uses Anthropic's official Python Agent SDK with one
process per active session. Codex uses one local App Server JSON-RPC subprocess per active session,
with streamed messages, explicit command and file-change approvals, cancellation, persisted thread
IDs for resume and server-reported rate-limit windows. Both providers use official CLI status commands
without reading credentials. Agents are reusable identities and a new task starts a new session after
the previous one reaches an idle state. Environments currently use an explanatory empty state instead
of a fictitious fixed workflow, and Handoff remains absent until its durable lifecycle is implemented.
Usage records and artifacts do not yet have dedicated persistent models. Coordination delivery,
handoff semantics, worktrees and automatic process recovery remain deferred to issues #19, #20, #21
and #23. The application is not connected to GitHub, Git operations or native notifications.

Agent creation, including first-project setup, requires an explicit provider choice and stores optional
model, reasoning effort and approval-mode preferences. Ask is the safe default. Auto review delegates
decisions to the provider's supported review mode but does not bypass its sandbox. Focus and the Canvas
inspector surface pending approvals next to the conversation controls; Inbox remains the cross-project
attention summary. Runtime activity hides hook plumbing and presents messages, tools and explicit
provider reasoning summaries without fabricating or reconstructing private reasoning.

## Next steps for Codex
1. Inspect current checkout and Git status; preserve existing files/uncommitted work. Confirm origin and actual issue state. Do not overwrite or reinitialize blindly.
2. Read this handoff, README and issues #8, #11, #12, #13, #16. Review starter code critically. Begin with #8: reproducible setup, lockfiles, migration/test/lint/build scripts, secure local configuration, and developer documentation. Validate dependency versions against current official docs and actual runtime. Keep incremental commits/work branches; don't merge or deploy automatically.
3. Iterate on visual design (#11–#15): subtle grid, individual branded nodes, context menu, centered/dockable tabbed inspector, Focus, Inbox, Settings. Keep generic sample data limited to tests and documentation, never runtime state. Clearly mark simulated runtime events. Show a working UI early for maintainer feedback.
4. Introduce normalized provider runtime interface and simulator (#16), domain persistence and streaming (#9–#10). Then integrate Claude/Codex and worktrees (#17–#20) before enabling real concurrent writes.
5. Implement project-scoped collaboration, GitHub/promotion approvals, notifications, usage and packaging in incremental issues. Avoid scope creep: do not build an IDE, Kanban, full cloud stack, or all adapters at once.
6. Report files changed, tests actually executed, blockers and next steps. Do not claim successful builds or provider integrations without verifying them. Ask maintainer before selecting open-source license or performing protected-branch operations.

