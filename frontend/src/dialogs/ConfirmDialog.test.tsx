import { fireEvent, render, screen } from '@testing-library/react';
import { FolderPlus } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from './ConfirmDialog';

const sources = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}'], { query: '?raw', import: 'default', eager: true });

function renderDialog(props: Partial<Parameters<typeof ConfirmDialog>[0]> = {}) {
  const onCancel = vi.fn();
  const onConfirm = vi.fn();
  render(<ConfirmDialog title="Create the folder of Dev again?" confirmLabel="Create folder" busyLabel="Creating…" icon={FolderPlus} tone="primary" onCancel={onCancel} onConfirm={onConfirm} {...props} />);
  return { onCancel, onConfirm };
}

describe('asking before an action', () => {
  it('confirms or cancels inside the app', () => {
    const { onCancel, onConfirm } = renderDialog();
    expect(screen.getByRole('dialog', { name: 'Create the folder of Dev again?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Create folder' }));
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it('cannot be confirmed twice while it works, and shows why it failed', () => {
    const { onConfirm } = renderDialog({ busy: true, error: 'The folder could not be created again.' });
    const button = screen.getByRole('button', { name: 'Creating…' });
    expect(button).toBeDisabled();
    fireEvent.submit(button.closest('form')!);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('The folder could not be created again.');
  });

  it('is used instead of the dialogs of the browser, which the desktop app never shows', () => {
    const native = Object.entries(sources).filter(([, source]) => /window\.(confirm|alert|prompt)\(/.test(source as string));
    expect(native.map(([path]) => path)).toEqual([]);
  });
});
