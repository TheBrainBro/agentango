import { describe, expect, it, vi } from 'vitest';

import {
  clampContextMenuPosition,
  startFirstTask,
  validateAgentDraft,
} from './creation';

describe('agent creation', () => {
  it('requires every operational field', () => {
    expect(
      validateAgentDraft({
        name: ' ',
        provider: 'Claude Code',
        model: '',
        reasoningEffort: '',
        approvalMode: 'ask',
        ownWorktree: true,
        baseBranch: '',
        newConversationPerTask: false,
        project: '',
        repository: '',
        instruction: '\n',
        attachments: [],
      }),
    ).toEqual({
      name: 'Enter an agent name.',
      project: 'Choose a project.',
      repository: 'Choose a codebase.',
    });
  });

  describe('first task', () => {
    const image = new File(['png'], 'screen.png', { type: 'image/png' });

    it('starts with the text and the images', async () => {
      const start = vi.fn(async () => 'session-1');

      const started = await startFirstTask({ instruction: ' Fix it ', attachments: [image] }, start, vi.fn());

      expect(start).toHaveBeenCalledExactlyOnceWith({ instruction: 'Fix it', attachments: [image] });
      expect(started).toEqual({ session: 'session-1', message: { instruction: 'Fix it', attachments: [image] } });
    });

    it('starts with only images', async () => {
      const start = vi.fn(async () => 'session-1');

      await startFirstTask({ instruction: ' ', attachments: [image] }, start, vi.fn());

      expect(start).toHaveBeenCalledExactlyOnceWith({ instruction: '', attachments: [image] });
    });

    it('does not start without text or images', async () => {
      const start = vi.fn();

      expect(await startFirstTask({ instruction: ' ', attachments: [] }, start, vi.fn())).toBeNull();
      expect(start).not.toHaveBeenCalled();
    });

    it('gives back the text and the images when the session is rejected', async () => {
      const restore = vi.fn();
      const rejection = new Error('The images of a message can have up to 20 MB.');

      await expect(startFirstTask({ instruction: 'Look', attachments: [image] }, () => Promise.reject(rejection), restore)).rejects.toBe(rejection);

      expect(restore).toHaveBeenCalledExactlyOnceWith({ instruction: 'Look', attachments: [image] });
    });
  });

  it('keeps the context menu inside the viewport', () => {
    expect(clampContextMenuPosition(990, 790, 1000, 800, 3)).toEqual({
      left: 780,
      top: 671,
    });
    // With more items, it opens higher.
    expect(clampContextMenuPosition(990, 790, 1000, 800, 8).top).toBe(496);
    expect(clampContextMenuPosition(-20, -10, 1000, 800, 3)).toEqual({
      left: 12,
      top: 12,
    });
  });
});

