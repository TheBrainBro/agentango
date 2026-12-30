# Architecture

How Agentango works today. The target and the reasons behind it are in
[PRODUCT_CONTEXT.md](PRODUCT_CONTEXT.md).

```
Browser (React, XYFlow)
   |  REST commands                ^  Server-Sent Events
   v                               |
Django API (ASGI, 127.0.0.1) -------> SQLite (events and their projections)
   |
   v
Runtime supervisor ---> at most one provider process per active session
                          Claude Code (Python Agent SDK)
                          Codex (`codex app-server --stdio`)
```

It runs in two ways:

- **`make start`**, to use it: `manage.py start` serves the API and the built interface in one
  Uvicorn process on `127.0.0.1:8765`. `AGENTANGO_DATA_DIR`, `~/.agentango` by default, holds the
  database and the secret key. Before it listens, the command checks the port, copies the database
  of `make dev` the first time, backs up the database when migrations are pending and applies them.
- **`make dev`**, to work on it: the API on `127.0.0.1:8000` and Vite on `127.0.0.1:5173`, with its
  database in `backend/db.sqlite3`. Without `AGENTANGO_DATA_DIR` the backend does not serve the
  interface.

The desktop app in `desktop/` is a Tauri 2 shell around `make start`. It runs `make start` from
the checkout it was built from, through the login shell of the user, in its own process group, and
loads the interface from `http://127.0.0.1:8765` once `/api/health/` answers. If Agentango already
answers there, it only opens the window. Closing the window hides it; quitting sends `SIGINT` to the
group of the backend it started, as `Ctrl+C` does. While the interface is open, the app watches the
backend every 2 seconds: the process of the one it started, or `/api/health/` of one started in a
terminal, which must miss 3 checks in a row. When it stops, the window goes back to the page of
the app (`desktop/loading/`), with the problem in the URL fragment and a button that starts the
backend again; if the window is not in front, a native notification says so. That page stays in
the history of the window, so the interface cancels Backspace outside text fields, which WebKit
would take as going back. If the page shows anyway with nothing to wait for, or with an old
problem from the history, the app opens the interface again when the backend answers. A plain
click does nothing on a link that asks for a new window, so in the app the interface catches clicks
on links to other sites and opens them in the default browser (`frontend/src/desktop/links.ts`),
and the sign-in with BrainBro opens there too. Other requests for a new window (`window.open`, the
context menu) also open in the default browser when they are `http`, `https` or `mailto`; the
webview ignores any other. Only the interface at that address may call the app, and only to send
notifications, to open `http`, `https` and `mailto` addresses, to update the menu bar icon and to
turn the island on, off and up to date (`desktop/src-tauri/capabilities/`). The island may only ask
for its state, size itself and open the main window. The commands of the app are listed in `build.rs`, so even its
own page needs a capability to call one.

Agents never inherit `AGENTANGO_DATA_DIR` or `AGENTANGO_PORT`, so an agent that runs `make dev` in
a worktree of Agentango uses its own database.

## Domain

Everything belongs to a project: repositories, agents, sessions, events, messages, approvals,
questions, coordination items, artifacts, claims, the [knowledge](coordination.md#knowledge) of the
project, the last pull request seen of each agent, the usage of each turn and environment graphs. Ids are UUIDs, and references between projects are rejected.

An **agent** is a reusable identity: a name, a provider, a codebase and its preferences. A
**session** is one run of that agent. When a session ends (`completed`, `cancelled` or `failed`),
the next task starts a new one. Until then the session is active, also while it is idle or
`disconnected`, and an agent has only one: two would change the same folder at once. Different agents
run at the same time, each one in its own worktree.

An agent with `new_conversation_per_task` gets each handoff or review in a new session. `deliver_work`
(`runtime/service.py`) cancels its idle session and returns: the item stays pending. When the provider
has closed, the same function runs again under the lock of the agent, finds the oldest item and starts
the session with it. A busy session keeps the item until its turn ends, as without the setting.

`require_no_other_active_session` (`services/active_session.py`) rejects a second one with a clear
error, in the same short transaction that creates or reopens the session. A unique constraint in the
database guarantees it for any other path. The slow checks of the provider stay out of that
transaction.

## Workspaces

`Agent.workspace_mode` says where an agent works: in the folder of its codebase, or in its own Git
branch and worktree. `services/workspace.py` decides the folder and `services/git.py` runs Git, never
inside a transaction.

`open_workspace` runs before a provider opens, in a new session or to reopen a conversation. The first
time it creates the branch `agentango/<agent>` and the worktree, in `AGENTANGO_WORKTREES_DIR`, outside
the repository. It waits for the checks of the provider, so an agent that cannot start leaves nothing
behind. One lock per repository keeps agents that start at once from taking the same names. A branch
or a folder that exists is never used, and what was created is removed if a later step fails. The
hooks of the repository do not run.

Afterwards it checks that the folder is still a worktree of the repository of the project. If not, the
command fails with the reason. It never falls back to the folder of the project, where the agent would
change the files of others. Changing to another branch inside the worktree is fine: the database keeps
the first one, and the interface asks Git for the current one.

A new conversation begins from the base again, so its Changes tab does not show the pull request
and the changes of the last one. When the user clicks New conversation, the worktree moves as soon as
the provider process of the closed conversation has ended, unless another conversation already
began. Otherwise the first message of the next conversation moves it. Closing conversations to
delete an agent or to change the folder of a project never moves it. Before it moves, Agentango
fetches the remote of the base: the one its local branch follows, or the only remote with a branch
of the same name. It takes that remote
branch when the local one is behind it, and what Git already has when there is no connection. Then it
moves the worktree to the first branch of the agent, created again on that commit, with the hooks off.
It does nothing when something would be lost: changes that are not committed, commits of the current
branch that are not in the base yet, or commits that are only in the first branch of the agent. So a
conversation that is new only to have room in its context keeps working on its unmerged branch.
It does nothing either when the codebase is a folder that the base no longer has.
When something would be lost, the event `workspace.changed` records the branch that stayed (`branch`)
and why (`keptReason`), in `Agent.kept_branch` and `Agent.kept_reason`, and the Environments tab
says it until the worktree leaves that branch: then `workspace.changed` clears it, so it does not
come back with the branch. A later move records it with a null
`keptReason`, and the interface reads the worktree again when the event arrives.
Reopening an earlier conversation never moves the worktree. The branch where the last conversation
ended stays.

Git only brings what is committed. Agentango copies the ignored files listed in `.worktreeinclude`, the
same file that Claude Code uses, or `.env` and `.env.*` without it. It only copies files that the
branch of the agent ignores too, or the agent could commit a secret.

If the codebase is a folder inside a repository, the worktree has the whole repository and the agent
works in that same folder. Without a repository, or without commits, agents work in the project folder.

Only one agent that is not archived works in a folder without its own worktree, counting every
project: at the same time, two would overwrite each other's files. `require_own_folder` in
`services/workspace.py` rejects creating or moving a second one, and when agents from before this
rule share a folder, only the first one created can open a conversation there.

A worktree can have work that is nowhere else, so archiving an agent or deleting a project keeps it.
Deleting an agent removes it only if the user asks for it, and never with changes that are not
committed. `git worktree remove` does not mention two other losses, so `describe_removal` checks them:
commits that are in no branch prevent it, and the ignored files that are only there are listed first.
The branch that Agentango created goes too, unless it has commits that no other branch has. A remote
copy of it does not count. Any other branch stays.

When the folder was deleted by hand, `restore_worktree` creates it again in the branch where the agent
was, which Git remembers. The process of an idle conversation closes first, because it is still in the
folder that does not exist.

## Events

Events are the history of record. `append_events` (`services/event_writer.py`) is the only way to
change runtime state. In one transaction it:

1. Reserves the next `session_sequence` and `project_sequence`.
2. Stores the events.
3. Updates what is derived from them: the session status, messages, approvals, questions and the
   usage of each turn.

`project_sequence` never repeats within a project, so a client can always ask for what comes after
the last one it saw. Deleting an agent deletes its events, so there can be gaps. Its knowledge events
stay, without the agent: the knowledge belongs to the project.

The events of the coordination between agents belong to no conversation, so they have no session and
no `session_sequence`. `services/coordination.py` creates them, and
`services/coordination_projection.py` applies them and has the rules of [the
protocol](coordination.md). The [knowledge](coordination.md#knowledge) has its own,
`services/knowledge.py` and `services/knowledge_projection.py`, and its events are the only ones
that can have no agent: the ones of the user. A constraint in the database requires an agent for every
other event.

`runtime/service.py` gives each agent what it has waiting ([delivery](coordination.md#delivery)): after
the user allows or sends an item, at the end of a turn and when the backend starts. `deliver` marks the
items and stores the messages in one transaction, just before the turn begins.

Append events in batches. Never write one transaction per streamed token.

## GitHub

GitHub is read through `gh api`, the command of the user, with its own login. Agentango keeps no
token, only reads, and asks only for the repository of the folder: `services/github.py` reads it from
its remotes, `origin` first, and only accepts `github.com` with a plain owner and name. It never runs
inside a transaction, and stops waiting after 20 seconds.

- **Issues**: `reserve_issue` (`services/github_sync.py`) asks GitHub before a
  [claim](coordination.md#claims). The agents do it with `claim_issue`. The interface does not show claims.
- **Pull request and checks**: the Changes tab asks for them when it opens and every minute while
  it is open, through `github/refresh/`. The pull request of a branch is the open one, or else the last
  one. Its checks are the check runs and the commit statuses of its last commit.
- **Promotions**: see [Promotions](#promotions). Opening the pull request of a promotion is the
  only write that Agentango sends to GitHub.
- **History**: `PullRequestStatus` keeps what was seen last for each agent, and changes only through
  two events. So the history has a change only if someone was looking when it happened.

| Event | When |
| --- | --- |
| `github.pull_request.changed` | Another pull request, or a new `state` (`open`, `merged` or `closed`) or `draft`. With `repositoryId`, `number`, `title`, `url`, `previousState`, `baseBranch`, `headBranch` and `headSha` |
| `github.checks.changed` | The checks of its last commit add up to another `state` (`passing`, `failing`, `pending` or `none`). With `repositoryId`, `number`, `headSha`, `previousState` and the names that are `failing` |

The repository is also remembered: its `remote_url` and its `default_branch`, only when they were empty.

**Changes** (`services/changes.py`) come from Git, not from GitHub, so they work without a connection.
They are what the folder of the agent has now, committed or not, also new files, compared with the
point where its branch met its base: its `base_branch`, or else the commit where its worktree began,
or else the default branch of the codebase or of a remote. A diff is only given for a file of that
list, so the endpoint cannot read any other file.

## Environments

Each project has its own environment graph: the environments, the branch that holds each one, the
same in every codebase, and the transitions that promote work from one to another. Develop, staging,
preproduction and production on `main`, a simpler flow or trunk-based development, with one
environment and no transitions, are all graphs. Agentango imposes none: a project has no graph until
the user saves one, in the Environments tab of Edit project. One Save keeps the project and its
environments: the environments first, only when they changed, because saving the project closes the
dialog.

`services/environment_graphs.py` checks a graph and saves it as a new version: the one before stays,
inactive, so that what was promoted with it keeps its meaning. Only one version is active. Promotions
always move forward, so a graph with a circle is rejected. Each transition says whether it needs the
approval of the user, and the ones to `main`, `master` or the default branch of a codebase always do.

Django keeps the graph. YAML is how it is versioned with Git: the user copies it and commits
`.agentango/environments.yml` in the folder of the project. When nothing is saved, the editor opens
with that file loaded, and it is saved only if the user opened the tab and pressed Save. When the file
differs from the saved version, the editor says so and loads it on request. Any other YAML file can be
imported from the disk. Agentango never writes to the codebase. The format is in
[environments.md](environments.md). The file is not needed.

## Promotions

A promotion moves what one environment has to the next one of a transition of the active graph, for
one codebase, through a pull request from the branch of the source into the branch of the target.
`services/promotions.py` does it, and Agentango never merges, pushes or deploys: someone merges the
pull request on GitHub.

- **Review**: the Promotions tab of an agent asks GitHub, for each transition, what the source has
  that the target does not (`compare`), the checks of the last commit of the source and the open pull
  request between them. It does so when the tab opens, every minute while it is open and on Refresh.
- **Request**: the user, from that tab, or the agent, with the `request_promotion` tool. It belongs to
  that agent. While one is active between the same branches of a codebase, asking again returns it.
- **Approval**: a transition with `requiresApproval`, and any transition to `main`, `master` or the
  default branch of the codebase, waits for the user in the Inbox and in the tab. Only the user
  approves or rejects, through the API: agents have no tool for it. A transition without approval
  goes on at once.
- **Pull request**: once approved, Agentango takes the open pull request between the branches, or
  opens one with `gh api --method POST`, the body on the standard input. When GitHub refuses, for
  example because there is nothing to promote, the promotion stays `approved` with the reason, and
  Open pull request tries again.
- **Merge**: each review asks GitHub for the pull requests of `opened` promotions, and records the
  ones that were merged or closed.

`Promotion` keeps the branches as they were when it was asked, and changes only through two events:

| Event | When |
| --- | --- |
| `promotion.requested` | With `promotionId`, `repositoryId`, `transitionId`, `sourceBranch`, `targetBranch`, `sourceName`, `targetName`, `requiresApproval`, `requestedBy`, `summary` and `status` (`awaiting_approval` or `approved`) |
| `promotion.status_changed` | With `promotionId`, `sourceBranch`, `targetBranch`, `previousStatus`, `status`, `by` (`user` approves or rejects, `system` opens and sees the merge), `note` and `pullRequest` |

Their `agentId` is the agent that asked for the promotion, or for which the user asked.

## Runtime

`runtime/service.py` validates each command and `runtime/supervisor.py` runs the provider in a
background asyncio loop, independent of the HTTP request. Providers extend `SessionProvider`
(`runtime/base.py`), which handles what they share: one turn at a time, queued instructions,
failures and cancellation.

- **Claude Code** runs through Anthropic's official Python Agent SDK, with one client per session.
  It keeps Claude Code's own system prompt, as `claude` in a terminal: Agentango asks the SDK for
  the `claude_code` preset, because without one the SDK sends an empty prompt that replaces it.
  What Agentango tells the agent, how to [work with the other agents](coordination.md#activity)
  and the BrainBro collection of the project, is appended at the end.
  Each message of Claude Code can have up to 64 MB: the 1 MB that the SDK allows by default is less
  than the result of reading a large image, and going over it ends the turn.
- **Codex** runs through its App Server, with JSON-RPC over stdio.

The files that the user sends with a message (`services/attachments.py`) are saved before the
provider gets the message, and the message records which ones it has. Claude Code receives images as
image blocks in the message, and Codex as `localImage` inputs with the path of each file. PDFs and
text files reach both as a note at the end of the text with the path of each file, and the agent
reads them with its own tools. Claude Code opens with the attachments folder of the project as an
extra directory (`add_dirs`), so it can read them without asking; Codex can read any path.

Both get the tools of the [coordination protocol](coordination.md#tools) when they open.

Both check that the CLI is installed and signed in with its own status command. Agentango never
reads credentials.

`runtime/codex_cli.py` decides which Codex runs: the one in the `PATH` or, without one, the one in
`ChatGPT.app`, in `/Applications` or `~/Applications`. The availability check, the list of models and
the sessions all ask it, so they use the same one.

Agents inherit the environment of the terminal that runs the backend, except what belongs to
Agentango. When the backend starts, `runtime/environment.py` removes its virtual environment and any
other that is active, its settings (`DJANGO_SETTINGS_MODULE` and the variables in the README) and the
variables of `make`. Otherwise an agent that installs the packages of its project could install them
in the virtual environment of Agentango.

Agentango finds the commands that it runs itself, `git`, `gh`, `claude` and `codex`, with
`find_executable` in `runtime/environment.py`, which looks only in the absolute folders of the
`PATH`. Those commands run inside the folders of the projects, where a relative folder such as
`.venv/bin` would let a repository replace them with a program of its own. The agents still get the
whole `PATH`.

Provider processes end with the backend, after a failure or when the agent is idle, but the providers keep the conversations on disk and
`Session.provider_session_id` points to them. An instruction for a session without a process
reopens its conversation, and `supervisor.connect` makes sure that two requests share one process.
If it cannot be reopened, or a turn fails, the session becomes `disconnected` with the reason, and
the next instruction reopens it. It becomes `failed`, which is final, only when the provider had not
given the conversation an id. A provider that takes more than 60 seconds to open counts as a failure.

An idle process keeps its memory: about 55 MB of its own for Claude Code and 155 MB for Codex. After
10 minutes without a turn (`IDLE_CLOSE_SECONDS`) the provider closes it and stays `asleep`. The status
does not change, and the next message opens the conversation again in a few seconds. A process with
something running in the background stays open, because closing it would end that too. Claude Code says
what it has in the background, and in Codex it is a command that did not end with its turn.

Each provider reads its process all the time, also between turns. If the process ends on its own while
the agent works, the turn fails and says so. If the agent was idle, nothing was lost: the timeline says
it, the status stays `waiting_for_input` and the next message opens another process.

Claude Code begins a turn by itself when something that it left in the background ends. That turn takes
the place of any other: the agent shows as working, and the messages wait for it. The result of a turn
says which message it answers, so a reply never goes to another message.

`runtime/processes.py` ends what a backend that crashed left running. Each session stores the number of
its process and when it started, because the system uses the numbers again. Before the first request,
the processes that are still the same ones end, with the commands that they run. Otherwise two processes
could continue the same conversation.

`runtime/recovery.py` closes what the previous run left half done, before the first request. A
session that was working or waiting for the user becomes `disconnected`, its approvals and
questions are cancelled, and it waits for the user: continuing alone could repeat a command. If the provider had
not given the conversation an id yet, the session fails.

A message that the user sends while the agent works is recorded at once with `queued: true`, and waits
for the turn lock of its provider in memory. `services/queued_messages.py` changes its status, always with
a `message.status_changed` event, and `Message.status` follows those events. Just before its turn, the
provider marks the message `delivered` in a transaction that first checks that it still waits, and the
user withdraws it in another one that checks the same. Only one of the two wins, and a withdrawn message
never runs. Stop, a failed turn and the end of the conversation take the messages that wait out of the
queue at once, so none of them begins afterwards, and record them as `discarded` with the reason. The
queue lives in memory, so `runtime/recovery.py` discards what waited when the backend restarted. A
message sent after Stop runs as usual. The work of other agents does not use this queue: it stays a
pending coordination item until its turn begins.

After each turn, the provider records how full the context of the conversation is with a
`context.reported` event, and `Session.context_usage` keeps the last one, because the browser only
loads the latest events of a project. Claude Code asks its SDK with `get_context_usage()` before the
session goes back to `waiting_for_input`, and waits 5 seconds at most. Codex sends
`thread/tokenUsage/updated` before it ends the turn. A reading that fails, or that the provider does not
give, is recorded with `null` fields, and the turn ends as usual. Focus and the inspector show it next
to the agent, as a ring that fills with the percentage: yellow from 50%, red from 80%, where they also
warn.

Stopping an agent interrupts its turn and the session goes back to `waiting_for_input`. Codex leaves the
command of that turn running, so its process closes too and the next message opens it again. Cancelling
ends the session, so the next message starts a conversation without the previous context.

`reopen_session` makes a conversation that ended the current one again. It first closes the one that
the agent has, if it is idle, and opens no process: the next message does it, as after a restart. The
provider can have deleted the conversation in the meantime. Then that message fails and says so, and
Agentango still has the text.

When a provider asks for permission, the request becomes an `approval.requested` event and the
provider waits until the user answers. `ask` is the default mode. `auto_review` uses the
provider's own review mode and keeps its sandbox. In `ask`, Claude Code searches and reads the web
(`WebSearch` and `WebFetch`) without asking, because it only reads.

`choose_preferences` takes the changes of an open conversation. Claude Code changes the approvals in
the middle of a turn, and Codex with the next one, because its protocol only takes them when a turn
starts. An instruction that was already waiting also runs with the approvals chosen last. An approval
that is already pending still waits for the user. If the model changed too, `auto_review` waits for
the next instruction: not every model has it, and Claude Code accepts it without saying so.

A question of an agent is not an approval: it becomes a `question.requested` event and a `Question`,
which ends answered, skipped or cancelled. The session uses the same `waiting_for_approval` status,
so stopping, restarting and finishing a turn treat both the same way. `runtime/questions.py` gives
the questions of every provider one format.

- **Claude Code** asks with its `AskUserQuestion` tool. The answer goes back as the input of the
  tool, with `answers`, or `response` for a message. Skipping denies the tool and tells the agent to
  continue.
- **Codex** asks with `item/tool/requestUserInput`, which is experimental. Outside its Plan mode it
  needs the Codex feature `default_mode_request_user_input`, and Agentango does not enable it. This
  is only tested with the mock server.

The answer to a secret question goes to the provider and is not stored. A message answers the oldest
pending question, but not a secret one: it is refused, because a message is stored as it was written,
and the user answers in the card.

A tool call is an `activity.reported` event when it begins and a `tool.completed` event when it ends,
with the same `callId`. `runtime/tools.py` gives the results of every provider one format and cuts the
long ones. The content of the files that an agent reads or edits with its own tools is not stored, only
the error if it fails. What a command prints is stored as it is, so `cat .env` leaves its secrets in the
local database. Codex reads files with commands.

The reasoning is stored when the provider shares it. Codex sends a summary. Claude Code only does it with
`--thinking-display summarized`: without it, recent models send the reasoning empty.

Usage and rate limits are stored only when the provider reports them. What it does not report is
shown as unavailable, never estimated. At the end of each turn the provider records a `usage.reported`
event in one format for both (see [usage](api.md#usage)), and `TurnUsage` (`models/usage.py`) keeps one
row for each, so `services/usage.py` adds them up by provider, agent and conversation without reading
the payload of every event. Rate limits are read from their latest events. Claude Code reports the cost
of the conversation so far, and `runtime/claude_code.py` turns it into the cost of the turn. Codex
reports each request to the model, and `runtime/codex_app_server.py` adds up those of the turn. The
migration `0016_backfill_turn_usage` creates the rows of the turns that Claude Code reported before.

The simulator (`services/runtime_simulator.py`) exists only for tests. Its events have the origin
`simulated`.

### Add a provider

Providers are registered in `runtime/registry.py`, which also builds the catalog of `GET providers/`.
`runtime/service.py` finds the provider of each agent there. When the backend starts,
`runtime/plugins.py` also registers the adapters of installed packages in the `agentango.providers`
entry point group. See [adapters.md](adapters.md) for the
interface and a complete example, and test it against a fake of the provider's protocol, as
`mock_codex_app_server.py` does.

### Memory

Agentango connects one BrainBro (`BrainBroAccount` in `models/brainbro.py`), and each project
chooses whether it uses it and in which collection (`ProjectMemory`). `services/brainbro.py`
decides what a project gets, and `runtime/service.py` gives it to the provider of each new
conversation. Both providers add it as the MCP server `brainbro` at `/api/v1/brainbro/mcp/` of the
backend (`mcp/brainbro_proxy.py`), with the token of their connection to Agentango, and tell the
agent its collection: Claude Code as its system prompt and Codex as `developerInstructions`, after
the `developer_instructions` of the user's Codex configuration. The
proxy sends each request on to BrainBro with the token of BrainBro, so the providers never hold it,
and it checks every time that BrainBro is still connected and the project still uses it.

The token is a personal token, or comes from a sign-in with OAuth (`services/brainbro_auth.py`):
discovery from the MCP address, dynamic registration, PKCE, and a callback on the backend. Its access
token lasts an hour, and `credentials()` renews it before it expires or when BrainBro refuses it.
BrainBro replaces both tokens on every renewal, so renewals run one at a time. When BrainBro refuses
the refresh token, the account is marked as signed out until the user connects again.

Claude Code lets the tools that BrainBro marks as read-only run without asking, once it has asked
Claude Code which ones they are. Codex does it with `default_tools_approval_mode = "writes"`, and
asks for the others with an MCP elicitation that `runtime/codex_app_server.py` turns into an
approval. See [memory.md](memory.md).

## Frontend

`GET bootstrap` returns the state of a project with the current conversation of each agent, its last 500
events and the results of the tools in between, and the stream continues from there.
`runtime/projection.ts` applies each event to the agents.

An agent only has the events of its current conversation. An event of another session changes to that
one and empties the chat. If it is not the first event of its session, the conversation was opened again,
here or in another tab, and `runtime/useMissingHistory.ts` loads the rest. The chat of a conversation that
the user closed is empty. `history/ConversationHistory.tsx` lists the others, and loads one when it opens.

One event stream follows all the projects of all the tabs, because the browser allows about 6
connections to the same server, shared by every tab. `RemoteRuntimeAdapter` keeps the last
`project_sequence` that its tab received from each project. `api/eventStream.ts` sends the projects
and these positions to a `SharedWorker`, `api/eventStream.worker.ts`, which keeps the connection in
`api/eventHub.ts`:

- The stream follows the projects of every tab, each one from the oldest position that a tab needs.
  When a tab arrives behind the stream, the worker opens it again from there. The other tabs skip the
  events that they already have, so each tab receives every event of its projects once.
- Each event goes to the tabs that follow its project, hidden ones included, because Inbox plays its
  sound from them.
- When the connection fails, the worker opens another one from the last event of each project. It
  does not leave it to the browser, which would repeat the first URL with old positions.
- The worker cannot see a tab close. The tab says it on `pagehide`, and says that it is still open
  every 20 seconds. The worker forgets a tab after 3 minutes of silence, longer than the minute that
  browsers wait between the timers of a hidden tab. A forgotten tab that speaks again is followed
  again from its own positions.
- A tab that changes its projects, or reloads, closes its subscription and opens another one. A
  project that no tab follows stays in the stream until it opens again, because a deleted project
  does not affect the stream.

Without `SharedWorker`, or when the worker cannot load, each tab opens its own stream in the same way.
The desktop app always does: it has a single window, and WebKit can enter a loop there, asking macOS
hundreds of times per second to keep the process of the worker active. `make energy`
(`scripts/energy.py`) shows the processor that each process of the app uses, and says when that loop
happens. A hidden window keeps running (`backgroundThrottling` in `tauri.conf.json`): macOS would
pause its page after a few minutes, and with it the notifications. Endless animations that the browser
has to paint, such as the eyes of a working agent, move in `steps()`: a smooth one paints every frame
of the screen. In development, `dev/closeWithBackend.ts` makes the proxy of
Vite close the stream when the backend stops. Otherwise the browser would not notice.

In the backend, `services/event_stream.py` looks for new events with a short query per project,
outside a transaction. They never mix, and a busy project does not hold back the others. Saving
events wakes every stream once they are committed (`services/new_events.py`), so they leave in a
few milliseconds. A stream also looks every half second, for what was written without waking it.

The interface does not wait for the backend to show what the user did. It shows it as done, and
tells two failures apart (`runtime/sending.ts`): when the backend refuses the request (4xx), the
change is taken back; when the connection fails or the backend fails itself (5xx), it can have been
done, so the interface asks the backend again (`bootstrap/`, a few times) and shows what it has.
It never takes back on a guess. A take back changes only what that action changed, and only while
nothing else changed it since, so it never undoes a later one.

- A message shows at once as sent, also the first one of a conversation while its session starts,
  and the `message.created` event with the same `commandId` replaces it. After 30 seconds without
  it, it says "Not confirmed yet": the message can still arrive, and then it replaces it all the
  same. If the backend refuses it, it goes back to the composer. Otherwise it stays as "Not
  confirmed yet", so the user does not send it twice.
- An approval or a question goes away as soon as it is answered. The backend writes
  `approval.resolved` and `question.resolved` before it replies, so the event only confirms it. If
  the backend refuses the answer, the card comes back with what was written. If the result is not
  known, it comes back only if the backend says that it still waits; while the backend does not
  answer, it stays hidden. With several approvals, *Approve all* answers each one that is on screen.
- Stop shows the agent as stopping, and New conversation closes the conversation, at once. Their
  events confirm them. The provider takes a moment to close a conversation, and the backend starts
  no other one until then, so the first message of the next conversation shows at once and its
  request waits for that event (`runtime/closings.ts`). Every 30 seconds without it, the interface
  asks the backend, and keeps waiting while the conversation is still open, for at most 5 minutes.
- Changes to the model, effort and approvals go one at a time. After a lost answer the interface
  reads what the backend saved before the next change runs, so a refusal of that one goes back to
  what is really saved. While the backend does not say, a refusal takes nothing back.
- Sending to another agent or drawing a lasting relationship closes its dialog at once. A refusal
  opens it again with what was written, unless another one is open.
- Renaming, archiving and deleting an agent, starting a new conversation per task, pausing or deleting a lasting relationship, acting on an item and deleting
  a project show at once. An agent or a project comes back only if the backend still has it.
- Creating a project or an agent waits for the backend, because what comes next needs its ids.

To see where an action spends its time, start the backend with `AGENTANGO_TIMING=1`. It logs how long
each request that changes something took, and for each event sent to the stream, how long it took to
be written (`written`, including the wait for the SQLite write lock) and to be sent after that
(`sent`). The events then carry `sentAt`, and the interface reports to `POST /api/v1/timing/` when
it received each one (`received`) and painted it (`shown`), so the log covers the whole way. It logs
kinds, routes, ids and durations, never the content. The desktop app starts the
backend through the login shell, so an `export AGENTANGO_TIMING=1` in the shell profile reaches it, and
its log is `~/.agentango/desktop.log`.

An agent needs attention when its session waits for an approval or an answer, failed or lost its
connection. Inbox lists all of them. The item of a stopped session is derived from the session status, not
stored, so it goes away when the agent reconnects or starts another session.

Usage (`usage/UsageView.tsx`) shows one project at a time: the quota limits with their reset time, the
tokens by provider, agent and conversation for a period, and the latest turns. It loads them again when
the stream brings a `usage.reported` or `rate_limit.reported` event. Token counts are measured, the cost
is marked as an estimate at API prices, and what a provider did not report says so.

Focus and the inspector share `conversation/AgentConversation.tsx`: only the timeline scrolls, and
the pending approvals, the questions and the composer stay below it. In a window too short for both, the whole
conversation scrolls.

The composer sends with Enter and changes the model, the reasoning effort and the approvals of the
agent in the same conversation. They apply from the next message, except the approvals of Claude
Code, which change at once. Codex takes them with each turn. Claude Code cannot change the effort of
an open process, so another one resumes the conversation.

Images, PDFs and text files can be chosen, pasted or dropped in the composer and in the first
instruction of a new agent, which share `conversation/FileAttachments.tsx` and the rules of
`conversation/attachments.ts`. A file that is not an image is read before it is added, because
browsers often give code and logs no type. Images show as previews, other files by name and size. A
message can be only files. If the agent is created but its first session is rejected, the reason is
shown and the instruction and its files wait in the composer of the agent, to be sent again.

`runtime/model_catalog.py` asks each installed provider for its models, starting it without sending
any message, and remembers them for an hour or until its version changes. The interface only offers
what each model supports. If the list cannot be read, there is a short fallback.

The commands after `/` also come from Claude Code (`runtime/commands.py`). An open process gives its list
and its changes. Without one, Claude Code starts in the folder of the agent without any message, hooks or
MCP servers, and closes. `HIDDEN_COMMANDS` has the few that are not offered: the ones that change what the
composer controls, and internal ones. A command is sent as any other message, except `/clear`: Claude
Code would change the conversation by itself, so the interface closes it as New conversation does.

While New agent or the onboarding is open and a provider is not ready, `agents/useProviders.ts` checks
them again when the window gets the focus back, because signing in happens in the terminal. New agent
also checks when it opens.

While the agent works, the timeline ends with a temporary "Thinking…" or "Working…", derived from
the session status and the last entry, not stored. The internal steps of Claude Code are not stored
either, and `runtime/presentation.ts` hides the ones that older versions stored. Agent messages are
Markdown (`conversation/Markdown.tsx`): HTML is shown as text, images are only links, links to
files of the repository are text, and each code block has a button that copies it.

The number on Inbox counts the items of every project, whichever one is selected. With sounds on,
`notifications/useAttentionSound.ts` plays one when an approval, a question, an
error, a blocker or something that an agent wants to send enters Inbox. Work ready for review is silent.
In the desktop app, `notifications/useDesktopNotifications.ts` shows the same items as notifications
of macOS while the window is not in front.
The menu bar icon shows how many agents have something in Inbox, and nothing when none has. Its
menu lists them by project, each once with its most urgent item, and choosing one opens that item as
Inbox does, in its project. `desktop/menuBar.ts` sends the list to the app (`set_attention`) only
when it changes, and the app answers a choice with the `open-agent` event. Do not disturb and the
notification preferences do not hide the count. When the backend stops, the app empties the list.

Agentango Island is off until the user turns it on in Settings, Notifications (*Show island*,
stored with the notification preferences). While it is on, `desktop/island.ts` sends its state to
the app (`set_island`) only when it changes: how many agents work and need the user, and those
agents by project, the ones that need the user first. Idle agents stay out. Turning it off sends
nothing, and the app closes the window. The island lives in the notch of the screen that has one
(`desktop/src-tauri/src/island.rs`, with the AppKit side in `notch.rs`): at rest it has exactly the
size of the notch, black on black, and shows nothing. While an agent needs the user, it grows two
small wings at the sides of the notch, with the Agentango head and how many wait. When the cursor
reaches it, it opens downwards into the list and closes a moment after the cursor leaves. The page
draws the island and animates it evenly from the center of the notch: the clear panel grows at once
to hold the island before and after a change, and shrinks to it when the animation ends. A tracking area tells the app, whichever app is in front, so nothing polls. On a
Mac without a notch, a small tab at the top center of the screen with the menu bar takes its place.
Only its lower corners are round. It is a macOS panel (`tauri-nspanel`) over the menu bar, that does
not activate the app, on every desktop. Its page, `island.html` with `src/island/`, comes from the
backend as its own small bundle and never talks to the backend: it asks the app for the last state
and its shape around the notch (`island_ready`), follows `island-state` and `island-shape`, says how
tall it is when open (`island_resize`) and opens the main window on an agent (`island_open`), as
the menu bar does. An agent without an item opens its conversation. Counts that are zero do not
show. When the backend stops, the app closes it, and the interface opens it again when it loads.
Nothing in it moves while nothing changes: the faces are still. Other displays, fullscreen apps,
opening on its own for an important item and answering from the island are #231.

`notifications/preferences.ts` decides which items alert: the user turns each kind on or off in Settings
(approvals and questions together, blockers, handoffs, errors), chooses one of the sounds made in
`notifications/sound.ts`, and can turn on do not disturb for a while or until turning it off. An item
that arrives while its kind is off or do not disturb is on never alerts later, not even when it ends.

Settings (`settings/SettingsDialog.tsx`) lists its pages on the side, in groups: *General* and
*Notifications* under App, *GitHub*, *Claude Code*, *Codex* and *BrainBro* under Integrations. The
pages of GitHub and the providers say whether each one is installed and signed in, and which command
to run when it is not: they read `settings/github/` and `providers/` when they open and with Check
again. Agentango never signs in for them. Other parts of the interface can open Settings on a given
page, as Edit project does with BrainBro.

*General* also has the approvals that new agents start with, *Ask every time* until the user changes them.
They fill New agent and the agents of a template that was saved without approvals, unless the default
model of the provider has no automatic review.

`coordination/items.ts` keeps what the agents send, from the bootstrap and
the stream. It is shown in the Handoff tab, in Inbox while it waits for the user, and as arrows on the
canvas while it is open. A dependency is only a drawing, and so are the arrows that older versions stored.

The browser stores the canvas layout, the order of the projects, the relationships that are only drawings, the open
view, the theme, the notification preferences, the approvals that new agents start with, whether agents snap to the grid and whether the tour was
seen. Nothing else.

`canvas/arrange.ts` has the grid of the canvas and what aligns and distributes the agents that are
selected. XYFlow snaps what is dragged, and a selection moves as one. Dragging the header of a project
moves it in whole steps of the grid.

`tour/Tour.tsx` is a short tour of the interface: it lights up one element at a time, marked with a
`data-tour` attribute, from left to right, with a sentence on what it is for (`tour/steps.ts`). It
opens on the canvas the first time the interface loads, after the setup for new users, and Getting
started starts it again. That item lives in the menu of the button at the top right
(`settings/AppMenu.tsx`), with Settings and About (`about/AboutDialog.tsx`, the version from
`package.json` and the address the app runs at). Finishing or skipping it stores `agentango.tour.seen`. A step whose element is not on
screen, like New before the first project, is skipped.

`knowledge/KnowledgeDialog.tsx` shows the [knowledge](coordination.md#knowledge) of a project, from
*Knowledge* in its menu: the user searches it, filters it by kind, and adds, edits and deletes entries.
It loads again with every knowledge event, so what the agents write appears while it is open.

`projects/ProjectDialog.tsx` creates and edits projects. The folder of a project only changes when
none of its conversations is open, because the providers keep each conversation with the folder where
it began, and none of its agents has a worktree of it. Deleting a project removes its agents and their
history, and never touches the folder or the worktrees.

## Database

SQLite in WAL mode, with foreign keys, a 20 second busy timeout and `synchronous=NORMAL`.
Transactions are `IMMEDIATE`: they take the write lock at the start, so concurrent agents wait for
each other instead of failing with "database is locked". Keep transactions short, and never run a
process inside one.

## Security

The security policy, and how to report a vulnerability, are in [SECURITY.md](../SECURITY.md).

- The API has no login, so it listens only on loopback.
- Requests with an `Origin` header must come from an allowed local origin, and every change needs
  a CSRF token. Other websites open in the same browser cannot use it.
- The tools of the agents are the exception: `/api/v1/mcp/` needs the token of an open conversation, and
  rejects every request with an `Origin`.
- Text from agents and providers is data. It never grants permissions.
- The interface runs only its own scripts. The installed app serves it with a Content Security Policy
  (`config/frontend.py`) without inline scripts, `eval` or other origins, so text that an agent, an
  issue or a pull request writes cannot run as code even if it reached the page as HTML. Images may
  come from any `https` address, like the ones in Markdown. The loading page of the desktop app has
  its own policy in `tauri.conf.json`. Neither page may have inline scripts or styles: they go in
  files, such as `frontend/public/theme.js`.
- GitHub is used with the login of `gh`, which can allow more than reading. Agentango only sends `GET`
  requests to the repository of the folder, and one `POST`: the pull request of a promotion between two
  branches of the active environments, after the approval of the user when it needs one. It never
  stores the token, merges or pushes.

## Known limits

- An agent cannot change between its own worktree and the folder of its codebase. Only one agent
  works in that folder, so a folder that cannot have worktrees has one agent at a time.
- The worktrees of archived agents and of deleted projects are removed by hand.
- Worktrees separate the files, not what runs: agents with the same `.env` use the same ports and the
  same databases. Submodules are not downloaded.
- GitHub means `github.com`. GitHub Enterprise, other hosts and pull requests from forks are not shown.
- A change of a pull request or its checks, and the merge of a promotion, are recorded only while the
  Changes or Promotions tab of an agent is open.
- The review of a promotion does not show migrations, breaking changes or the handoffs it includes.
- Provider processes end with the backend. A turn that was interrupted does not continue on its own:
  it waits for a message.
- Nothing limits how many agents work at once, and each one uses memory and processor of the computer.
- If the process of a provider is killed or crashes during a turn, the command that it was running can
  continue. The error says so, but Agentango cannot find that command.
- A dependency on the canvas is only a drawing, and the interface says so: it does not stop any agent.
- In a browser without `SharedWorker`, each tab opens its own event stream, so about 6 open tabs use
  all the connections that the browser allows, and the app stops responding.
