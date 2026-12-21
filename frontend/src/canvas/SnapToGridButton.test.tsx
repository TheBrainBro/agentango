import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';

import { SnapToGridButton } from './SnapToGridButton';
import { useSnapToGrid } from './useSnapToGrid';

function Snap() {
  const [active, setActive] = useSnapToGrid();
  return <SnapToGridButton active={active} onChange={setActive} />;
}

const pressed = () => screen.getByRole('button', { name: 'Snap to grid' }).getAttribute('aria-pressed');

beforeEach(() => localStorage.clear());

it('is off at first, and the browser remembers it', () => {
  const { unmount } = render(<Snap />);
  expect(pressed()).toBe('false');
  fireEvent.click(screen.getByRole('button'));
  expect(pressed()).toBe('true');
  unmount();
  render(<Snap />);
  expect(pressed()).toBe('true');
});
