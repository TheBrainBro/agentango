import { fireEvent, render, screen } from '@testing-library/react';
import { Bot } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';

import { MenuButton } from './Menu';

function renderMenu(disabledReason?: string) {
  const onFirst = vi.fn();
  const onSecond = vi.fn();
  render(
    <MenuButton label="Create" items={[{ label: 'New agent', icon: Bot, onSelect: onFirst }, { label: 'New project', icon: Bot, onSelect: onSecond, disabledReason }]}>
      New
    </MenuButton>,
  );
  const button = screen.getByRole('button', { name: 'New' });
  fireEvent.click(button);
  return { button, onFirst, onSecond };
}

describe('menu button', () => {
  it('moves with the arrow keys and runs the chosen item', () => {
    const { button, onFirst, onSecond } = renderMenu();
    const [first, second] = screen.getAllByRole('menuitem');
    expect(first).toHaveFocus();

    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(second).toHaveFocus();
    fireEvent.keyDown(second, { key: 'ArrowDown' });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first, { key: 'End' });
    fireEvent.click(second);

    expect(onSecond).toHaveBeenCalledOnce();
    expect(onFirst).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it('closes with Escape without closing what is around it', () => {
    const { button } = renderMenu();
    const onEscape = vi.fn();
    window.addEventListener('keydown', onEscape);
    fireEvent.keyDown(screen.getAllByRole('menuitem')[0], { key: 'Escape' });
    window.removeEventListener('keydown', onEscape);

    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
    expect(onEscape).not.toHaveBeenCalled();
  });

  it('closes with a press outside', () => {
    renderMenu();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('does not run an item that cannot be used, and says why', () => {
    const { onSecond } = renderMenu('Stop the agent first');
    const item = screen.getByRole('menuitem', { name: 'New project' });
    fireEvent.click(item);
    expect(item).toHaveAttribute('title', 'Stop the agent first');
    expect(onSecond).not.toHaveBeenCalled();
  });
});
