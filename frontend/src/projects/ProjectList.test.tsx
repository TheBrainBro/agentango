import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { ProjectActivity } from './activity';
import { ProjectList } from './ProjectList';

const projects = ['Alpha', 'Beta', 'Gamma'].map((name) => ({ id: name.toLowerCase(), name, slug: name.toLowerCase(), status: 'active' as const }));

function renderList(busy: string[] = [], activity: [string, ProjectActivity][] = []) {
  const handlers = { onSelect: vi.fn(), onCreate: vi.fn(), onEdit: vi.fn(), onKnowledge: vi.fn(), onDelete: vi.fn(), onReorder: vi.fn() };
  render(<ProjectList projects={projects} selected="beta" busyProjects={new Set(busy)} activity={new Map(activity)} {...handlers} />);
  return handlers;
}

const item = (name: string) => screen.getByRole('button', { name }).closest('li')!;

describe('project list', () => {
  it('changes the order by dragging', () => {
    const { onReorder } = renderList();
    const dataTransfer = { setData: vi.fn() };
    fireEvent.dragStart(item('Alpha'), { dataTransfer });
    fireEvent.dragOver(item('Gamma'), { dataTransfer });
    expect(item('Gamma')).toHaveClass('drops-after');
    fireEvent.drop(item('Gamma'), { dataTransfer });
    expect(onReorder).toHaveBeenCalledWith(['beta', 'gamma', 'alpha']);
  });

  it('forgets the place when the project is dragged out of the list', () => {
    renderList();
    const dataTransfer = { setData: vi.fn() };
    fireEvent.dragStart(item('Alpha'), { dataTransfer });
    fireEvent.dragOver(item('Gamma'), { dataTransfer });
    fireEvent.dragLeave(item('Gamma'), { dataTransfer, relatedTarget: document.body });
    expect(item('Gamma')).not.toHaveClass('drops-after');
  });

  it('ignores what is dragged from somewhere else', () => {
    const { onReorder } = renderList();
    fireEvent.drop(item('Gamma'), { dataTransfer: {} });
    expect(onReorder).not.toHaveBeenCalled();
  });

  it('changes the order with the keyboard, and says it', () => {
    const { onReorder } = renderList();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Beta' }), { key: 'ArrowUp', altKey: true });
    expect(onReorder).toHaveBeenCalledWith(['beta', 'alpha', 'gamma']);
    expect(screen.getByRole('status')).toHaveTextContent('Beta moved to position 1 of 3');

    onReorder.mockClear();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Alpha' }), { key: 'ArrowUp', altKey: true });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Beta' }), { key: 'ArrowUp' });
    expect(onReorder).not.toHaveBeenCalled();
  });

  it('shows which projects work and which ones need the user', () => {
    renderList([], [['alpha', { working: 2, blocked: 0 }], ['beta', { working: 1, blocked: 1 }]]);
    const alpha = screen.getByRole('button', { name: /^Alpha.*2 working$/ });
    expect(alpha).toHaveAttribute('title', 'Alpha: 2 working');
    expect(alpha.querySelector('.agent-state')).toHaveClass('tone-working');

    const beta = screen.getByRole('button', { name: /^Beta.*1 needs your attention, 1 working$/ });
    expect(beta.querySelector('.agent-state')).toHaveClass('tone-blocked');

    const gamma = screen.getByRole('button', { name: 'Gamma' });
    expect(gamma).toHaveAttribute('title', 'Gamma');
    expect(gamma.querySelector('.agent-state')).toBeNull();
  });

  it('opens the knowledge of a project from its menu', () => {
    const { onKnowledge } = renderList();
    fireEvent.click(screen.getByRole('button', { name: 'Actions of Alpha' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Knowledge' }));
    expect(onKnowledge).toHaveBeenCalledWith('alpha');
  });

  it('edits and deletes from the menu, but not while an agent works', () => {
    const { onEdit, onDelete } = renderList(['beta']);
    fireEvent.click(screen.getByRole('button', { name: 'Actions of Alpha' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
    expect(onEdit).toHaveBeenCalledWith('alpha');

    fireEvent.click(screen.getByRole('button', { name: 'Actions of Beta' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.pointerDown(document.body);
    fireEvent.click(screen.getByRole('button', { name: 'Actions of Gamma' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(onDelete).toHaveBeenCalledWith('gamma');
  });
});
