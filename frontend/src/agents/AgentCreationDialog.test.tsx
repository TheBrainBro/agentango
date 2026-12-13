import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { AgentCreationDialog } from './AgentCreationDialog';
import { emptyAgentDraft } from './creation';

it('offers to add the folder that a project does not have', () => {
  const onAddFolder = vi.fn();
  render(
    <AgentCreationDialog
      draft={{ ...emptyAgentDraft, project: 'Shop' }}
      projects={[{ name: 'Shop', repositories: [] }]}
      creationMode="toolbar"
      providers={[]}
      onChange={vi.fn()}
      onCancel={vi.fn()}
      onCreate={vi.fn()}
      onAddFolder={onAddFolder}
    />,
  );
  expect(screen.getByRole('alert')).toHaveTextContent('This project has no folder');
  fireEvent.click(screen.getByRole('button', { name: 'Add folder' }));
  expect(onAddFolder).toHaveBeenCalledOnce();
});
