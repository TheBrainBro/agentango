import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/client';
import { askAgain, sendWasRefused, settle } from './sending';

describe('a message that could not be sent', () => {
  it('goes back to the composer when the backend refused it, or it was never requested', () => {
    expect(sendWasRefused(new ApiError('validation_error', 'This session cannot accept instructions.', 400), true)).toBe(true);
    expect(sendWasRefused(new Error('Preferences could not be saved'), false)).toBe(true);
  });

  it('stays when the connection failed, because the backend can have it', () => {
    expect(sendWasRefused(new TypeError('Load failed'), true)).toBe(false);
  });

  it('stays when the backend failed itself, because it can have saved it before', () => {
    expect(sendWasRefused(new ApiError('request_failed', 'Request failed with status 500.', 500), true)).toBe(false);
    expect(sendWasRefused(new ApiError('request_failed', 'Request failed with status 502.', 502), true)).toBe(false);
  });
});

describe('a change that the interface already shows', () => {
  const handlers = () => ({ done: vi.fn(), refused: vi.fn(), uncertain: vi.fn() });

  it('keeps it when the backend did it', async () => {
    const outcome = handlers();
    await settle(async () => 'saved', outcome);
    expect(outcome.done).toHaveBeenCalledWith('saved');
    expect(outcome.refused).not.toHaveBeenCalled();
    expect(outcome.uncertain).not.toHaveBeenCalled();
  });

  it('takes it back when the backend refused it', async () => {
    const outcome = handlers();
    const error = new ApiError('conflict', 'Stop this agent first.', 409);
    await settle(async () => { throw error; }, outcome);
    expect(outcome.refused).toHaveBeenCalledWith(error);
    expect(outcome.uncertain).not.toHaveBeenCalled();
  });

  it('does not take it back when the answer was lost, because the backend can have done it', async () => {
    const outcome = handlers();
    await settle(async () => { throw new TypeError('Load failed'); }, outcome);
    expect(outcome.uncertain).toHaveBeenCalledOnce();
    expect(outcome.refused).not.toHaveBeenCalled();
  });

  it('does not count a failure after the backend answered as a refusal', async () => {
    const outcome = { ...handlers(), done: vi.fn(() => { throw new Error('render'); }) };
    await expect(settle(async () => 'saved', outcome)).rejects.toThrow('render');
    expect(outcome.refused).not.toHaveBeenCalled();
  });
});

describe('asking the backend again after a lost answer', () => {
  const wait = vi.fn(async () => undefined);

  it('tries until the backend answers', async () => {
    const read = vi.fn().mockRejectedValueOnce(new TypeError('Load failed')).mockResolvedValueOnce('state');
    await expect(askAgain(read, { attempts: 3, wait })).resolves.toBe('state');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('gives up without a guess when the backend never answers', async () => {
    const read = vi.fn().mockRejectedValue(new TypeError('Load failed'));
    await expect(askAgain(read, { attempts: 3, wait })).resolves.toBeNull();
    expect(read).toHaveBeenCalledTimes(3);
  });
});
