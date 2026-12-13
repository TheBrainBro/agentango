type PendingChange = { saved: string | undefined; last: Promise<unknown> };

/** Saves the model changes of each agent one at a time, so the last choice is the one that stays. */
export class ModelChanges {
  private pending = new Map<string, PendingChange>();

  /** Settles with the last change. A message waits for it, so it runs with the model on screen. */
  settled(agentId: string): Promise<unknown> {
    return this.pending.get(agentId)?.last ?? Promise.resolve();
  }

  /** `current` is the model before the change. When the last change fails, `onRevert` gets the
   * model that is really saved, which is not always the previous choice: that one can fail too. */
  async save({ agentId, current, model, request, onRevert }: {
    agentId: string;
    current: string | undefined;
    model: string;
    request: () => Promise<unknown>;
    onRevert: (saved: string | undefined) => void;
  }): Promise<void> {
    const entry = this.pending.get(agentId) ?? { saved: current, last: Promise.resolve() };
    const change = entry.last.catch(() => undefined).then(request).then(() => { entry.saved = model; });
    entry.last = change;
    this.pending.set(agentId, entry);
    try {
      await change;
    } catch (error) {
      if (entry.last === change) onRevert(entry.saved);
      throw error;
    } finally {
      if (entry.last === change) this.pending.delete(agentId);
    }
  }
}
