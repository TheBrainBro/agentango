# Coordination protocol

How the agents of a project work together. Version 1.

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
did it: `user`, `agent`, or `system` for the results that Agentango reports.

### Status

```
requested --> pending --> delivered --> accepted --> completed
    |            ^            |
 declined        +------------+--> rejected, completed
```

- `requested`: it waits for the user. An agent cannot put another one to work on its own, so this is
  where its handoffs and reviews begin. Blockers and reviews for the user go from here to `completed`.
- `pending`: it waits until its agent can receive it. What the user sends, and every message, begins
  here.
- `delivered`: the agent has it. A message ends here. The user can send a handoff again, which takes it
  back to `pending`. Nothing is repeated on its own.
- `accepted`, `rejected` and `completed`: what the agent that received it answers. The last two need a
  note.
- `declined`: the user did not allow it.
- `cancelled`: from any open status. Archiving an agent cancels what it has open.

### Delivery

Everything waits in the database, so closing Agentango loses nothing.

- A **message** is read with the next turn of its agent, up to 10 in each turn. It never starts one.
- A **handoff** or a **review** starts a turn when its agent is free, and opens a conversation if it has
  none. If the agent works, it waits until the end of the turn. They are delivered one by one, in order.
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

## Artifacts

An artifact is a reference with a title: a branch, a commit, a file, a pull request, an issue, a link or
something else. Agentango does not store the content or check that it exists. An item keeps a copy of
its references as they were when it was sent.

## Claims

A `TaskClaim` reserves an issue for one agent in its codebase. A constraint in the database allows only
one, also when two agents ask at once. It lasts until the agent or the user releases it, or the agent is
archived or deleted. It does not end with the conversation, because the work can be half done. Nobody
checks on GitHub that the issue exists.

## Tools

Agents use the protocol with the tools of an MCP server called `agentango`. `mcp/tools.py` has them
all, and they are the same for every provider.

| Tool | What it does |
| --- | --- |
| `list_agents` | The agents of the project: state, branch, issues and the first 200 characters of the task |
| `claim_issue`, `release_issue` | Reserve an issue, or release it |
| `publish_artifact` | Register a reference, to attach it later |
| `send_message` | Send a message to another agent |
| `request_handoff` | Ask another agent to continue. It waits for the user |
| `request_review` | Ask another agent, after the user allows it, or the user |
| `report_blocker` | Tell the user what blocks the agent |
| `get_handoff` | Read an item that the agent sent or received |
| `respond_handoff` | Accept, reject or complete a handoff or a review |

A handoff and a review carry the branch of the sender on their own. If its folder has uncommitted
changes, the agent gets a warning, because an agent in another worktree cannot see them.

- **Claude Code** calls them inside the backend, through its SDK.
- **Codex** calls them over HTTP, at `/api/v1/mcp/`, with a token for each conversation. The token is
  only in memory and in the environment of the process of Codex, and stops working when that process
  closes. The commands that Codex runs can inherit it, and with it they are that same agent. The
  endpoint rejects any request from a browser. The settings of Codex do not change.

The tools do not ask for permission, because they only write in Agentango. What gives work to another
agent waits for the user anyway.

## Events

| Event | When |
| --- | --- |
| `coordination.created` | An item is sent, with all of its fields |
| `coordination.status_changed` | With `previousStatus`, `status`, `by` and `note` |
| `artifact.published` | An agent shares an artifact |
| `task.claimed`, `task.released` | An issue is reserved or released |

Their payload has `protocolVersion`. They are of the project and not of a conversation, so `sessionId`
and `sequence` are null, and `agentId` is the agent that sent the item, also when its status changes.

A change that breaks these rules or fields needs another version.

## Other protocols

- **MCP** connects an agent with tools, so it is how agents use this protocol.
- **ACP** (Agent Client Protocol) connects an editor with an agent. It has no messages between agents.
- **A2A** (Agent2Agent) connects independent agents that publish an endpoint and a card. The agents of
  Agentango are local processes behind one backend, so they need neither. The ideas are close, and an
  adapter could translate them: an item is an A2A task (`requested` and `pending` are submitted,
  `accepted` is working, `declined` is rejected), and an artifact is an artifact with a link.
