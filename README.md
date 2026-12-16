# Agentango

A visual, local-first control center for coding agents. Create agents on a canvas, give them
tasks in your own repositories, follow what they do live and answer their approval requests from
one place.

Agentango is part of the BrainBro ecosystem, and BrainBro is optional. It is in early
development.

## What works today

- **Agents on a canvas.** Claude Code and Codex agents, each with its own codebase, model,
  reasoning effort and approval mode.
- **A branch for each agent.** New agents work in their own Git branch and worktree, so several can
  work on the same repository at once. You see the branch, the folder and the uncommitted changes of
  each one.
- **Live sessions.** Start a task, send follow-up instructions, change the model, stop the agent or start a new conversation. Messages, activity and
  usage arrive as they happen and are stored locally.
- **Commands and skills.** Write `/` to a Claude Code agent to see the ones that it has, also yours and the
  ones of the project.
- **History.** The chat shows the current conversation. A new one starts without the context of the others,
  which stay in History: read them, or continue one with its context.
- **Restarts.** Conversations survive a restart of the backend: send a message and the agent
  continues where it was. One that was interrupted while working waits for you.
- **Low memory.** The process of an agent that is idle for 10 minutes closes, unless it left something
  running in the background. Your next message continues the same conversation.
- **Approvals.** Commands and file changes that need permission wait for you in Inbox, Focus and
  the canvas inspector. Nothing is approved on its own unless you choose `Auto review safe
  actions`, which uses the provider's own review mode.
- **Focus and Inbox.** One agent at a time, or everything that needs your attention: approvals
  and sessions that stopped with an error. On the canvas, those agents say
  `Blocked` and have a pulsing red border.
- **Agents that work together.** Connect two agents on the canvas to send a message, a handoff or a
  review. They can also ask for it themselves: a handoff or a review waits in Inbox until you allow it.
- **GitHub.** The Environments tab of an agent shows the pull request of its branch, its checks and
  every file it changed, committed or not, with the diff. In the Handoff tab you give it an issue,
  and GitHub confirms that it exists. It uses your `gh` login and only reads.
- **Sounds.** Optional, when an agent needs your approval, is blocked or stops with an error, while Agentango
  is open in the browser.

Not available yet: environments, promotions and native notifications. Dependencies drawn on the canvas are
visual only. The [issues](https://github.com/TheBrainBro/agentango/issues) are the roadmap.

> Agents that work directly in the project folder share it: the ones created before worktrees, the
> ones you create without their own branch, and all of them when the folder is not a Git repository.
> Avoid running two of those at once on the same codebase.

### Branches and worktrees

The branch of an agent is called `agentango/<agent>` and its folder is in `~/.agentango/worktrees`.
Both are created with its first task, from the branch you choose. Git only brings what is committed:

- Ignored `.env` and `.env.*` files are copied. To copy others, list them in a `.worktreeinclude`
  file at the root of the repository, with the syntax of `.gitignore`. Only ignored files are copied.
- Dependencies, such as `node_modules` or a virtual environment, have to be installed there.

Archiving an agent, or deleting a project, never removes a folder or a branch. When you delete an agent
you can also delete its folder, if everything in it is committed. Its branch goes too, unless it has
commits of its own. For the folders that stayed, run this in your repository:

```sh
git worktree remove <folder>   # it also deletes the ignored files of that folder, such as .env
git branch -d <branch>
```

If you delete the folder of an agent by hand, the app offers to create it again from its branch.

## Requirements

- Python 3.12 or newer
- Node.js 20.19 or newer
- At least one provider, installed and signed in:
  - Claude Code: `claude auth login`
  - Codex: `codex login`. On macOS, the Codex that comes with the ChatGPT app also works. Agentango
    uses it when `codex` is not in the `PATH`, and New agent shows the command to sign in.

Optional: the [GitHub CLI](https://cli.github.com), signed in with `gh auth login`, to see pull
requests and checks and to confirm issues. Without it everything else works.

Docker, Redis and a cloud account are not needed. Agentango never reads or stores provider
credentials.

## Get started

```sh
make install
make migrate
make dev
```

Open http://127.0.0.1:5173. The first time, Agentango asks for a project, a codebase, an agent and
its first task. Stop everything with `Ctrl+C`.

Run `make migrate` again after updating: `make dev` refuses to start with pending migrations.

## Configuration

The defaults work as they are. The backend reads these environment variables:

| Variable | Default | Use |
| --- | --- | --- |
| `AGENTANGO_ALLOWED_ORIGINS` | `http://127.0.0.1:5173,http://localhost:5173` | Local origins that can use the API, separated by commas |
| `AGENTANGO_WORKTREES_DIR` | `~/.agentango/worktrees` | Where the worktrees of new agents are created |
| `AGENTANGO_ATTACHMENTS_DIR` | `~/.agentango/attachments` | Where the images sent with messages are kept, while their agent exists |
| `DJANGO_DEBUG` | `false` | Django debug mode |
| `DJANGO_SECRET_KEY` | a development value | Django secret key |

Data is stored in `backend/db.sqlite3`. The API has no login, so it must only listen on
`127.0.0.1`.

## Development

```sh
make check      # lint, tests and build
make format     # format the backend
```

- [CONTRIBUTING.md](CONTRIBUTING.md): how to work on the project
- [docs/architecture.md](docs/architecture.md): how it works inside
- [docs/api.md](docs/api.md): the local API
- [docs/environments.md](docs/environments.md): the environments file of a project
- [docs/memory.md](docs/memory.md): optional memory with BrainBro
- [docs/adapters.md](docs/adapters.md): add a provider adapter
- [docs/PRODUCT_CONTEXT.md](docs/PRODUCT_CONTEXT.md): product vision and decisions

## License

Not decided yet. See [#29](https://github.com/TheBrainBro/agentango/issues/29).
