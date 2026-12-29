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

describe('a preference change whose answer was lost, and one after it', () => {
  const lost = () => Promise.reject(new TypeError('Load failed'));
  const refused = () => Promise.reject(new Error('Refused'));
  const isRefusal = (error: unknown) => !(error instanceof TypeError);

  it('takes the next refusal back to what the backend really saved', async () => {
    const onRevert = vi.fn();
    const changes = new PreferenceChanges<string>();
    // The backend saved the first one, but its answer was lost.
    const readSaved = vi.fn(async () => 'opus');
    await Promise.allSettled([
      changes.save({ agentId: 'agent-1', current: 'sonnet', next: 'opus', request: lost, onRevert, revertsOn: isRefusal, readSaved }),
      changes.save({ agentId: 'agent-1', current: 'opus', next: 'haiku', request: refused, onRevert, revertsOn: isRefusal, readSaved }),
    ]);

    expect(onRevert).toHaveBeenCalledExactlyOnceWith('opus');
  });

  it('shows what the backend saved when it is the last change', async () => {
    const onRevert = vi.fn();
    const changes = new PreferenceChanges<string>();
    await changes.save({ agentId: 'agent-1', current: 'sonnet', next: 'opus', request: lost, onRevert, revertsOn: isRefusal, readSaved: async () => 'sonnet' }).catch(() => undefined);

    expect(onRevert).toHaveBeenCalledExactlyOnceWith('sonnet');
  });

  it('does not take a later refusal back while nobody knows what is saved', async () => {
    const onRevert = vi.fn();
    const changes = new PreferenceChanges<string>();
    const readSaved = vi.fn(async () => null);
    await Promise.allSettled([
      changes.save({ agentId: 'agent-1', current: 'sonnet', next: 'opus', request: lost, onRevert, revertsOn: isRefusal, readSaved }),
      changes.save({ agentId: 'agent-1', current: 'opus', next: 'haiku', request: refused, onRevert, revertsOn: isRefusal, readSaved }),
    ]);
    expect(onRevert).not.toHaveBeenCalled();

    // Also in a change that comes once the others ended, which a message does not wait for.
    await expect(changes.settled('agent-1')).resolves.toBeUndefined();
    await changes.save({ agentId: 'agent-1', current: 'haiku', next: 'sonnet', request: refused, onRevert, revertsOn: isRefusal, readSaved }).catch(() => undefined);
    expect(onRevert).not.toHaveBeenCalled();

    // Once the backend answers, it goes back to what it has.
    readSaved.mockResolvedValueOnce('opus' as never);
    await changes.save({ agentId: 'agent-1', current: 'sonnet', next: 'haiku', request: refused, onRevert, revertsOn: isRefusal, readSaved }).catch(() => undefined);
    expect(onRevert).toHaveBeenCalledExactlyOnceWith('opus');
  });

  it('shows nothing on a guess when the backend does not answer', async () => {
    const onRevert = vi.fn();
    const changes = new PreferenceChanges<string>();
    await changes.save({ agentId: 'agent-1', current: 'sonnet', next: 'opus', request: lost, onRevert, revertsOn: isRefusal, readSaved: async () => null }).catch(() => undefined);

    expect(onRevert).not.toHaveBeenCalled();
  });
});
