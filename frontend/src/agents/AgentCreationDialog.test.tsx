import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { AgentCreationDialog } from './AgentCreationDialog';
import { emptyAgentDraft } from './creation';

it('says why a project without a codebase cannot have agents', () => {
  render(
    <AgentCreationDialog
      draft={{ ...emptyAgentDraft, project: 'Shop' }}
      projects={[{ name: 'Shop', repositories: [] }]}
      creationMode="toolbar"
      providers={[]}
      onChange={vi.fn()}
      onCancel={vi.fn()}
      onCreate={vi.fn()}
    />,
  );
  expect(screen.getByRole('alert')).toHaveTextContent('This project has no codebase');
});
