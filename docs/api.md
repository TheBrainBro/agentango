# Local API

The API lives under `/api/v1/`, on `http://127.0.0.1:8765` with `make start` and on
`http://127.0.0.1:8000` with `make dev`, and uses JSON. It is meant for the Agentango
frontend and can still change. `GET /api/health/` says whether the backend is running.

`/api/v1/mcp/` is not for the interface: it has the [tools of the agents](coordination.md#tools).
`/api/v1/brainbro/mcp/` is not for it either: the providers reach [BrainBro](memory.md) there, with
the token of their connection to Agentango, and Agentango adds the token of BrainBro.

## Requests

- Requests with an `Origin` header must come from `AGENTANGO_ALLOWED_ORIGINS`.
- `POST`, `PATCH` and `DELETE` need the token from `GET csrf/`, in the `X-CSRFToken` header, and
  the cookie that came with it.
- Commands that act on a session include a `commandId`, a UUID created by the client. It is stored
  with the resulting events, to trace them back to the command.
- Lists accept `limit`, from 1 to 500 (100 by default), and return `{"results": [...]}`.

## Endpoints

Paths after `projects/{id}/` only return data of that project.

| Method and path | Use |
| --- | --- |
| `GET csrf/` | CSRF token |
| `GET providers/` | Providers, whether they can be used, and their models. Each one has its `reasoningEfforts`, its `approvalModes` and whether it is an `older` one. The first, without `id`, is the default |
| `GET events/stream/` | Live events of the projects in `after` |
| `POST timing/` | Only with `AGENTANGO_TIMING=1`, 404 otherwise: the interface reports `samples`, each with `projectId`, `projectSequence`, `type`, `receivedMs` and `shownMs` (up to 200), and the backend logs them. See [timing](architecture.md#frontend) |
| `GET settings/github/` | The account that the GitHub CLI (`gh`) signed in with: `login`, `url` and `problem` (`code` and `message`, such as `gh_missing` or `signed_out`), or `null`. It asks `gh` each time and only reads |
| `GET, PUT, DELETE settings/brainbro/` | The [BrainBro](memory.md) of Agentango, for every project: `connected`, `url`, `auth` (`token` for a personal token, `oauth` for a sign-in with BrainBro, or `null`), `hasToken`, `signedOut` (the sign-in expired or was disconnected in BrainBro) and `updatedAt`, never a token. `PUT` with `url` and `token` connects it with a personal token or changes it, and without `token` keeps the saved personal token. The address must use `https`, except on `localhost` or `127.0.0.1`. `DELETE` disconnects it, forgets its tokens and answers `revoked`: whether BrainBro also ended the sign-in (RFC 7009), so it no longer lists Agentango under *Connected apps*. `PUT` with a personal token, or a new sign-in, ends the sign-in it replaces the same way |
| `POST settings/brainbro/sign-in/` | Start a sign-in with BrainBro for `url`: `authorizationUrl`, the page of BrainBro where the user allows Agentango. Agentango registers itself there the first time. When BrainBro does not offer sign-in for apps, or cannot be reached, 502 with the code `brainbro_unavailable` |
| `GET settings/brainbro/sign-in/callback/` | Not for the interface: where BrainBro sends the browser back, with `code` and `state`. It connects BrainBro and answers with a page that says so, or 400 with why not. A `state` works once, for 10 minutes |
| `POST settings/brainbro/check/` | Ask BrainBro for its tools with `url` and a personal `token`, or with what is saved: `tools` and `readOnlyTools`. When BrainBro cannot be used, 502 with the code `brainbro_unavailable` and the reason |
| `GET settings/brainbro/collections/` | The collections of the saved BrainBro: `id`, `name`, `kind` and `parent`. 422 when it is not connected, 502 when it cannot be used or its sign-in ended |
| `GET, POST dictation/` | The speech model of [dictation](#dictation): `state` (`missing`, `downloading`, `ready` or `failed`), `language`, `received` and `total` bytes, `error`, and `files` once it is `ready`. `POST` downloads it, or does nothing while it downloads or when it is here, and returns the same |
| `GET dictation/files/{name}/` | A file of the speech model, by the name in `files`. It is cached for good: the name changes with the content |
| `GET, POST projects/` | List or create projects. With `localPath`, the folder of its code, it also adds the codebase, or creates nothing if the folder does not exist |
| `GET, PATCH, DELETE projects/{id}/` | Read, change or delete a project. `PATCH` with `localPath` changes its folder, or adds the first one, and fails while one of its conversations is open or an agent that is not archived has a worktree of the current folder. `DELETE` also removes its agents and their history, fails while one of them works, and never touches the folder or the worktrees |
| `GET, PUT, DELETE projects/{id}/icon/` | The [icon](#project-icons) of the project. `PUT` uploads one as `multipart/form-data` with an `icon` part, `DELETE` goes back to the initials. Both return the project |
| `POST projects/{id}/icon/detect/` | Look for the icon in the folder of the project again, replacing the current one, also an uploaded one. Returns the project, or 404 `icon_not_found` and keeps the current icon |
| `GET projects/{id}/bootstrap/` | Everything needed to draw the project, the current session of each agent, which is the open one or the last that ended, the last 500 events of each of those sessions with the results of their tools, the `coordination` items that are open and the last 100 that ended, the `claims`, the `relationships`, the `promotions` that are not over (`awaiting_approval`, `approved` or `opened`), and the `cursor` |
| `GET, PUT projects/{id}/memory/` | Whether the agents of the project use [BrainBro](memory.md): `enabled`, `collectionId`, `collectionName` and `connected`, whether BrainBro is connected and its sign-in has not ended. `PUT` with `enabled` and, for a collection, `collectionId` and `collectionName`. Without a choice, a project uses all of BrainBro |
| `GET, POST projects/{id}/repositories/` | List or add codebases. Filter: `status` |
| `GET projects/{id}/repositories/{id}/` | One codebase |
| `GET projects/{id}/repositories/{id}/worktrees/` | Whether agents can have their own worktree of it: `available`, or the `reason` why not, `currentBranch` (`null` without one), `branches` and the number of `uncommittedChanges` |
| `GET, POST projects/{id}/agents/` | List or create agents. Filters: `status`, `repositoryId` |
| `GET, PATCH, DELETE projects/{id}/agents/{id}/` | Read, change, rename (`name`, unique in the project), archive (`{"status": "archived"}`) or delete an agent. `DELETE` with `?deleteWorktree=true` also deletes its worktree |
| `GET projects/{id}/agents/{id}/commands/` | What can be written after `/` in an instruction: `name`, `description`, `argumentHint` and `aliases`. Empty for a provider that is not Claude Code |
| `GET projects/{id}/agents/{id}/workspace/` | Where the agent works now, read from Git: `mode`, `path`, `branch`, `uncommittedChanges`, `problem`, the reason why its folder cannot be used, `canRestore`, if it can be created again, and `kept`, why the last new conversation kept the current branch instead of going back to the base, or null |
| `POST projects/{id}/agents/{id}/claims/` | Give an issue to an agent, with `issue`. Returns 201 with the `claim` and a `warning` or `null`. See [GitHub](architecture.md#github) |
| `POST projects/{id}/agents/{id}/github/refresh/` | Ask GitHub again for the pull request of the branch of the agent: `repository` (`fullName`, `url`, `defaultBranch`), `branch`, `pullRequest`, `checks` (`state` and `runs`), `problem` (`code` and `message`) and `checkedAt`. A change is recorded as an event, so it is a `POST` |
| `POST projects/{id}/agents/{id}/promotions/refresh/` | Ask GitHub what each [promotion](#promotions) of the active environments would move for the codebase of the agent. A pull request of a promotion that was merged or closed is recorded as an event, so it is a `POST` |
| `POST projects/{id}/agents/{id}/promotions/` | Ask for a promotion, with `transitionId` and an optional `summary`. Returns 201 with the `promotion`, `created` and a `problem` or `null`, or 200 with the promotion that is already active between those branches |
| `GET projects/{id}/agents/{id}/changes/` | What the agent changed from where its work began, committed or not: `base` (`name` and `commit`), `files` (`path`, `status`, `additions`, `deletions`, `binary`), `truncated` after 500 files, and `problem` |
| `GET projects/{id}/agents/{id}/changes/file/?path=` | The diff of one of those files: `path`, `patch`, `truncated` after 400,000 characters and `binary`. Any other path returns 422 |
| `GET projects/{id}/agents/{id}/workspace/removal/` | Whether its worktree can be deleted: `available`, or the `reason` why not, the `ignoredFiles` that are only there and the `keptBranches` |
| `POST projects/{id}/agents/{id}/workspace/restore/` | Create again the worktree of an agent whose folder was deleted. Returns the same as `workspace/` |
| `GET, POST projects/{id}/sessions/` | List sessions, or start one with `agentId`, `instruction`, `commandId` and optional [files](#files). The ones of the list have `firstMessage`, the beginning of what the user asked first, or `Image`, `2 images`, `File` or `2 files` when it only had files. Filters: `agentId`, `status` |
| `GET projects/{id}/sessions/{id}/` | One session. Every session has `contextUsage`, its last [context reading](#context-usage), or `null` before the first one |
| `POST projects/{id}/sessions/{id}/instructions/` | Send `instruction`, `commandId` and optional [files](#files). Reconnects the session if its process ended, with the backend or after a failure. While the agent works, the message [waits for its turn](#queued-messages) |
| `POST projects/{id}/sessions/{id}/messages/{eventId}/withdraw/` | Take back a [queued message](#queued-messages), with `commandId`. `eventId` is its `message.created` event. Returns 422 once the agent received it |
| `POST projects/{id}/sessions/{id}/resume/` | Reconnect a session, also one that ended, with `instruction`, `commandId` and optional [files](#files) |
| `GET projects/{id}/attachments/{id}/` | A file that the user sent. Images are shown inline, other files download with their name |
| `POST projects/{id}/sessions/{id}/reopen/` | Make a session that ended the current one of its agent, and close the one it had. Fails while the agent works. The session waits for the next instruction, which reconnects it |
| `POST projects/{id}/sessions/{id}/stop/` | Stop what the agent is doing and keep the conversation. The [queued messages](#queued-messages) do not run |
| `POST projects/{id}/sessions/{id}/cancel/` | End the conversation, with `commandId`. Once its provider closes, an agent with a worktree goes back to its base when nothing would be lost, and the project event `workspace.changed` says where it is |
| `GET projects/{id}/events/` | Events after `afterProjectSequence`, with `nextCursor`. Filters: `agentId`, `sessionId`, `type` |
| `GET projects/{id}/messages/` | Messages after `afterProjectSequence`, with their `status`. Filters: `agentId`, `sessionId` |
| `GET projects/{id}/approvals/` | Approvals. Filters: `pending=true`, `agentId`, `sessionId` |
| `POST projects/{id}/approvals/{id}/resolve/` | Answer with `resolution` (`approved` or `rejected`) and `commandId` |
| `POST projects/{id}/questions/{id}/resolve/` | Answer with `resolution` (`answered` or `skipped`), `commandId` and, to answer, `answers`: a list of texts for each question, in order |
| `POST projects/{id}/coordination/` | Send work from one agent to another in the name of the user: `commandId`, `kind` (`message`, `handoff` or `review`), `senderId`, `recipientId`, `content` and `artifacts`, each one with `kind`, `reference` and an optional `title`. A handoff or a review also carries the branch and the last turn of the sender, as `senderRequest` and `senderResponse` |
| `POST projects/{id}/coordination/{id}/` | Change an item with `action`: `approve`, `decline`, `cancel`, `complete`, `resend`, or `deliver` to try again now, which also starts work that [waits for more](coordination.md#waiting-for-all-the-work). `note` is optional. On the notice that an agent waits for work that may not come, `complete` (or `deliver`) starts it with what arrived and `cancel` cancels that work |
| `POST projects/{id}/claims/{id}/release/` | Release an issue that an agent claimed |
| `POST projects/{id}/promotions/{id}/approve/`, `reject/` | Approve or reject a promotion that waits, with an optional `note`. Approving opens its pull request. Returns the `promotion` and a `problem` or `null`. 422 when it does not wait |
| `POST projects/{id}/promotions/{id}/open/` | Try again to open the pull request of an approved promotion. Returns the `promotion` and a `problem` or `null` |
| `GET projects/{id}/knowledge/` | The [knowledge](coordination.md#knowledge) of the project, the latest first, in `results`. `query` searches its words and `kind` filters it. Each entry has `id`, `projectId`, `kind`, `title`, `content`, `createdBy` and `updatedBy` (`kind`, `user` or `agent`, `agentId`, null for the user or a deleted agent, and `name`), `createdAt` and `updatedAt` |
| `POST projects/{id}/knowledge/` | The user writes an entry: `kind` (`decision`, `finding`, `convention` or `pitfall`), `title` and `content`. Returns 201 |
| `PATCH projects/{id}/knowledge/{id}/` | The user changes any entry, also one of an agent: any of `kind`, `title` and `content` |
| `DELETE projects/{id}/knowledge/{id}/` | The user deletes an entry. Its events keep what it said |
| `POST projects/{id}/relationships/` | Create a [relationship that lasts](coordination.md#relationships): `kind` (`message`, `handoff` or `review`), `sourceId`, `targetId`, `instructions` and, for a handoff or a review that is a [cycle](coordination.md#cycles), `maxRounds` (1 to 10). A `review` turns on `newConversationPerTask` for its target |
| `PATCH projects/{id}/relationships/{id}/` | Change its `instructions` or its `maxRounds` (`null` ends the cycle), or pause it and resume it with `paused` |
| `DELETE projects/{id}/relationships/{id}/` | Delete it. What it already sent goes on |
| `GET projects/{id}/waiting/` | The agents that [wait for more work](coordination.md#waiting-for-all-the-work), in `results`: `agentId`, `chain`, `arrivedFrom` and `waitingFor`, the ids of the agents whose work arrived and of the ones that it still waits for |
| `GET templates/` | The [templates](coordination.md#templates), for every project: the ones of Agentango first (`builtIn`). Each has `id`, `name`, `description`, `agents` (`key`, `name`, `x`, `y` and, when it was saved, `provider`, `model`, `reasoningEffort`, `approvalMode` and `newConversationPerTask`) and `relationships` (`source` and `target`, which are keys, `kind`, `instructions` and `maxRounds`) |
| `POST templates/` | Save one, with those fields. Returns 201 |
| `DELETE templates/{id}/` | Delete one of the user. What was created from it stays |
| `POST projects/{id}/agent-groups/` | Create the agents and the relationships of a template at once, or nothing: `repositoryId`, optional `baseBranch`, `agents` with their `provider`, and `relationships`. Each agent gets its own worktree. Returns 201 with the `agents`, in the same order, and the `relationships` |
| `GET projects/{id}/usage/` | What the agents of the project used and the last reading of each quota limit. Optional `since`: an ISO 8601 time with its time zone. See [usage](#usage) |
| `GET projects/{id}/environment-graphs/` | Every version of the [environment graph](#environments), with its environments and transitions |
| `GET, PUT projects/{id}/environment-graphs/active/` | The active graph, or `null`, and the `protectedBranches`. `PUT` saves a graph as a new version. Returns 422 with the reason when it is not valid |
| `GET projects/{id}/environment-graphs/active/yaml/` | The active graph as `yaml`, to keep at `.agentango/environments.yml`. 404 without one |
| `POST projects/{id}/environment-graphs/import/` | Read `yaml` and return its `graph`, checked but not saved |
| `GET projects/{id}/environment-graphs/suggestions/` | Graphs to start from: the templates and the environments file of each codebase |

The two commands of [coordination items](coordination.md) return the `item` and a `problem`: the reason
why its agent could not start, or `null`. The item is saved in both cases, and keeps waiting if there
was a problem.

A message sent while a question is pending is its answer: the agent receives it and continues.

A new `model` or `reasoningEffort` of an agent applies from the next instruction, also in an open
session. A new `approvalMode` applies at once with Claude Code, also during a turn, and from the next
turn with Codex. If the model changed too, `auto_review` waits for the next instruction. An approval
that is already pending still waits for its answer. An empty model or effort leaves the choice to the
provider.

`newConversationPerTask` (default `false`) gives each handoff or review that the agent receives a new
conversation: its idle conversation closes first. It can change at any time, and messages are not
affected. Creating a `review` relationship turns it on for its target. See
[coordination.md](coordination.md).

`waitForAll` (default `false`) makes the agent wait until the work that its relationships bring in
the same chain arrived, and start once with all of it. Turning it off starts what waited. See
[Waiting for all the work](coordination.md#waiting-for-all-the-work).

An agent works in the folder of its codebase (`workspaceMode` `folder`, the default) or in its own
branch and worktree (`worktree`). Both `workspaceMode` and `baseBranch`, the local or remote branch
where the worktree begins, are chosen when the agent is created and cannot change. An empty
`baseBranch` is the commit that the folder is in. Creating an agent returns `422` if its codebase
cannot have worktrees or the branch does not exist, and `400` if another agent that is not archived,
in any project, already works in the same folder (`workspaceMode` `folder`); moving an agent to
such a folder with `repositoryId` returns `400` too. `branch` and `workspacePath` are only for reading
and stay empty until the first session creates the worktree. If that fails, or the worktree is gone
later, starting a session or reopening a conversation returns `422` with the reason.

An agent has at most one active session: one that is not `completed`, `cancelled` or `failed`, also
when it is idle or `disconnected`. While it has one, starting another or resuming an older one returns
`422`. Send the instruction to the active session, or cancel it first and wait until it is `cancelled`.

Sending an instruction, resuming, stopping, cancelling and answering an approval or a question return
`202`: the result arrives as events. An agent that is working cannot be archived or deleted. One that is
idle can, and its conversation is closed first. Deleting it also deletes its history. Its
worktree and its branch stay, unless `deleteWorktree` is `true`. Then the first branch of the agent is
deleted too, if it has no commits of its own. With changes that are not committed, or commits in no
branch, it returns `422` and deletes nothing. When a session ends, is
disconnected or finishes a turn, its unanswered approvals and questions become `cancelled`.

### Files

A message can carry files. Send it as `multipart/form-data` instead of JSON, with the same fields
and one `attachments` part for each file. Up to 10 files, of up to 5 MB each and 20 MB together:
PNG, JPEG, GIF or WebP images, PDFs (`application/pdf`) and UTF-8 text files such as logs, source
code, JSON or CSV (`text/plain`). The type comes from the content of the file, not from its name.
Anything else is rejected with `422` and the reason, and nothing is kept. A command (`/...`) cannot
have files, and neither can a message that answers a pending question.

The provider receives images as images. PDFs and text files are appended to the text as a list of
their paths, and the agent reads them with its own tools. With files, `instruction` can be empty. A
message with neither text nor files is rejected with `400`.

The files are kept in `AGENTANGO_ATTACHMENTS_DIR`, one folder per project, and are deleted with their
agent or their project.

### Project icons

A project has `iconUpdatedAt`, when its icon last changed, or `null` while it shows its initials. The
interface adds it to the address of the icon, which is cached for good.

The first time a project is listed, created or gets another folder, the backend looks for its icon in
that folder, without asking the network. It goes up to 6 folders deep, skips dependencies, builds,
`media`, tests and hidden folders except `.github`, and takes the best name: `apple-touch-icon`, then
`icon`, a logo mark, `favicon` as SVG or PNG, another logo and `favicon.ico`. Variants such as
`-white` or `-email` come last. An uploaded icon is never replaced by that search, only by `detect/`.

Icons are PNG, JPEG, GIF, WebP, ICO or SVG files of up to 1 MB. The type comes from the content. A
copy is kept in `AGENTANGO_PROJECT_ICONS_DIR`, so it stays when the branch changes, and is deleted
with the project. An SVG is served with a sandbox policy, so its scripts never run.

### Dictation

The interface recognizes speech itself, with [TinyASR](https://github.com/dkaraush/tinyasr) built for
WebAssembly, in a worker: the backend never receives audio. It only downloads the engine and the
English model once, from a commit of TinyASR and a revision of its models that are pinned in
`agents/services/dictation.py`, checks each file against its sha256, unpacks the models and keeps
them in `AGENTANGO_DICTATION_DIR`, which every checkout shares. A file only gets its name once it
matched its checksum. The download runs on its own thread, never in a transaction.

## Event stream

`events/stream/` uses Server-Sent Events and follows several projects through one connection. Name
each project once with `after=<project id>:<projectSequence>`, the last event you have of it, or `0`:

```
GET events/stream/?after=<project A>:120&after=<project B>:0
```

It sends only the events of those projects. Each message has the type `runtime-event` and the event
as JSON. The events of a project arrive in the order of `projectSequence`, without repeating any, and
a number that is skipped belongs to a deleted agent. There is no order between projects.

Messages have no `id`, so `Last-Event-ID` is not used: to continue, or to follow other projects, open
the stream again with the last `projectSequence` of each one. A project that does not exist has no
events and does not affect the others. Without `after`, or with a wrong or repeated one, it returns
`400` without a body.

Every event has `schemaVersion`, `eventId`, `projectSequence`, `sequence` (its position in the
session), `occurredAt`, `recordedAt`, `projectId`, `agentId`, `sessionId`, `origin`, `commandId`
and `type`, plus the fields of its type. With `AGENTANGO_TIMING=1`, the stream also adds `sentAt`,
when it sent the event:

| Type | Fields |
| --- | --- |
| `session.started` | `provider` |
| `session.resumed`, `session.completed`, `session.cancelled` | |
| `session.status_changed` | `status` |
| `session.failed` | `code`, `message`, `recoverable` |
| `message.created` | `role`, `content`, `attachments` (`id`, `name`, `mediaType`, `size`) when the user sent files, `coordination` (`itemId`, `kind`, `senderName`, `requestedBy`, `senderRequest`, `senderResponse`) when another agent sent it, and `queued: true` when it waits for its turn |
| `message.status_changed` | `messageEventId`, the `message.created` event of a queued message, `status` (`delivered`, `withdrawn` or `discarded`) and, when it is `discarded`, `reason` (`stopped`, `failed`, `cancelled` or `restarted`) |
| `activity.reported` | `summary`, and `tool` and `callId` when the agent used one. The reasoning has `tool`, `output` and `truncated`. What the agent read about the [other agents](coordination.md#activity) has `tool`, `output`, `truncated`, `coordination: "activity"`, `protocolVersion` and `digest` |
| `tool.completed` | `callId`, `status` (`completed`, `failed` or `rejected`), `output`, `truncated` |
| `approval.requested` | `approvalId`, `title`, `summary`, `tool` |
| `approval.resolved` | `approvalId`, `resolution` |
| `question.requested` | `questionId`, `questions` |
| `question.resolved` | `questionId`, `resolution`, and `answers` or `response` when it is `answered` |
| `usage.reported` | `tokens`, `estimatedTurnCostUsd`, `outcome`, `providerUsage`: what the turn used, not how full the context is. See [usage](#usage) |
| `context.reported` | `usedTokens`, `maxTokens`, `percentage`: how full the [context](#context-usage) is after the turn |
| `rate_limit.reported` | `status`, `rateLimitType`, `resetsAt`, `utilization`, and `windowMinutes` and `limitName` from Codex. See [usage](#usage) |

The [events of the coordination](coordination.md#events) between agents, the [GitHub
events](architecture.md#github) and the [promotion events](architecture.md#promotions) also arrive here. They belong to no conversation, so their `sessionId`
and `sequence` are `null`. The [knowledge events](coordination.md#events) are the only ones whose
`agentId` can be `null`: the user wrote them.

`tool` has `kind` (`command`, `read`, `edit`, `search`, `web`, `agent`, `reasoning` or `tool`),
`name`, `detail` (the command, file, URL, name of a skill, or pattern and folder of a search) and
`description`. The `detail` of an approval is always complete, and the one of an activity can be cut.
The arguments of a skill are never included, because they can hold private text. Events from older
versions do not have `tool`.

`tool.completed` is the result of the `activity.reported` with the same `callId` in the same session. A
call that was interrupted may not have one, and neither do the calls of older versions. `output` has
about 4,000 characters at most: when the result is longer, `truncated` is `true` and it only has the
beginning and the end. It is empty when the user rejected the call, and when a file was read or edited
without errors.

Each item of `questions` has `question`, `header`, `options` (with `label` and `description`),
`multiSelect`, `allowOther` (a text that is not an option is valid) and `isSecret`. `answers` has a
list for each question, empty for a secret one. `response` is the message that answered all of them.
A message never answers a secret question: `instructions/` returns 400 while one is pending.
A session with a pending question is `waiting_for_approval`.

The process of an idle session closes after a while, or can end on its own. The session stays
`waiting_for_input`, and the next instruction opens the conversation again. Claude Code can begin a turn
by itself, when something that it left in the background ends: the session goes to `running` without a
new message.

### Queued messages

A message that the user sends while the agent works waits for the turn to end. Its `message.created`
has `queued: true`, and later one `message.status_changed` says what happened to it:

- `delivered`: its turn began and the agent received it.
- `withdrawn`: the user took it back with `withdraw/`.
- `discarded`: the agent will never receive it. `reason` says why: the user stopped the agent
  (`stopped`), the agent failed before its turn (`failed`), the conversation ended (`cancelled`) or
  Agentango restarted (`restarted`).

A message sent while the agent is free, or one that answers a question, never waits and has neither.
`GET messages/` gives the same `status`: `queued`, `delivered`, `withdrawn` or `discarded`. The work of
another agent does not wait here: it stays a pending [coordination item](coordination.md) until its turn.

### Context usage

After each turn, `context.reported` says how full the context of the conversation is: `usedTokens` of
`maxTokens`, and `percentage` (0 to 100, with one decimal). It goes down when the provider compacts the
conversation. When the provider does not report it, or it could not be read, the three fields are `null`:
Agentango never estimates it. A failed reading never makes the turn fail.

- Claude Code: what `get_context_usage()` of its SDK returns after the turn, the same as `/context`.
  `maxTokens` leaves out the room that Claude Code keeps to compact the conversation.
- Codex: the `thread/tokenUsage/updated` notification. `usedTokens` is `tokenUsage.last.totalTokens`,
  the last request to the model, and `maxTokens` is `tokenUsage.modelContextWindow`. `tokenUsage.total`
  adds up the whole thread, so it is not used. Without `modelContextWindow` the reading is `null`.

The interface shows it as a ring that turns yellow from 50%, and red with a warning from 80%.

### Usage

At the end of each turn, `usage.reported` says what that turn used, in the same format for every
provider:

- `tokens`: `input` (read without a cache), `output`, `cacheRead`, `cacheWrite` and `reasoning` (part of
  `output`). Each one is a count the provider measured, or `null` when it did not report it, never `0`
  in its place.
- `estimatedTurnCostUsd`: what the turn would cost at API prices, or `null`. It is an estimate, not what
  a subscription bills.
- `outcome`: `completed`, `failed` or `interrupted`. A failed or stopped turn also used tokens.
- `providerUsage`: what the provider sent, as it sent it.

Claude Code reports it in the `ResultMessage` of the turn. Its `usage` is the turn, but
`total_cost_usd` adds up the whole conversation in that process, so the cost of the turn is the
difference with the last total. A new process can begin from zero or bring back the cost of the
conversation it resumes: when its `modelUsage` counters already hold more output than the turn, the last
total of the session is taken away. Codex sends `thread/tokenUsage/updated` after each request to the
model: the `last` readings of the turn are added up, and its cached input is taken out of `input`. It
reports no cost.

Events from before this format have `usage` (what Claude Code sent) and `estimatedCostUsd`, which was
the total of the conversation, not of the turn.

`rate_limit.reported` is the last state of a quota: `status` (`allowed`, `allowed_warning` or
`rejected`), `rateLimitType`, `resetsAt` (Unix seconds), and `utilization` from 0 to 1, or `null` when
the provider did not say it. Claude Code names its limits (`five_hour`, `seven_day`, ...). Codex has two
windows, `primary` and `secondary`, each one a limit of its own (`codex_primary`, `codex_secondary`)
with `windowMinutes`. Earlier Codex readings said `available` and `limited`, and gave both windows the
same type.

`GET projects/{id}/usage/` adds up the turns of the project since `since` (always without it):

```json
{
  "totals": {"turns": 3, "tokens": {"input": 15, "output": 30, "cacheRead": 100, "cacheWrite": 5, "reasoning": null}, "estimatedCostUsd": 0.75, "turnsWithCost": 2},
  "providers": [{"provider": "Claude Code", "turns": 2, "tokens": {}, "estimatedCostUsd": 0.75, "turnsWithCost": 2}],
  "agents": [{"agentId": "...", "agentName": "Builder", "provider": "Claude Code", "turns": 2}],
  "sessions": [{"sessionId": "...", "agentId": "...", "agentName": "Builder", "provider": "Claude Code", "firstTurnAt": "...", "lastTurnAt": "...", "turns": 2}],
  "turns": [{"id": "...", "occurredAt": "...", "agentId": "...", "agentName": "Builder", "sessionId": "...", "provider": "Claude Code", "outcome": "completed", "tokens": {}, "estimatedCostUsd": 0.5}],
  "rateLimits": [{"provider": "Claude Code", "rateLimitType": "seven_day", "status": "allowed_warning", "utilization": 0.8, "resetsAt": 1797530400, "windowMinutes": null, "limitName": null, "reportedAt": "..."}]
}
```

Every group has the same totals as `totals`. A token total is `null` when no turn of the group reported
that kind, and `estimatedCostUsd` adds up only the `turnsWithCost` turns that reported a cost. `turns`
are the latest 100, newest first. `rateLimits` has the last reading of each limit of each provider in
this project, newest first: quotas belong to the account, but a project only shows what its own agents
reported, so a reading can be old. Usage is never added up across projects.

### Environments

`PUT active/` and `import/` take a graph in the format of the [environments file](environments.md):
a `name`, its `environments`, each one with a `key`, a `name` and the `branch` that holds it, and its
`transitions`, which name environments by their key. `protectedBranches` are `main`, `master` and the
default branch of each codebase. A graph that breaks a [rule](environments.md#rules) is rejected with
422, and the error names the field, as in `transitions.0.requiresApproval`.

Each suggestion has an `id`, its `source` (`template` or `repository`), a `label`, a
`description`, and its `graph`, or `null` with the `problem` when the file of the codebase cannot be read.
The file of the codebase also has `matchesSaved`: whether it describes the active graph, whatever the
order of its transitions, or `null` when there is no active graph or the file cannot be read.

### Promotions

The review has the `repositoryId` and `repository` of the agent, a `problem` when nothing can be
compared (`no_environments`, `no_remote` or what GitHub said) and its `transitions`, in the order of
the environments. Each one has its `id`, its `source` and `target` (`key`, `name`, `branch`),
`requiresApproval`, which is also `true` when the target is a protected branch, `comparison`
(`aheadBy`, `behindBy`, the first 50 `commits`, oldest first, with `sha`, `title`, `author` and
`url`, `files`, `additions`, `deletions` and `url`), the `checks` of the last commit of the source,
its open `pullRequest`, the last `promotion` between those branches and its own `problem`. Checks and
pull request are only asked for when there is something to move.

A `promotion` has `id`, `agentId`, `repositoryId`, `transitionId`, `sourceBranch`, `targetBranch`,
`requiresApproval`, `requestedBy` (`user` or `agent`), `summary`, `status`, `note`, `pullRequest`
(`number` and `url`, or `null`), `createdAt` and `updatedAt`. Its statuses are `awaiting_approval`,
`approved` (its pull request is not open yet), `rejected`, `opened`, `merged` and `closed`.

Session statuses: `starting`, `running`, `waiting_for_input`, `waiting_for_approval`,
`cancelling`, `cancelled`, `completed`, `failed` and `disconnected`. A `disconnected` session lost its
process, or its last turn failed, but it keeps its conversation and accepts instructions. A `failed`
one had no conversation to keep.

## Errors

```json
{
  "error": {
    "code": "validation_error",
    "message": "This session has already finished.",
    "fields": { "session": ["This session has already finished."] }
  }
}
```

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | `invalid_request` | The request is missing something or has a wrong value |
| 403 | `invalid_origin`, `permission_denied` | Origin not allowed, or the CSRF token is missing |
| 404 | `not_found` | It does not exist in that project |
| 409 | `conflict` | It clashes with existing data |
| 422 | `validation_error` | The request is valid but not allowed now |
| 503 | `database_not_initialized`, `database_unavailable` | Run `make migrate`, or try again |

`fields` has the messages for each field when there are any.
