# Provider adapters

A provider adapter lets Agentango run agents with another coding agent, next to Claude Code and
Codex. It is Python code in the backend: it starts the provider, sends it the instructions of the
user and turns what it does into [events](api.md#event-stream). Everything else, such as the queue
of messages, Stop, failures, the canvas and the Inbox, is the same for every provider.

Claude Code (`runtime/claude_code.py`) and Codex (`runtime/codex_app_server.py`) are adapters too,
and the best examples of a real one.

## The parts of an adapter

An adapter is a `ProviderAdapter` (`agents/runtime/registry.py`) with:

| Field | What it is |
| --- | --- |
| `name` | What agents store as their provider and the interface shows, such as `"Claude Code"`. Unique, whatever the case |
| `session_provider` | A subclass of `SessionProvider` (`runtime/base.py`) that runs one conversation. Agentango creates one for each session |
| `availability` | A function that says whether the provider is installed and signed in, as a `ProviderAvailability`. It can take a few seconds, runs on every check of the providers and must not raise |
| `models` | Optional. A function that takes the availability and returns the models the user can choose, made with `model()` from `runtime/model_catalog.py`. It is only called when the provider can be used |

`ProviderAvailability` has an `id`, the `name`, `available`, `authenticated`, the `version`, the
`reason` the user sees when it cannot be used, such as how to sign in, and its `capabilities`:
`start`, `resume`, `send`, `cancel`, `approvals`, `messages`, `artifacts`, `usage` and
`externalSessions`, each `supported` or `unsupported`.

Agentango never reads the credentials of a provider. Check whether it is signed in with its own
status command, as the built-in ones do.

## The session provider

Extend `SessionProvider` and implement:

| Method | What it does |
| --- | --- |
| `_open(resume_id)` | Start the process or connect to it. With `resume_id`, continue that conversation |
| `_run_turn(instruction, command_id, attachments)` | Run one turn. Record what happens with `self._events(...)` and end with `self._status("waiting_for_input")`. Raise to fail the turn |
| `_change_preferences(preferences)` | Use another model, effort or approvals from the next turn. Set `changes_approvals_in_turn = True` if the approvals can change while a turn runs |
| `_interrupt()` | Stop the turn that runs |
| `_release_pending_answers()` | Forget the approvals and questions of a turn that is being stopped |
| `_has_background_work()` | Whether something the agent started still runs after its turn |
| `_process_id()` | The process id, or `None` |
| `_close()` | End the process |
| `resolve_approval(approval_id, resolution)` | Answer an approval: `resolution` is `approved` or `rejected` |
| `resolve_question(question_id, reply)` | Answer a question of the agent |

Call `self._process_ended()` when the process ends and nobody asked for it. Save the id of the
provider's conversation in `Session.provider_session_id`, so it can be resumed.

The base class builds the events: `_message`, `_activity`, `_tool_started`, `_tool_completed`,
`_reasoning`, `_question_requested`, `_context`, `_usage` and `_status`. An approval is an
`approval.requested` event with an `approvalId`, a `title`, a `summary` and the `tool`.

Each session provider also receives:

- `self.memory`: what the project uses of [BrainBro](memory.md), with the `collection_id` and
  `collection_name` it chose, if any, or `None`. If the provider supports remote MCP servers, give
  it BrainBro through Agentango: `connections.brainbro_url` from `agents/mcp/connections.py`, with a
  token from `connections.open(...)` in an environment variable and never in its arguments,
  only let the tools that BrainBro marks as read-only run without asking, and give the agent the
  text of `memory_instructions(self.memory)` from `services/brainbro.py`, when there is one. Add it
  to the provider's own system prompt, never in its place.
- The [coordination tools](coordination.md#tools): give the provider the server in
  `agents/mcp/`, as both built-in adapters do. Add `agent_instructions(self.memory)` from
  `services/activity.py` to its system prompt where that replaces nothing of the user. The
  [activity](coordination.md#activity) of the others reaches the agent with each turn on its own.

Never wait for the provider inside a database transaction: SQLite has one writer, so it would stop
every other agent.

## Register it

```python
from agents.runtime import ProviderAdapter, register_provider

register_provider(ProviderAdapter("Echo", EchoProvider, echo_availability, echo_models))
```

`register_provider` replaces an adapter with the same name. Register it when Django starts, from the
`ready()` method of the `AppConfig` of a Django application in `INSTALLED_APPS`, or of `agents`
itself. From then on the provider is in `GET providers/`, the user can choose it for a new agent, and
its sessions start, receive messages, stop and fail like the others.

The interface shows a generic icon for a provider it does not know. To show its logo, follow
[branding.md](branding.md#adding-a-provider).

## Ship it as a package

An adapter does not have to live in Agentango's code. A Python package can declare it in the
`agentango.providers` [entry point](https://packaging.python.org/en/latest/specifications/entry-points/)
group, and Agentango registers it when the backend starts:

```toml
# pyproject.toml of the package
[project]
name = "agentango-echo"
version = "1.0.0"

[project.entry-points."agentango.providers"]
echo = "agentango_echo.adapter:ECHO"
```

The entry point names a `ProviderAdapter`, or a function without arguments that returns one or a
list of them, for a package with several providers or one that decides when the backend starts
which ones it offers.

Install it in the backend's environment and restart the backend:

```sh
backend/.venv/bin/pip install agentango-echo    # or: pip install -e path/to/agentango-echo
```

A package that fails to import, or returns something that is not a `ProviderAdapter`, is logged and
skipped: the backend and the other providers keep working. A package never replaces a provider that
is already registered: one named `Claude Code`, `Codex` or like another package's provider is
skipped with a warning, and the first one stays.

## A complete example

`backend/agents/tests/echo_provider.py` is the smallest adapter: it answers each message with what it
got. `backend/agents/tests/test_registry.py` registers it and runs a conversation with it.

```python
from agents.runtime import ProviderAdapter
from agents.runtime.availability import ProviderAvailability
from agents.runtime.base import SessionProvider
from agents.runtime.model_catalog import model


class EchoProvider(SessionProvider):
    name = "Echo"

    async def _open(self, resume_id):
        pass

    async def _run_turn(self, instruction, command_id, attachments=()):
        await self._events(
            self._message("assistant", f"Echo: {instruction}", command_id),
            self._status("waiting_for_input"),
        )

    # _change_preferences, _interrupt, _has_background_work, _process_id, _close,
    # _release_pending_answers, resolve_approval and resolve_question do nothing here.


# CAPABILITIES says which of start, resume, send... it supports: see echo_provider.py.
def echo_availability():
    return ProviderAvailability("echo", "Echo", True, True, "1.0", None, CAPABILITIES)


def echo_models(_availability):
    return [model("echo-1", "Echo 1", approval_modes=["ask"])]


ECHO = ProviderAdapter("Echo", EchoProvider, echo_availability, echo_models)
```

## Test it

Test a real adapter against a fake of the provider's protocol, as
`backend/agents/tests/mock_codex_app_server.py` does for Codex, never against the real provider:
a test must not need an account or leave conversations in its history.
