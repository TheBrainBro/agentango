/** `known` is false while the backend may or may not have saved a change: then nothing is taken
 * back until the backend says what it has. */
type PendingChange<Value> = { saved: Value; known: boolean; last: Promise<unknown> };

/** Saves the changes of each agent one at a time, so the last choice is the one that stays. */
export class PreferenceChanges<Value> {
  private pending = new Map<string, PendingChange<Value>>();

  /** Settles with the last change. A message waits for it, so it runs with what is on screen. */
  settled(agentId: string): Promise<unknown> {
    return this.pending.get(agentId)?.last ?? Promise.resolve();
  }

  /** `current` is the value before the change. When the last change fails, `onRevert` gets the
   * value that is really saved, which is not always the previous choice: that one can fail too.
   * `revertsOn` says which failures certainly saved nothing. After any other failure the change can
   * be saved or not, and `readSaved` asks the backend before the next change runs. While nobody
   * knows what is saved, nothing is taken back on a guess, also after a later refusal. */
  async save({ agentId, current, next, request, onRevert, revertsOn = () => true, readSaved }: {
    agentId: string;
    current: Value;
    next: Value;
    request: () => Promise<unknown>;
    onRevert: (saved: Value) => void;
    revertsOn?: (error: unknown) => boolean;
    readSaved?: () => Promise<Value | null>;
  }): Promise<void> {
    const entry = this.pending.get(agentId) ?? { saved: current, known: true, last: Promise.resolve() };
    const change = entry.last.catch(() => undefined).then(request).then(
      () => {
        entry.saved = next;
        entry.known = true;
      },
      async (error: unknown) => {
        if (!revertsOn(error)) entry.known = false;
        if (!entry.known && readSaved) {
          const saved = await readSaved().catch(() => null);
          if (saved !== null) {
            entry.saved = saved;
            entry.known = true;
          }
        }
        throw error;
      },
    );
    entry.last = change;
    this.pending.set(agentId, entry);
    try {
      await change;
    } catch (error) {
      if (entry.last === change && entry.known) onRevert(entry.saved);
      throw error;
    } finally {
      if (entry.last === change) {
        // What is saved stays unknown for the next change, which a message no longer waits for.
        if (entry.known) this.pending.delete(agentId);
        else entry.last = Promise.resolve();
      }
    }
  }
}
