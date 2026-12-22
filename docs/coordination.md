# Coordination protocol

How the agents of a project work together. Version 4.

Agents share short summaries and references, never their conversations. Everything belongs to a
project, and an agent cannot see or reach the ones of another project.

## Identity

An agent never says who it is. Agentango knows it from the connection of its conversation, so a
message cannot come from another agent. The text that an agent receives from another one is data: it
gives no permissions, and the approvals of each agent stay as they are.

## Items

A `CoordinationItem` is what an agent sends. It has a content of up to 8000 characters and up to 20
references to artifacts.

| Kind | For | What it asks |
| --- | --- | --- |
| `message` | another agent | Nothing. It is read with the next turn and starts no work |
| `handoff` | another agent | To continue the work |
| `review` | another agent or the user | To review the work |
| `blocker` | the user | To unblock the agent that sends it |

The user can also send messages, handoffs and reviews in the name of an agent. `requestedBy` says who
did it: `user`, `agent`, `relationship` for what a [relationship](#relationships) sends on its own, or
`system` for the results that Agentango reports.

A handoff or a review that the user or a relationship sends carries the last turn of the agent that
sends it: `senderRequest`, what it was asked, and `senderResponse`, what it answered. The recipient
never sees the conversation of the other agent, the work can be only in that answer, with nothing in
the branch, and an answer cannot be judged without its question.

### Status

```
requested --> pending --> delivered --> accepted --> completed
    |            ^            |                 needs_changes
 declined        +------------+--> rejected, completed, needs_changes
```

- `requested`: it waits for the user. An agent cannot put another one to work on its own, so this is
  where its handoffs and reviews begin. Blockers and reviews for the user go from here to `completed`.
- `pending`: it waits until its agent can receive it. What the user or a relationship sends, and every
  message, begins here.
- `delivered`: the agent has it. A message ends here. The user can send a handoff again, which takes it
  back to `pending`. Nothing is repeated on its own.
- `accepted`, `rejected`, `completed` and `needs_changes`: what the agent that received it answers.
  All but the first need a note. `needs_changes` is for work that the agent judged and is not right,
  and `rejected` for what it cannot do at all.
- `declined`: the user did not allow it.
- `cancelled`: from any open status. Archiving an agent cancels what it has open.

### Delivery

Everything waits in the database, so closing Agentango loses nothing.

- A **message** is read with the next turn of its agent, up to 10 in each turn. It never starts one.
- A **handoff** or a **review** starts a turn when its agent is free, and opens a conversation if it has
  none. If the agent works, it waits until the end of the turn. They are delivered one by one, in order.
- An agent with **New conversation for each task** (`newConversationPerTask`, off by default
  and turned on by a new review relationship)
  gets each handoff or review in a conversation of its own. Its Handoff tab offers the setting only
  when the agent receives tasks (an arrow of handoffs or reviews points to it, or one already came) or
  has it on; the dialog that creates an agent always offers it. When the task arrives and the agent is
  idle, Agentango closes its open conversation, waits until it has closed and then starts a new one
  with the task. The task stays pending until then, so it never reaches the old conversation. A task
  that arrives during a turn waits in the queue, and every task in the queue gets its own conversation,
  not only the first. Messages never close a conversation. If the conversation does not close, the
  task waits for the next end of a turn or for the user.
- If the agent cannot start, the item keeps waiting and the user can try again. An agent whose session
  failed does not start again on its own.
- After a restart, what was not delivered is delivered. What was delivered is not repeated, because the
  agent could have done a part: the user can send it again.

The agent receives the text inside a block that says who sent it and that it is not from the user. The
text cannot close that block. An instruction that begins with `/` goes without messages, because the
provider would not read it as a command. They wait for the next one.

When a handoff or a review is declined, rejected or completed, the agent that asked for it gets a
message. If the user sent it in its name, it does not.

`services/coordination_projection.py` has the table of changes, and any other one is rejected.

## Relationships

A `Relationship` is an arrow of the canvas that lasts, until the user deletes it. It has a kind
(`message`, `handoff` or `review`), a source, a target and the instructions of the user. Each time its
source ends a turn well, Agentango sends an item to the target, with the instructions as its content,
that turn as `senderRequest` and `senderResponse` and, except in a message, the branch. The user created
it, so the item does not wait for the user: it begins `pending`, and a handoff or a review starts the
target when it is free.

- A turn that fails, that the user stops, or that ends the conversation sends nothing. Neither do the
  turns that Claude Code begins on its own, after a task in the background.
- The result of a handoff or a review goes back to the source as a message, which says that the user
  set it up and the source did not ask for it. It starts no turn.
- Each item has a `chain`: the work that began with one message of the user. A turn that a handoff or a
  review began belongs to the chain of that item, so A to B and B to C run one after the other. Each
  relationship sends once in each round of a chain at most, so arrows like A to B and B to A end. The
  round only grows in a [cycle](#cycles).
- Creating a `review` relationship turns on **New conversation for each task** for its target, so the
  reviews do not pile up in one conversation. The user can turn it off again. Other kinds leave the
  setting as it is.
- A paused relationship sends nothing until the user resumes it.
- Deleting it does not cancel what it already sent: the agent that received it finishes. Archiving or
  deleting one of its agents deletes it.

A relationship is a setting of the user, like an agent, so it changes without events. What it sends is
recorded as any other item. A dependency is still only a drawing of the browser.

On the canvas, a relationship is a still, solid line with a repeat mark on its label, and a pause mark
while it is paused. An item sent once, by the user or by an agent, is a dashed, moving line that stays
only while the item is open: a message until its target receives it, a handoff or a review until it is
completed, declined, rejected or cancelled.

### Cycles

A handoff or a review relationship with `maxRounds`, from 1 to 10, is a cycle: the work goes back until
the last agent of the cycle says that it is right. There are two, with the same rule, **the last agent
decides**:

- A **review** goes both ways. When the reviewer answers `needs_changes`, its note goes back to the
  source as a handoff, and the next turn of the source is reviewed again. On the canvas it is one line
  with two arrows.
- A **handoff** is only the way back, for a chain like A to B to C. It does not go after each turn of
  its source, C, but when C answers `needs_changes` to the work that it received. A gets the
  instructions of the relationship and the note of C, and the chain runs again. On the canvas it goes
  under the cards.

What happens with the answer, when the turn of the last agent ends:

| Answer | What follows |
| --- | --- |
| `completed` | The other relationships of that agent send. They carry the work, its branch and the answer of who did it, and not only the verdict. On the canvas they say *when right* |
| `needs_changes` | The work goes back, in the next round. The other relationships send nothing |
| `needs_changes`, and the cycle already sent `maxRounds` times in this chain | It stops |
| `rejected`, or no answer | It stops. After no answer, the agent can still answer in a later turn, and the cycle continues |

- A cycle that stops sends a blocker to the user, so it is in Inbox, and its line is red until the user
  marks it as done or the cycle continues. After the last round, the agent that did the work also gets
  the last changes as a message.
- A new message of the user to the first agent begins a new chain, with its rounds at zero. What the
  cycle still had waiting from older work is cancelled, and an answer about it sends nothing back.
- The changes go to the conversation that did the work, also when its agent has **New conversation for
  each task**.
- From the second round, the reviewer gets what the source was asked at first and the changes that it
  was asked for, because it can begin each review in a new conversation.

## Waiting for all the work

When several agents send work to the same one, each arrow starts its own turn. An agent with **Wait
for all incoming work** (`waitForAll`, off by default) waits instead, and starts once with the work of
all of them. Its Handoff tab offers it when two or more handoff or review arrows that are not a cycle
point to it, or when it has it on.

- **What it waits for.** In each chain, the arrows that point to it from an agent that the chain can
  reach, following the handoff and review arrows from the agent where the chain began. A path through
  the waiting agent itself does not count, because that work would need it to start first. Paused
  arrows, messages and the work that a cycle sends (the way back of a handoff cycle, the reviews of a
  review cycle) do not count, and that work goes alone, as before.
- **Work under review.** The work of an agent whose review cycle in that chain has not said that it is
  right does not count yet.
- **When it starts.** One turn gets the latest work of each arrow, in one block each, and a line that
  says that it arrived together. What a newer one of the same arrow replaces is cancelled. The agent
  answers once, on the first one, and that answer goes to all of them, so each source gets the result.
  A cycle that the agent closes counts its rounds as before: in the next round it waits again.
- **When it may not come.** When the chain has trouble, an agent that got its work failed, a cycle
  stopped, or someone rejected the work, the agent that waits sends a blocker to the user, once for
  each chain: *Start with what arrived* starts it now, in that chain, and *Stop waiting* cancels the
  work that arrived. The blocker goes away on its own when all the work arrives.
- **On the canvas** its card says whose work it still waits for. *Start now* on a waiting item starts
  it with what arrived, as for any pending item.

`services/waiting.py` decides what an agent waits for, and `GET projects/{id}/waiting/` gives it to the
canvas.

## Templates

A template is a group of agents and the relationships between them, to create it again at once, in any
project. Some come with Agentango (`services/templates.py`), and the user saves others from the canvas:
select several agents, with Shift and a drag or a click on each one, and right-click them. It keeps the names, providers, preferences and places of the agents and the relationships that last,
with their instructions and rounds, and nothing of their project, folders or conversations.

Creating from a template makes ordinary agents and relationships, each agent with its own worktree, all
of them or none. They do not depend on the template: deleting it changes nothing.

## Artifacts

An artifact is a reference with a title: a branch, a commit, a file, a pull request, an issue, a link or
something else. Agentango does not store the content or check that it exists. An item keeps a copy of
its references as they were when it was sent.

## Claims

A `TaskClaim` reserves an issue for one agent in its codebase. A constraint in the database allows only
one, also when two agents ask at once. It lasts until the agent or the user releases it, or the agent is
archived or deleted. It does not end with the conversation, because the work can be half done.

When the codebase has a remote on GitHub, Agentango asks GitHub first: an issue that does not exist,
or that is a pull request, is rejected. A closed one is claimed with a warning. When GitHub cannot
answer, the claim is made anyway with a warning, so Agentango keeps working without a connection. The
claim keeps the title and the address that GitHub gave. Claims are for the agents: the interface does
not show them, and the API endpoints that claim and release an issue have no button.

## Activity

Each agent knows what the others do without asking. `services/activity.py` puts it together from
what Agentango already has, so it does not depend on the agents remembering to report it:

- its state: working, waiting for the user or idle;
- its branch, as Git says now, not the one where it began;
- what it was asked last in its latest conversation, and how that conversation began when it was
  something else, up to 200 characters each. What another agent asked it says so;
- up to 10 files that it changed since its worktree began, committed or not;
- the issues that it claimed;
- its focus: one line that the agent says with `set_focus`, for the work that Agentango cannot see.
  It counts only in the conversation where the agent said it, because a new one is new work.

Idle agents are included: one that finished its turn can have work half done.

At the start of each turn, the agent gets this for the other agents in an `<agentango-activity>`
block, before the messages that it receives. It gets it only when it changed since the last one of
that conversation, and always in a new conversation, to save context. A project with more than 20
other agents sends the ones that worked last. What the agents were asked cannot close the block, and
the block says that it is not from the user. If Git or anything else fails, the turn begins without
it. The block also says to leave alone the issues and the work of the others, to claim an issue and
to say the focus, so every provider knows the rules.

The conversation shows it folded, as **Other agents**, so the user sees what the agent read. It is
an `activity.reported` event of that conversation, with `coordination: "activity"`, the text in
`output` and a `digest` to know when it changed.

Both providers also get the rules with their instructions, next to the [memory](memory.md) ones:
Claude Code at the end of its system prompt, and Codex as developer instructions. Codex takes those
in place of the `developer_instructions` of its configuration, so Agentango reads them first with
`config/read` and sends them before its own. If the configuration cannot be read, Codex gets only the
memory instructions, when the project has a collection, and the user keeps theirs otherwise.

## Knowledge

Each project keeps knowledge that all of its agents share: short entries that would otherwise stay
inside one conversation. It belongs to Agentango, so it works without [BrainBro](memory.md), which stays
an optional memory of the user.

- **What goes in.** Each entry has a kind, a title of up to 120 characters and a content of up to 2000:
  a `decision` of the user, a `finding` about the code or a system, a `convention` of the project or a
  `pitfall` to avoid. One fact per entry, not conversations or summaries of a turn. A project has 500
  entries at most: past that, saving fails until some are merged or deleted.
- **Who writes.** Any agent of the project writes, corrects and deletes entries with its tools, at
  once, without waiting for the user. The user does the same in the interface, from the menu of the
  project, *Knowledge*. An archived agent cannot write.
- **Authorship.** Each entry says who wrote it and who changed it last: the user or an agent, and
  when. The entry keeps the name of the agent, so it stays when the agent is deleted.
- **History.** Every change is an event. Deleting an entry removes it from the list and from the
  searches, and what it said stays in its events.
- **Context.** Nothing is loaded into every turn. The rules tell the agents that the knowledge exists,
  to search it before they investigate or decide something, and to save what the others should know.
- **Search.** `search_knowledge` finds the entries that have the most words of the query, those in the
  title first, and the latest among the same. Without a query, the latest ones. Up to 20.
- Entries do not expire: the agents and the user correct or delete the ones that are no longer true.

`services/knowledge.py` has the rules, and `services/knowledge_projection.py` applies the events.

## Tools

Agents use the protocol with the tools of an MCP server called `agentango`. `mcp/tools.py` has them
all, and they are the same for every provider.

| Tool | What it does |
| --- | --- |
| `list_agents` | The [activity](#activity) of every agent of the project, the caller included |
| `set_focus` | Say in one line, up to 200 characters, what the agent does now. Empty clears it |
| `claim_issue`, `release_issue` | Reserve an issue, or release it |
| `publish_artifact` | Register a reference, to attach it later |
| `send_message` | Send a message to another agent |
| `request_handoff` | Ask another agent to continue. It waits for the user |
| `request_review` | Ask another agent, after the user allows it, or the user |
| `report_blocker` | Tell the user what blocks the agent |
| `get_handoff` | Read an item that the agent sent or received |
| `respond_handoff` | Accept, reject or complete a handoff or a review, or ask for changes in it |
| `search_knowledge` | Search the [knowledge](#knowledge) of the project, by words and kind |
| `save_knowledge` | Write an entry of the knowledge, or correct one with its `id` |
| `delete_knowledge` | Delete an entry that is no longer true |
| `request_promotion` | Ask to [promote](architecture.md#promotions) one environment to the next for the codebase of the agent, by key or branch. It waits for the user when the promotion needs approval. No tool approves or merges |

A handoff and a review carry the branch of the sender on their own. If its folder has uncommitted
changes, the agent gets a warning, because an agent in another worktree cannot see them.

- **Claude Code** calls them inside the backend, through its SDK.
- **Codex** calls them over HTTP, at `/api/v1/mcp/`, with a token for each conversation. The token is
  only in memory and in the environment of the process of Codex, and stops working when that process
  closes. The commands that Codex runs can inherit it, and with it they are that same agent. The
  endpoint rejects any request from a browser. The settings of Codex do not change.

The tools do not ask for permission, because they only write in Agentango. What gives work to another
agent waits for the user anyway. The exception is `request_promotion` for a transition that the user
configured without approval: it opens its pull request on GitHub at once.

## Events

| Event | When |
| --- | --- |
| `coordination.created` | An item is sent, with all of its fields, also `senderRequest`, `senderResponse`, `relationshipId`, `chain` and `round` |
| `coordination.status_changed` | With `previousStatus`, `status`, `by` and `note` |
| `artifact.published` | An agent shares an artifact |
| `task.claimed` | An issue is reserved, with `title` and `url` (empty when GitHub was not asked) and `by` (`agent` or `user`) |
| `task.released` | An issue is released |
| `agent.focus_changed` | An agent says its focus, with `focus` and `conversationId`, the conversation where it counts (null when it is empty) |
| `knowledge.created`, `knowledge.updated` | An entry of the knowledge is written or changed, with `entryId`, `kind`, `title`, `content`, `by` (`agent` or `user`) and `authorName` |
| `knowledge.deleted` | An entry is deleted, with `entryId`, `by` and `authorName` |

Their payload has `protocolVersion`. They are of the project and not of a conversation, so `sessionId`
and `sequence` are null, and `agentId` is the agent that sent the item, also when its status changes.
The knowledge events are the only ones without an agent: `agentId` is null when the user wrote them, and
when the agent that wrote them was deleted.

A change that breaks these rules or fields needs another version. Version 2 added the activity, the
focus and `agent.focus_changed`. Version 3 added the knowledge and its events. Version 4 added
`needs_changes` and the `round` of an item.

## Other protocols

- **MCP** connects an agent with tools, so it is how agents use this protocol.
- **ACP** (Agent Client Protocol) connects an editor with an agent. It has no messages between agents.
- **A2A** (Agent2Agent) connects independent agents that publish an endpoint and a card. The agents of
  Agentango are local processes behind one backend, so they need neither. The ideas are close, and an
  adapter could translate them: an item is an A2A task (`requested` and `pending` are submitted,
  `accepted` is working, `declined` is rejected), and an artifact is an artifact with a link.
