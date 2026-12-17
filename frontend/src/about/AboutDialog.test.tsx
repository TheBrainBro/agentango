import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import packageJson from '../../package.json';
import { AboutDialog } from './AboutDialog';

describe('about dialog', () => {
  it('shows the version and where the app runs, and closes with Escape', () => {
    const onClose = vi.fn();
    render(<AboutDialog onClose={onClose} />);

    expect(screen.getByRole('dialog', { name: 'About Agentango' })).toBeInTheDocument();
    expect(screen.getByText(packageJson.version)).toBeInTheDocument();
    expect(screen.getByText(window.location.host)).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });
});
