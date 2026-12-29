import type { StreamEvent } from './contract';
import { isSessionEnded } from './session';

type Closing = { sessionId: string; closed: Promise<void>; finish: () => void };

/** Conversations that the interface already shows as closed, while the backend closes them. The
 * backend starts no other conversation of the agent until then, so a first message waits here. */
export class SessionClosings {
  private closings = new Map<string, Closing>();

  constructor(private waitAtMostMs: number) {}

  begin(agentId: string, sessionId: string): void {
    let finish: () => void = () => undefined;
    const closed = new Promise<void>((resolve) => { finish = resolve; });
    this.closings.set(agentId, { sessionId, closed, finish });
  }

  /** The backend closed it, or refused to: either way, nothing is left to wait for. */
  end(sessionId: string): void {
    for (const [agentId, closing] of this.closings) {
      if (closing.sessionId !== sessionId) continue;
      closing.finish();
      this.closings.delete(agentId);
    }
  }

  /** Ends the closing that an event says is over. */
  follow(event: StreamEvent): void {
    if (event.sessionId && event.type === 'session.status_changed' && isSessionEnded(event.status)) this.end(event.sessionId);
  }

  /** Resolves once the conversation that is closing closed. Each time its event takes long, it asks
   * the backend (`stillOpen`), and keeps waiting while the backend says that it is open. It stops
   * after `rounds`, or when the backend does not answer: then the backend decides, and a refusal
   * sends the message back to the composer. */
  async closed(agentId: string, stillOpen: (sessionId: string) => Promise<boolean | null>, rounds = 10): Promise<void> {
    const closing = this.closings.get(agentId);
    if (!closing) return;
    let ended = false;
    void closing.closed.then(() => { ended = true; });
    for (let round = 0; round < rounds && !ended; round += 1) {
      const waited = new Promise<void>((resolve) => setTimeout(resolve, this.waitAtMostMs));
      await Promise.race([closing.closed, waited]);
      if (ended) break;
      if (await stillOpen(closing.sessionId) !== true) break;
    }
    // Once is enough: a later message does not wait again for an event that never came.
    if (this.closings.get(agentId) === closing) this.closings.delete(agentId);
  }
}
