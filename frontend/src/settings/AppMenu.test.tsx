import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { AppMenu } from './AppMenu';

describe('app menu', () => {
  it('opens settings, the tour and about from one button', () => {
    const onSettings = vi.fn();
    const onTour = vi.fn();
    const onAbout = vi.fn();
    render(<AppMenu onSettings={onSettings} onTour={onTour} onAbout={onAbout} />);
    const button = screen.getByRole('button', { name: 'Settings and help' });

    fireEvent.click(button);
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Settings', 'Getting started', 'About']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Getting started' }));
    expect(onTour).toHaveBeenCalledOnce();

    fireEvent.click(button);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Settings' }));
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('menuitem', { name: 'About' }));
    expect(onSettings).toHaveBeenCalledOnce();
    expect(onAbout).toHaveBeenCalledOnce();
  });
});
