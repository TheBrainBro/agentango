import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ProjectList } from './ProjectList';

const projects = ['Alpha', 'Beta', 'Gamma'].map((name) => ({ id: name.toLowerCase(), name, slug: name.toLowerCase(), status: 'active' as const }));

function renderList(busy: string[] = []) {
  const handlers = { onSelect: vi.fn(), onCreate: vi.fn(), onEdit: vi.fn(), onKnowledge: vi.fn(), onDelete: vi.fn(), onReorder: vi.fn() };
  render(<ProjectList projects={projects} selected="beta" busyProjects={new Set(busy)} {...handlers} />);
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
