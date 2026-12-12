import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { fixtureAgents } from '../test/fixtures';
import { FocusView } from './FocusView';

describe('Focus view', () => {
  it('keeps agent details inline without duplicating the composer', () => {
    const agent = {
      ...fixtureAgents[3],
      data: { ...fixtureAgents[3].data, events: [] },
    };

    render(
      <FocusView
        agents={[agent]}
        agent={agent}
        highlightedActionId={null}
        session={{ activeTab: 'Activity', instructionDraft: '' }}
        onSelectAgent={vi.fn()}
        onCreateAgent={vi.fn()}
        onAction={vi.fn()}
        onInstruction={vi.fn()}
        onCancel={vi.fn()}
        onArchive={vi.fn()}
        onDelete={vi.fn()}
        onResolveApproval={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: /details/i })).not.toBeInTheDocument();
    expect(screen.getByText('No activity yet.')).toBeInTheDocument();
    expect(screen.getAllByText('What should this agent do next?')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /archive/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /delete/i })).toBeEnabled();
  });
});
