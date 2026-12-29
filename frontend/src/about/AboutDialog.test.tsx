import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import packageJson from '../../package.json';
import { AboutDialog, DOCS_URL, SOURCE_URL } from './AboutDialog';

describe('about dialog', () => {
  it('shows the brand, the version and its links, and closes with Escape', () => {
    const onClose = vi.fn();
    render(<AboutDialog onClose={onClose} />);

    expect(screen.getByRole('dialog', { name: 'About Agentango' })).toBeInTheDocument();
    expect(screen.getByText('Make your agents dance.')).toBeInTheDocument();
    expect(screen.getByText(packageJson.version)).toBeInTheDocument();
    expect(screen.queryByText(window.location.host)).toBeNull();
    expect(screen.getByRole('link', { name: 'Docs' })).toHaveAttribute('href', DOCS_URL);
    expect(screen.getByRole('link', { name: 'Source code' })).toHaveAttribute('href', SOURCE_URL);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });
});
