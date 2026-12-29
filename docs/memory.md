# Memory with BrainBro

Agentango can give its agents a [BrainBro](https://github.com/TheBrainBro/brainbro) as memory: they
search the notes there and save what they learn. It is optional and off until you connect one.
Without it, Agentango works the same, and nobody needs a BrainBro account.

BrainBro is the personal memory of the user. What the agents of one project share with each other is
the [knowledge](coordination.md#knowledge) of the project, which lives in Agentango and does not need
BrainBro.

## Connect BrainBro

You connect it once, for every project.

1. In Agentango, open *Settings*, *BrainBro*, and enter the MCP address of your BrainBro,
   such as `https://brainbro.example.com/api/mcp`.
2. Keep *Sign in* chosen and press *Connect*: BrainBro opens in a new tab. Sign in there if you
   are not, choose what Agentango may do and which collections it reaches, and allow it.
3. BrainBro sends you back to Agentango, which says that BrainBro is connected. Close that tab:
   Settings shows it too. Agentango now appears in BrainBro under *Connected apps*.

*Test connection* asks BrainBro for its tools, as an agent would, and says how many there are and
how many only read.

### With a personal token

For a BrainBro that does not offer sign-in for apps, choose *Personal token*:

1. In BrainBro, open *Settings*, *AI assistants*, and create a personal token. See
   [BrainBro's MCP guide](https://github.com/TheBrainBro/brainbro/blob/main/docs/mcp.md).
2. In Agentango, enter the token next to the address. *Test connection* checks it, and *Connect*
   saves it.

A personal token can do everything in BrainBro and does not expire. A sign-in can be limited to
some permissions and collections, and you can disconnect it in BrainBro at any time.

### Disconnect

*Disconnect* in Agentango forgets the tokens, and the agents stop using BrainBro at once, also in
the conversations that are open. With a sign-in, Agentango also asks BrainBro to end it, so it
leaves *Connected apps* in BrainBro. Signing in again, or switching to a personal token, ends the
old sign-in the same way, so no connection is left behind. What each project chose stays, for when
you connect it again.

When BrainBro cannot end it (it cannot be reached, it answers with an error, or it is a version
without a revocation endpoint), Agentango still disconnects, and Settings asks you to disconnect it
in BrainBro under *Connected apps* too. A sign-in made before Agentango supported this is not ended
either: connect again once to fix it.

Disconnecting Agentango in BrainBro also stops it. Settings then says that the sign-in expired or
was disconnected in BrainBro, and the agents stop using it until you connect again.

## Choose what each project uses

Once BrainBro is connected, every project uses all of it. In *Edit project*, *Memory*, each project
can choose instead:

- **Off**: its agents do not get BrainBro.
- **All of BrainBro**: everything the token reaches.
- **A collection**: its agents are told to keep to that collection and the collections inside it.
  The list comes from BrainBro.

A collection is an instruction to the agent, not a limit: BrainBro limits a token, not a project,
so an agent could still read or write elsewhere. Agentango cannot enforce it either: agents run as
your user and could read the token from the data folder. Anything that writes still waits for your approval,
so you see where before it happens. For a hard limit, use a token limited to some collections in
BrainBro: it limits every project.

The instruction is appended to the system prompt of Claude Code and goes to Codex as developer instructions.
Codex takes those in place of the `developer_instructions` of your Codex configuration, so Agentango
reads yours and sends them first, followed by its own.

A new collection reaches the next conversation of each agent: conversations that are already open
keep the one they were told. Turning BrainBro off for a project, or disconnecting it, stops it in
every conversation at once.

## What the agents can do

Agentango gives the BrainBro server, named `brainbro`, to every Claude Code and Codex conversation
of a project that uses it, next to its own [coordination tools](coordination.md#tools). The
provider calls BrainBro through Agentango, which adds the token.

- The tools that BrainBro marks as read-only (`readOnlyHint`), such as `search_items` and
  `get_item`, run without asking.
- Every other tool, such as `capture` or `edit_note`, waits for your approval in the Inbox, like a
  command. With *Auto review*, the provider's automatic review decides instead, as it does for its
  other actions.
- What the token cannot do, BrainBro refuses, and the agent sees why.

If BrainBro cannot be reached during a conversation, only its tools fail, with the reason: the
agent keeps working.

## The tokens

The personal token, or the tokens of a sign-in, stay in the local database of Agentango, on this
computer. The API never returns them: the interface only knows how BrainBro is connected, and an
empty token field keeps the saved one.

The providers never receive them. They reach BrainBro at an address of Agentango,
`/api/v1/brainbro/mcp/`, with a token of their own connection to Agentango that ends with the
conversation, and Agentango sends each request on to BrainBro with the token of BrainBro.

A sign-in gives an access token that lasts an hour and a refresh token. Agentango renews the access
token before it expires, or when BrainBro refuses it, so conversations that last longer keep
working. It renews one at a time, because BrainBro replaces both tokens every time.

The address must use `https`, because the token travels with every request. Plain `http` is only
accepted for a BrainBro on this computer (`localhost` or `127.0.0.1`). A redirect from the address of
BrainBro is followed only within the same scheme, host and port, so the token never goes to
another address: when BrainBro moved, enter its new address. The requests of the sign-in, which
do not carry the token, follow redirects to any `https` address. After signing in, BrainBro
sends the browser back to `http://127.0.0.1:<port>/api/v1/settings/brainbro/sign-in/callback/`,
the backend on this computer.

If BrainBro is behind Cloudflare or another proxy, it must let `/api/mcp` through. Agentango sends
`User-Agent: Agentango/0.1`.
