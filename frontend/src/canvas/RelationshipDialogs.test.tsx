import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { fixtureAgents, fixtureEdges } from '../test/fixtures';
import { emptyRelationshipDraft } from './relationship';
import { RelationshipDetails } from './RelationshipDetails';
import { RelationshipDialog } from './RelationshipDialog';

describe('relationship dialogs', () => {
  it('explains the chosen type with the names of the agents', () => {
    const onChange = vi.fn();
    const props = { source: fixtureAgents[0], target: fixtureAgents[1], error: null, onChange, onCancel: vi.fn(), onCreate: vi.fn() };
    const { rerender } = render(<RelationshipDialog {...props} draft={emptyRelationshipDraft} />);
    expect(screen.getByText(/agents do not receive it yet/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'Handoff' }));
    expect(onChange).toHaveBeenCalledWith({ ...emptyRelationshipDraft, kind: 'handoff' });
    rerender(<RelationshipDialog {...props} draft={{ ...emptyRelationshipDraft, kind: 'handoff' }} />);
    expect(screen.getByText('Campaign engineer finishes its part, and Independent reviewer continues from there.')).toBeInTheDocument();
  });

  it('keeps what was typed when Escape only cancels the composition of a character', () => {
    const onCancel = vi.fn();
    render(<RelationshipDialog source={fixtureAgents[0]} target={fixtureAgents[1]} draft={emptyRelationshipDraft} error={null} onChange={vi.fn()} onCancel={onCancel} onCreate={vi.fn()} />);
    fireEvent.keyDown(screen.getByLabelText('Summary'), { key: 'Escape', isComposing: true });
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByLabelText('Summary'), { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('deletes a relationship', () => {
    const onDelete = vi.fn();
    render(<RelationshipDetails edge={fixtureEdges[0]} agents={fixtureAgents} onDelete={onDelete} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete relationship' }));
    expect(onDelete).toHaveBeenCalledOnce();
  });
});
