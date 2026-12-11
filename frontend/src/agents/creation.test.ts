import { describe, expect, it } from 'vitest';

import {
  clampContextMenuPosition,
  createAgentNode,
  validateAgentDraft,
  type AgentDraft,
} from './creation';

const validDraft: AgentDraft = {
  name: 'API reviewer',
  provider: 'Codex',
  project: 'Project Alpha',
  repository: 'campaign-service',
  instruction: 'Review the API contract.',
};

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

  it('builds a trimmed demo agent at the requested coordinates', () => {
    const agent = createAgentNode(
      { ...validDraft, name: '  API reviewer ', instruction: ' Review the API contract. ' },
      { x: 321, y: 654 },
      'agent-1',
    );

    expect(agent.position).toEqual({ x: 321, y: 654 });
    expect(agent.data).toMatchObject({
      name: 'API reviewer',
      project: 'Project Alpha',
      repository: 'campaign-service',
      definition: 'Review the API contract.',
      task: 'Review the API contract.',
      status: 'Idle',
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

