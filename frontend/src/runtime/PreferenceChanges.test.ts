import { describe, expect, it, vi } from 'vitest';

import { PreferenceChanges } from './PreferenceChanges';

const saved = () => Promise.resolve();
const rejected = () => Promise.reject(new Error('Offline'));

function save(changes: PreferenceChanges<string>, current: string, model: string, request: () => Promise<unknown>, onRevert: (model: string) => void) {
  return changes.save({ agentId: 'agent-1', current, next: model, request, onRevert });
}

describe('Preference changes', () => {
  it('goes back to the saved model when two changes in a row fail', async () => {
    const onRevert = vi.fn();
    const changes = new PreferenceChanges<string>();
    await Promise.allSettled([save(changes, 'sonnet', 'opus', rejected, onRevert), save(changes, 'opus', 'haiku', rejected, onRevert)]);

    expect(onRevert).toHaveBeenCalledExactlyOnceWith('sonnet');
  });

  it('keeps the last choice when an earlier change to the same model fails', async () => {
    const onRevert = vi.fn();
    const changes = new PreferenceChanges<string>();
    await Promise.allSettled([
      save(changes, 'sonnet', 'opus', rejected, onRevert),
      save(changes, 'opus', 'sonnet', saved, onRevert),
      save(changes, 'sonnet', 'opus', saved, onRevert),
    ]);

    expect(onRevert).not.toHaveBeenCalled();
  });

  it('makes a message wait for the change, and fail with it', async () => {
    const changes = new PreferenceChanges<string>();
    const change = save(changes, 'sonnet', 'opus', rejected, vi.fn());
    await expect(changes.settled('agent-1')).rejects.toThrow('Offline');
    await expect(change).rejects.toThrow('Offline');

    await expect(changes.settled('agent-1')).resolves.toBeUndefined();
  });
});

describe('a preference change whose answer was lost', () => {
  it('is not taken back, because the backend can have saved it', async () => {
    const onRevert = vi.fn();
    const changes = new PreferenceChanges<string>();
    const lost = () => Promise.reject(new TypeError('Load failed'));
    await expect(changes.save({ agentId: 'agent-1', current: 'sonnet', next: 'opus', request: lost, onRevert, revertsOn: (error) => !(error instanceof TypeError) })).rejects.toThrow('Load failed');

    expect(onRevert).not.toHaveBeenCalled();
  });
});
