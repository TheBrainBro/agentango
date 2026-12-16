# Memory with BrainBro

Agentango can give its agents a [BrainBro](https://github.com/TheBrainBro/brainbro) as memory: they
search the notes there and save what they learn. It is optional and off until you connect one.
Without it, Agentango works the same, and nobody needs a BrainBro account.

## Connect BrainBro

You connect it once, for every project.

1. In BrainBro, open *Settings*, *AI assistants*, and create a personal token. See
   [BrainBro's MCP guide](https://github.com/TheBrainBro/brainbro/blob/main/docs/mcp.md).
2. In Agentango, open *Settings*, *BrainBro memory*, and enter the MCP address of your BrainBro,
   such as `https://brainbro.example.com/api/mcp`, and the token.
3. *Test connection* asks BrainBro for its tools, as an agent would, and says how many there are and
   how many only read. *Connect* saves it.

*Disconnect* removes it. What each project chose stays, for when you connect it again.

## Choose what each project uses

Once BrainBro is connected, every project uses all of it. In *Edit project*, *Memory*, each project
can choose instead:

- **Off**: its agents do not get BrainBro.
- **All of BrainBro**: everything the token reaches.
- **A collection**: its agents are told to keep to that collection and the collections inside it.
  The list comes from BrainBro.

A collection is an instruction to the agent, not a limit: BrainBro limits a token, not a project,
so an agent could still read or write elsewhere. Anything that writes still waits for your approval,
so you see where before it happens. For a hard limit, use a token limited to some collections in
BrainBro: it limits every project.

The instruction is appended to the system prompt of Claude Code and goes to Codex as developer instructions.
For Codex, it takes the place of `developer_instructions` in your Codex configuration, for these
conversations only.

Conversations that are already open keep what they had when they opened. The next conversation of
each agent uses the new settings.

## What the agents can do

Agentango gives the BrainBro server, named `brainbro`, to every Claude Code and Codex conversation
of a project that uses it, next to its own [coordination tools](coordination.md#tools). The
provider calls BrainBro directly.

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

If BrainBro is behind Cloudflare or another proxy, it must let `/api/mcp` through. Agentango sends
`User-Agent: Agentango/0.1`.

## Signing in with OAuth

Not supported yet: Agentango only uses personal tokens. BrainBro also lets apps sign in with OAuth,
which could replace the token later.
