import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';

import { Logo } from './Logo';

it('names the product once for a screen reader', () => {
  const { container } = render(<Logo />);
  expect(screen.getAllByRole('img')).toHaveLength(1);
  expect(screen.getByRole('img', { name: 'Agentango' })).toBeTruthy();
  expect(container.querySelectorAll('img')).toHaveLength(2);
});
