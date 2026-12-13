import { describe, expect, it, vi } from 'vitest';

import { ModelChanges } from './ModelChanges';

const saved = () => Promise.resolve();
const rejected = () => Promise.reject(new Error('Offline'));

function save(changes: ModelChanges, current: string, model: string, request: () => Promise<unknown>, onRevert: (model: string | undefined) => void) {
  return changes.save({ agentId: 'agent-1', current, model, request, onRevert });
}

describe('Model changes', () => {
  it('goes back to the saved model when two changes in a row fail', async () => {
    const onRevert = vi.fn();
    const changes = new ModelChanges();
    await Promise.allSettled([save(changes, 'sonnet', 'opus', rejected, onRevert), save(changes, 'opus', 'haiku', rejected, onRevert)]);

    expect(onRevert).toHaveBeenCalledExactlyOnceWith('sonnet');
  });

  it('keeps the last choice when an earlier change to the same model fails', async () => {
    const onRevert = vi.fn();
    const changes = new ModelChanges();
    await Promise.allSettled([
      save(changes, 'sonnet', 'opus', rejected, onRevert),
      save(changes, 'opus', 'sonnet', saved, onRevert),
      save(changes, 'sonnet', 'opus', saved, onRevert),
    ]);

    expect(onRevert).not.toHaveBeenCalled();
  });

  it('makes a message wait for the change, and fail with it', async () => {
    const changes = new ModelChanges();
    const change = save(changes, 'sonnet', 'opus', rejected, vi.fn());
    await expect(changes.settled('agent-1')).rejects.toThrow('Offline');
    await expect(change).rejects.toThrow('Offline');

    await expect(changes.settled('agent-1')).resolves.toBeUndefined();
  });
});
