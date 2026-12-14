from dataclasses import dataclass


@dataclass(frozen=True)
class Preferences:
    """How an agent wants its provider to run. None leaves the choice to the provider."""

    model: str | None = None
    reasoning_effort: str | None = None
    approval_mode: str = "ask"

    @classmethod
    def of(cls, agent):
        return cls(agent.model or None, agent.reasoning_effort or None, agent.approval_mode)
