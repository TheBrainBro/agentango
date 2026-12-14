import { describe, expect, it } from 'vitest';

import {
  clampContextMenuPosition,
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
        project: '',
        repository: '',
        instruction: '\n',
      }),
    ).toEqual({
      name: 'Enter an agent name.',
      project: 'Choose a project.',
      repository: 'Choose a codebase.',
      instruction: 'Describe the first task.',
    });
  });

  it('keeps the context menu inside the viewport', () => {
    expect(clampContextMenuPosition(990, 790, 1000, 800)).toEqual({
      left: 780,
      top: 704,
    });
    expect(clampContextMenuPosition(-20, -10, 1000, 800)).toEqual({
      left: 12,
      top: 12,
    });
  });
});

