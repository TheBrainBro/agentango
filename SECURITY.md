# Security policy

## Supported versions

Agentango is in its 0.x series. Only the latest release receives security fixes. Fixes ship in a
new release, not as patches to older ones, so the way to get one is to update to the latest
release, listed on the [releases page](https://github.com/TheBrainBro/agentango/releases/latest).

| Version        | Security fixes |
| -------------- | -------------- |
| Latest release | Yes            |
| Older releases | No             |

## Reporting a vulnerability

Report vulnerabilities privately, through
[GitHub private vulnerability reporting](https://github.com/TheBrainBro/agentango/security/advisories/new).
Do not open a public issue, pull request or discussion about them.

Include what an attacker can do, the steps to reproduce it, and the version or commit you tested.
The maintainer will confirm the report, agree with you on a fix and a date to publish it, and credit
you in the advisory unless you prefer not to be named.

Fixes go into `develop` and ship in the next release ([docs/releasing.md](docs/releasing.md)).

Agentango is maintained by one person, so there are no guaranteed response times. Every report is
read and answered as soon as possible. Please keep the vulnerability private until the fix is
released.

## What Agentango protects

Agentango runs on your computer and starts coding agents with your user and your permissions. Its
design, in detail in [docs/architecture.md](docs/architecture.md#security):

- **Local only.** The API has no login, so it listens only on `127.0.0.1` and accepts only the
  `127.0.0.1` and `localhost` host names.
- **Other websites cannot use it.** A request with an `Origin` header must come from the Agentango
  interface, and every change needs a CSRF token.
- **Only running agents use the agent tools.** The tools that agents use to work together, at
  `/api/v1/mcp/`, need the token of an open conversation, act within its project and reject browser
  requests.
- **The interface runs only its own scripts.** A Content Security Policy blocks inline scripts and
  scripts from other origins, so what agents write cannot run in the page.
- **Everything is scoped to a project.** An id is never trusted without its project.
- **Text is data.** What agents, providers, issues or pull requests write never grants permissions
  or approves anything.
- **Provider credentials are never read.** Claude Code and Codex keep their own sign-in. Agentango
  checks whether they are signed in with their own status commands, and never reads or stores their
  credentials.
- **GitHub is read-only, except one action.** Agentango uses the sign-in of `gh` and does not store
  its token. It only reads the repository of the project, and opens the pull request of a promotion
  between two environments, after your approval when one is needed. It never merges or pushes.

## What it does not protect

- **What an agent does.** An agent runs commands and changes files with the permissions you give it
  in its approval settings. Agentango shows its approval requests, but cannot undo a command that
  ran or limit what the provider allows.
- **Your computer account.** Anyone who can act as your user can read the data folder
  (`~/.agentango`, or `backend/db.sqlite3` in development): the conversations, the history and the
  BrainBro token, which is stored there without encryption. Programs you run can also call the
  local API.
- **BrainBro collections.** The collection of a project is an instruction to its agents, not a
  limit: they can reach everything the BrainBro token reaches, and they could read the token from
  the data folder. To limit them, use a BrainBro token limited to some collections.
- **Shared resources between worktrees.** Agents with the same `.env` use the same ports and
  databases.

A report about one of these limits is still welcome when Agentango makes it worse than it needs to
be, for example by granting an agent more than you approved.
