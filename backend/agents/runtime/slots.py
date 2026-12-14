"""How many agents work at once. The others wait here, in the order of their messages."""

import asyncio
from contextlib import contextmanager

from agents.models.settings import DEFAULT_WORKING_AGENTS


class Ticket:
    """The place of a message: it waits, then it works, and then it is gone."""

    def __init__(self, owner):
        self.owner = owner
        self.granted = False
        # The user took the message back before it began.
        self.withdrawn = False
        self.begun = False
        # An agent that waits for the user does not use a slot.
        self.paused = False
        self._ready = asyncio.Event()

    async def wait(self):
        await self._ready.wait()

    def wake(self):
        self._ready.set()


class WorkSlots:
    """Only the loop of the supervisor uses it, except `limit`.

    An owner is a provider, which runs one turn at a time. Its next message does not wait for a slot
    until that turn ends, but it keeps its place in the order."""

    def __init__(self):
        # None until it is read from the database.
        self.limit = None
        self._waiting = []
        self._working = []

    @contextmanager
    def ticket(self, owner):
        ticket = Ticket(owner)
        self._waiting.append(ticket)
        self.grant()
        try:
            yield ticket
        finally:
            self.release(ticket)

    def occupy(self, owner):
        """A slot for a turn that already began, even if there is none left."""
        ticket = Ticket(owner)
        ticket.granted = ticket.begun = True
        self._working.append(ticket)
        return ticket

    def release(self, ticket):
        if ticket in self._waiting:
            self._waiting.remove(ticket)
        if ticket in self._working:
            self._working.remove(ticket)
        self.grant()

    def grant(self):
        limit = self.limit or DEFAULT_WORKING_AGENTS
        for ticket in list(self._waiting):
            if sum(not working.paused for working in self._working) >= limit:
                return
            if not self._is_working(ticket.owner):
                self._waiting.remove(ticket)
                self._working.append(ticket)
                ticket.granted = True
                ticket.wake()

    def is_queued(self, owner):
        """Whether an owner has nothing running and its message waits for the slot of another."""
        waits = any(ticket.owner is owner for ticket in self._waiting)
        return waits and not self._is_working(owner)

    def withdraw(self, owner):
        """Take back the messages that did not begin. Returns whether there was any."""
        tickets = [
            ticket
            for ticket in self._waiting + self._working
            if ticket.owner is owner and not ticket.begun
        ]
        for ticket in tickets:
            ticket.withdrawn = True
            ticket.wake()
            self.release(ticket)
        return bool(tickets)

    def drop(self, owner):
        """Let the messages of an owner that ended continue without a slot, to say it."""
        for ticket in [ticket for ticket in self._waiting if ticket.owner is owner]:
            self._waiting.remove(ticket)
            ticket.wake()

    def pause(self, owner):
        self._set_paused(owner, True)
        self.grant()

    def resume(self, owner):
        """Count an agent again, even over the limit: the user already answered it."""
        self._set_paused(owner, False)

    def _set_paused(self, owner, paused):
        for ticket in self._working:
            if ticket.owner is owner:
                ticket.paused = paused

    def _is_working(self, owner):
        return any(ticket.owner is owner for ticket in self._working)


slots = WorkSlots()
