import { describe, expect, it } from 'vitest';

import { ApiError } from '../api/client';
import { sendWasRefused } from './sending';

describe('a message that could not be sent', () => {
  it('goes back to the composer when the backend refused it, or it was never requested', () => {
    expect(sendWasRefused(new ApiError('validation_error', 'This session cannot accept instructions.', 400), true)).toBe(true);
    expect(sendWasRefused(new Error('Preferences could not be saved'), false)).toBe(true);
  });

  it('stays when the connection failed, because the backend can have it', () => {
    expect(sendWasRefused(new TypeError('Load failed'), true)).toBe(false);
  });
});
