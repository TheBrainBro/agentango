import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { fixtureAgents, fixtureEdges } from '../test/fixtures';
import { emptyRelationshipDraft } from './relationship';
import { RelationshipDetails } from './RelationshipDetails';
import { RelationshipDialog } from './RelationshipDialog';

describe('relationship dialogs', () => {
  it('explains the chosen type with the names of the agents', () => {
    const onChange = vi.fn();
    const props = { source: fixtureAgents[0], target: fixtureAgents[1], error: null, submitting: false, onChange, onCancel: vi.fn(), onCreate: vi.fn() };
    const { rerender } = render(<RelationshipDialog {...props} draft={emptyRelationshipDraft} />);
    expect(screen.getByText(/does not start any work/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'Handoff' }));
    expect(onChange).toHaveBeenCalledWith({ ...emptyRelationshipDraft, kind: 'handoff' });
    rerender(<RelationshipDialog {...props} draft={{ ...emptyRelationshipDraft, kind: 'handoff' }} />);
    expect(screen.getByText('Campaign engineer finishes its part, and Independent reviewer continues from there.')).toBeInTheDocument();
    expect(screen.getByText('Independent reviewer starts as soon as it is free.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();

    rerender(<RelationshipDialog {...props} draft={{ ...emptyRelationshipDraft, kind: 'dependency' }} />);
    expect(screen.getByText(/Only a drawing/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add to canvas' })).toBeInTheDocument();
  });

  it('does not send twice', () => {
    const onCreate = vi.fn();
    const props = { source: fixtureAgents[0], target: fixtureAgents[1], draft: { ...emptyRelationshipDraft, summary: 'Ready' }, error: null, onChange: vi.fn(), onCancel: vi.fn(), onCreate };
    const { container, rerender } = render(<RelationshipDialog {...props} submitting={false} />);
    fireEvent.submit(container.querySelector('form')!);
    rerender(<RelationshipDialog {...props} submitting />);
    fireEvent.submit(container.querySelector('form')!);
    expect(onCreate).toHaveBeenCalledOnce();
  });

  it('keeps what was typed when Escape only cancels the composition of a character', () => {
    const onCancel = vi.fn();
    render(<RelationshipDialog source={fixtureAgents[0]} target={fixtureAgents[1]} draft={emptyRelationshipDraft} error={null} submitting={false} onChange={vi.fn()} onCancel={onCancel} onCreate={vi.fn()} />);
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
