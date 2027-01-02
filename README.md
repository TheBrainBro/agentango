# Agentango

A visual, local-first control center for coding agents. Create agents on a canvas, give them
tasks in your own repositories, follow what they do live and answer their approval requests from
one place.

Agentango is part of the BrainBro ecosystem, and BrainBro is optional. It is in early
development.

[![Watch the Agentango demo](https://img.youtube.com/vi/F1_ntDumlXs/maxresdefault.jpg)](https://www.youtube.com/watch?v=F1_ntDumlXs)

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
  the canvas inspector, and you can approve the ones of an agent at once. Claude Code searches and
  reads the web without asking. Nothing else is approved on its own unless you choose `Auto review`,
  which uses the provider's own review mode. Settings has the mode that new agents start with.
- **Focus and Inbox.** One agent at a time, or everything that needs your attention: approvals
  and sessions that stopped with an error. On the canvas, those agents say
  `Blocked` and have a pulsing red border.
- **Agents that work together.** Connect two agents on the canvas to send a message, a handoff or a
  review. Drop the connection on empty canvas to create the agent it goes to. An agent created
  without a first task stays idle until you or another agent give it work. Agents can also ask for
  a handoff or a review themselves: it waits in Inbox until you allow it.
- **GitHub.** The Changes tab of an agent shows the pull request of its branch, its checks and
  every file it changed, committed or not, with the diff. Agents reserve the issues they work on, so
  two of them never take the same one. It uses your `gh` login. Settings, Integrations shows whether
  GitHub, Claude Code and Codex are installed and signed in.
- **Dictation.** The microphone button of a message, or `Cmd+Shift+Space` (`Ctrl+Shift+Space`
  elsewhere), writes what you say in English while you speak. It never sends on its own: read it,
  change it and send it. The speech is recognized on your computer with
  [TinyASR](https://github.com/dkaraush/tinyasr) and never leaves it. The first time, Agentango
  downloads its speech model, about 37 MB, once for every checkout and the desktop app.
- **Sounds and notifications.** Optional sounds when an agent needs your approval, is blocked or
  stops with an error, while Agentango is open. The [desktop app](#the-desktop-app) also shows a
  notification of macOS. In *Settings*, *Notifications* you choose the sound (Tango included),
  which kinds of alert you get, and turn on *Do not disturb* for an hour, eight hours or until
  you turn it off.

Dependencies drawn on the canvas are visual only. The [issues](https://github.com/TheBrainBro/agentango/issues) are the roadmap.

> Only one agent works directly in the project folder, so two agents never overwrite each other's
> files. The others need their own branch and folder, which is not possible when the folder is not a
> Git repository: archive the agent there to give the folder to another.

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

- macOS. Linux should work, but it is not tested yet. Windows is not supported.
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
make start
```

The first time it installs what Agentango needs and builds the interface, which takes a few
minutes. Then it opens http://127.0.0.1:8765 in your browser. Agentango asks for a project, a
codebase, an agent and its first task.

Agentango runs while `make start` runs. Closing the browser tab does not stop the agents. Stop it
with `Ctrl+C` in the terminal: agents that were working stop too, and wait for you when it starts
again.

### The desktop app

On macOS, Agentango can also run as an app, with its own window and an icon in the menu bar:

```sh
make desktop
```

It needs [Rust](https://rustup.rs) to build, and installs `Agentango.app` in `/Applications`. The
app is built on your Mac and is not signed, which macOS allows for apps that were not downloaded.

- Opening it runs `make start` from this folder, through your shell, so it uses the same Node.js and
  Python as the terminal. If `make start` is already running in a terminal, the app uses it.
- Closing the window keeps Agentango and the agents working. Open it again from the menu bar icon
  or the Dock. **Quit Agentango** in the menu bar icon stops the agents, as `Ctrl+C` does, unless
  the backend was started in a terminal.
- The number next to the menu bar icon says how many agents wait for you, and its menu lists
  them by project. Choose one to open what it waits for.
- Agentango Island lives in the notch: turn it on in Settings, Notifications, *Show island*. Move
  the cursor to the notch to see who works and who needs you, and choose an agent to open it. While
  an agent needs you, the notch shows how many. Without a notch, a small tab at the top center of
  the screen takes its place.
- macOS shows a notification when an agent needs your approval, is blocked or stops with an
  error, and the window is not in front. The app asks for permission the first time it opens; to
  change it later, use System Settings, Notifications. To turn them off in Agentango only, use
  *Desktop notifications* in *Settings*, *Notifications*.
- To update, `git pull` and open the app again: it builds what changed when it starts. Run
  `make desktop` again only when the app itself changes.
- What the backend prints goes to `~/.agentango/desktop.log`.
- If macOS says that the app uses significant energy, `make energy` shows which of its processes does.
- If the backend stops while the app is open, the window shows the end of that log and **Try
  again**. If it was started in a terminal and stops answering, the window offers to start it in
  the app. When the window is not in front, a notification says so.

### Your data

Everything is stored in `~/.agentango`, outside this folder, so updating the code never touches it:

- `agentango.sqlite3`, the database.
- `backups/`, a copy of the database from before each update that changes it. The last five stay.
- `secret_key`, created the first time. Only your user can read it.
- `worktrees/` and `attachments/`, the folders of the agents and the files sent to them.
- `dictation/`, the speech model of dictation, once you use it. Delete it to download it again.

If you used `make dev` before, the first `make start` copies its database, `backend/db.sqlite3`,
and leaves the original where it was. From then on, use only `make start` for your real work: both
copies point to the same agent folders.

### Update

```sh
git pull
make start
```

`make start` installs the new dependencies, builds the interface again and updates the database
when something changed.

### When it does not start

- **Port 8765 is in use**: another program uses it. Close it, or choose another port with
  `AGENTANGO_PORT=8766 make start`.
- **Agentango is already running**: it is open in another terminal or in the desktop app. Use
  that one, or stop it first.
- **Node.js or Python is missing or too old**: install the versions in
  [Requirements](#requirements) and run `make start` again.
- **The database could not be updated**: the message says where the copy from before the update
  is. Report it in an issue, with the message.

## Configuration

The defaults work as they are. The backend reads these environment variables:

| Variable | Default | Use |
| --- | --- | --- |
| `AGENTANGO_PORT` | `8765` | The port of `make start` |
| `AGENTANGO_DATA_DIR` | `~/.agentango` with `make start` | Where the database, its backups and the secret key are stored |
| `AGENTANGO_ALLOWED_ORIGINS` | the address of `make start`, or of the frontend in `make dev` | Local origins that can use the API, separated by commas |
| `AGENTANGO_WORKTREES_DIR` | `~/.agentango/worktrees` | Where the worktrees of new agents are created |
| `AGENTANGO_ATTACHMENTS_DIR` | `~/.agentango/attachments` | Where the files sent with messages are kept, while their agent exists |
| `AGENTANGO_DICTATION_DIR` | `~/.agentango/dictation` | Where the speech model of dictation is kept |
| `AGENTANGO_TIMING` | off | `1` logs how long each action and event takes, without their content |
| `DJANGO_DEBUG` | `false` | Django debug mode |
| `DJANGO_SECRET_KEY` | the one in the data folder, or a development value in `make dev` | Django secret key |

The API has no login, so it only listens on `127.0.0.1`.

## Development

```sh
make install    # frontend packages and backend/.venv
make migrate    # the development database, backend/db.sqlite3
make dev        # API on 127.0.0.1:8000 and frontend with live reload on 127.0.0.1:5173
make check      # lint, tests and build
make format     # format the backend
```

- [CONTRIBUTING.md](CONTRIBUTING.md): how to work on the project
- [docs/architecture.md](docs/architecture.md): how it works inside
- [docs/api.md](docs/api.md): the local API
- [docs/environments.md](docs/environments.md): the environments file of a project
- [docs/memory.md](docs/memory.md): optional memory with BrainBro
- [docs/adapters.md](docs/adapters.md): add a provider adapter
- [docs/branding.md](docs/branding.md): the Agentango brand and provider logos
- [SECURITY.md](SECURITY.md): what Agentango protects and how to report a vulnerability
- [docs/PRODUCT_CONTEXT.md](docs/PRODUCT_CONTEXT.md): product vision and decisions

## License

[Apache-2.0](LICENSE). The Agentango name and logo are not covered by it: see
[docs/branding.md](docs/branding.md). The files made by others, such as the provider logos, are
listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Report vulnerabilities as [SECURITY.md](SECURITY.md) explains, and follow the
[code of conduct](CODE_OF_CONDUCT.md).
