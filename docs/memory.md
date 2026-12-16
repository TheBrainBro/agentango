# Memory with BrainBro

A project can give its agents a [BrainBro](https://github.com/TheBrainBro/brainbro) as memory: they
search the notes there and save what they learn. It is optional and off by default. Without it,
Agentango works the same, and nobody needs a BrainBro account.

## Connect a project

1. In BrainBro, open *Settings*, *AI assistants*, and create a personal token. Limit it to the
   collections of this project (*Collections* on the token), so its agents only see and write
   there. See [BrainBro's MCP guide](https://github.com/TheBrainBro/brainbro/blob/main/docs/mcp.md).
2. In Agentango, open *Edit project*, *Memory*, and enter the MCP address of your BrainBro, such as
   `https://brainbro.example.com/api/mcp`, and the token.
3. *Test connection* asks BrainBro for its tools, as an agent would, and says how many there are
   and how many only read. *Save* keeps it.

The connection belongs to one project. Other projects do not see it, and each can use its own
BrainBro or a token limited to other collections. *Disconnect* removes it.

Conversations that are already open keep what they had when they opened. The next conversation of
each agent uses the new settings.

## What the agents can do

Agentango gives the BrainBro server, named `brainbro`, to every Claude Code and Codex conversation
of the project, next to its own [coordination tools](coordination.md#tools). The provider calls
BrainBro directly.

- The tools that BrainBro marks as read-only (`readOnlyHint`), such as `search_items` and
  `get_item`, run without asking.
- Every other tool, such as `capture` or `edit_note`, waits for your approval in the Inbox, like a
  command. With *Auto review*, the provider's automatic review decides instead, as it does for its
  other actions.
- What the token cannot do, BrainBro refuses, and the agent sees why.

If BrainBro cannot be reached during a conversation, only its tools fail: the agent keeps working.

## The token

The token stays in the local database of Agentango, on this computer. The API never returns it:
the interface only knows whether there is one, and an empty field keeps the saved one.

The providers receive it in an environment variable, `AGENTANGO_BRAINBRO_TOKEN`, and put it in
their requests themselves. It is never in their arguments, so other programs on the computer
cannot read it from the list of processes.

The address must use `https`, because the token travels with every request. Plain `http` is only
accepted for a BrainBro on this computer (`localhost` or `127.0.0.1`).

## Signing in with OAuth

Not supported yet: Agentango only uses personal tokens. BrainBro also lets apps sign in with OAuth,
which could replace the token later.
