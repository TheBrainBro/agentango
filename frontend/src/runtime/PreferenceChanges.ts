type PendingChange<Value> = { saved: Value; last: Promise<unknown> };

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
   * be saved or not: `readSaved` asks the backend, before the next change runs, so what that one
   * takes back is what is really saved. Then `onRevert` shows it, if no change came after. */
  async save({ agentId, current, next, request, onRevert, revertsOn = () => true, readSaved }: {
    agentId: string;
    current: Value;
    next: Value;
    request: () => Promise<unknown>;
    onRevert: (saved: Value) => void;
    revertsOn?: (error: unknown) => boolean;
    readSaved?: () => Promise<Value | null>;
  }): Promise<void> {
    const entry = this.pending.get(agentId) ?? { saved: current, last: Promise.resolve() };
    // Whether what is saved is known once this change ends.
    let known = true;
    const change = entry.last.catch(() => undefined).then(request).then(
      () => { entry.saved = next; },
      async (error: unknown) => {
        if (!revertsOn(error)) {
          const saved = readSaved ? await readSaved().catch(() => null) : null;
          // Without an answer, nothing is shown on a guess.
          if (saved === null) known = false;
          else entry.saved = saved;
        }
        throw error;
      },
    );
    entry.last = change;
    this.pending.set(agentId, entry);
    try {
      await change;
    } catch (error) {
      if (entry.last === change && known) onRevert(entry.saved);
      throw error;
    } finally {
      if (entry.last === change) this.pending.delete(agentId);
    }
  }
}
