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
        provider: 'Claude',
        project: '',
        repository: '',
        instruction: '\n',
      }),
    ).toEqual({
      name: 'Enter a descriptive agent name.',
      project: 'Choose or enter a project.',
      repository: 'Choose or enter a repository.',
      instruction: 'Enter an initial instruction.',
    });
  });

  it('keeps the context menu inside the viewport', () => {
    expect(clampContextMenuPosition(990, 790, 1000, 800)).toEqual({
      left: 780,
      top: 740,
    });
    expect(clampContextMenuPosition(-20, -10, 1000, 800)).toEqual({
      left: 12,
      top: 12,
    });
  });
});

