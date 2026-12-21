import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { fixtureAgents, fixtureEdges, fixtureItem } from '../test/fixtures';
import type { Relationship } from '../types/coordination';
import { LastingRelationshipDetails } from './LastingRelationshipDetails';
import { emptyRelationshipDraft } from './relationship';
import { RelationshipDetails } from './RelationshipDetails';
import { RelationshipDialog } from './RelationshipDialog';

const once = { ...emptyRelationshipDraft, repeat: false };

describe('relationship dialogs', () => {
  it('explains the chosen type with the names of the agents', () => {
    const onChange = vi.fn();
    const props = { source: fixtureAgents[0], target: fixtureAgents[1], error: null, submitting: false, onChange, onCancel: vi.fn(), onCreate: vi.fn() };
    const { rerender } = render(<RelationshipDialog {...props} draft={once} />);
    expect(screen.getByText(/does not start any work/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'Handoff' }));
    expect(onChange).toHaveBeenCalledWith({ ...once, kind: 'handoff' });
    rerender(<RelationshipDialog {...props} draft={{ ...once, kind: 'handoff' }} />);
    expect(screen.getByText('Campaign engineer finishes its part, and Independent reviewer continues from there.')).toBeInTheDocument();
    expect(screen.getByText('Independent reviewer starts as soon as it is free, with the last turn of Campaign engineer.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();

    rerender(<RelationshipDialog {...props} draft={{ ...emptyRelationshipDraft, kind: 'dependency' }} />);
    expect(screen.getByText(/Only a drawing/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add to canvas' })).toBeInTheDocument();
  });

  it('lasts by default, and then asks what to do each time', () => {
    const onChange = vi.fn();
    const props = { source: fixtureAgents[0], target: fixtureAgents[1], error: null, submitting: false, onChange, onCancel: vi.fn(), onCreate: vi.fn() };
    const { rerender } = render(<RelationshipDialog {...props} draft={{ ...emptyRelationshipDraft, kind: 'review', summary: 'Check it' }} />);
    expect(screen.getByRole('radio', { name: 'Every time Campaign engineer finishes a turn' })).toBeChecked();
    expect(screen.getByLabelText('Instructions')).toBeInTheDocument();
    expect(screen.queryByLabelText('Artifact references')).not.toBeInTheDocument();
    expect(screen.getByText(/Each time Campaign engineer finishes a turn, Independent reviewer gets what it was asked and what it answered/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled();

    fireEvent.click(screen.getByRole('radio', { name: 'Only once, now' }));
    expect(onChange).toHaveBeenCalledWith({ ...emptyRelationshipDraft, kind: 'review', summary: 'Check it', repeat: false });
    rerender(<RelationshipDialog {...props} draft={{ ...once, kind: 'review', summary: 'Check it' }} />);
    expect(screen.getByLabelText('Artifact references')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  });

  it('pauses and deletes a relationship that lasts, and shows what it sent', () => {
    const relationship: Relationship = { id: 'relationship-1', projectId: 'Project Alpha', kind: 'review', sourceId: 'agent-campaign', targetId: 'agent-review', instructions: 'Check the result.', paused: false, createdAt: fixtureItem.createdAt };
    const agents = new Map([['agent-campaign', { name: 'Campaign engineer', busy: false }], ['agent-review', { name: 'Independent reviewer', busy: false }]]);
    const run = { ...fixtureItem, kind: 'review' as const, status: 'pending' as const, requestedBy: 'relationship' as const, relationshipId: relationship.id, senderRequest: 'Now answer 3', senderResponse: '1 + 1 = 3' };
    const onPause = vi.fn();
    const onDelete = vi.fn();
    const props = { runs: [run], agents, busy: false, onChange: vi.fn(), onPause, onDelete, onAction: vi.fn(), onClose: vi.fn() };
    const { rerender } = render(<LastingRelationshipDetails {...props} relationship={relationship} />);
    expect(screen.getByDisplayValue('Check the result.')).toBeInTheDocument();
    expect(screen.getByText(/Sent on its own/)).toBeInTheDocument();
    expect(screen.getByText('Now answer 3')).toBeInTheDocument();
    expect(screen.getByText('1 + 1 = 3')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(onPause).toHaveBeenCalledWith(true);
    rerender(<LastingRelationshipDetails {...props} relationship={{ ...relationship, paused: true }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(onPause).toHaveBeenLastCalledWith(false);
    fireEvent.click(screen.getByRole('button', { name: 'Delete relationship' }));
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it('offers a cycle for what gives work, with its limit', () => {
    const onChange = vi.fn();
    const draft = { ...emptyRelationshipDraft, kind: 'review' as const, summary: 'Check it' };
    const props = { source: fixtureAgents[0], target: fixtureAgents[1], error: null, submitting: false, onChange, onCancel: vi.fn(), onCreate: vi.fn() };
    const { rerender } = render(<RelationshipDialog {...props} draft={draft} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Until the work is right' }));
    expect(onChange).toHaveBeenLastCalledWith({ ...draft, maxRounds: 3 });

    rerender(<RelationshipDialog {...props} draft={{ ...draft, maxRounds: 3 }} />);
    expect(screen.getByText(/its changes go back to Campaign engineer/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Rounds at most'), { target: { value: '5' } });
    expect(onChange).toHaveBeenLastCalledWith({ ...draft, maxRounds: 5 });

    rerender(<RelationshipDialog {...props} draft={{ ...draft, kind: 'message', maxRounds: 3 }} />);
    expect(screen.queryByRole('radio', { name: 'Until the work is right' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Rounds at most')).not.toBeInTheDocument();
  });

  it('changes the rounds and the instructions of a cycle', () => {
    const relationship: Relationship = { id: 'relationship-1', projectId: 'Project Alpha', kind: 'review', sourceId: 'agent-campaign', targetId: 'agent-review', instructions: 'Check it.', maxRounds: 3, paused: false, createdAt: fixtureItem.createdAt };
    const onChange = vi.fn();
    render(<LastingRelationshipDetails relationship={relationship} runs={[]} agents={new Map()} busy={false} cycle={{ round: 3, maxRounds: 3, status: 'stopped' }} onChange={onChange} onPause={vi.fn()} onDelete={vi.fn()} onAction={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByText('Review · Round 3 of 3 · Stopped')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Rounds at most'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(onChange).toHaveBeenCalledWith({ instructions: 'Check it.', maxRounds: 5 });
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
    render(<RelationshipDialog source={fixtureAgents[0]} target={fixtureAgents[1]} draft={once} error={null} submitting={false} onChange={vi.fn()} onCancel={onCancel} onCreate={vi.fn()} />);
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
