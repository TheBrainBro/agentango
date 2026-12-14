import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { WorkingLimit } from './WorkingLimit';

const field = () => screen.getByRole('combobox', { name: /Agents working at once/ });

describe('limit of working agents', () => {
  it('shows the saved limit and changes it', async () => {
    const api = { settings: vi.fn(async () => ({ maxWorkingAgents: 5 })), changeSettings: vi.fn(async (settings: { maxWorkingAgents: number }) => settings) };
    render(<WorkingLimit api={api} />);
    expect(field()).toBeDisabled();
    await waitFor(() => expect(field()).toHaveValue('5'));
    fireEvent.change(field(), { target: { value: '8' } });
    await waitFor(() => expect(field()).toBeEnabled());
    expect(api.changeSettings).toHaveBeenCalledWith({ maxWorkingAgents: 8 });
    expect(field()).toHaveValue('8');
  });

  it('goes back to the previous limit when it cannot be saved', async () => {
    const api = { settings: vi.fn(async () => ({ maxWorkingAgents: 5 })), changeSettings: vi.fn(async () => { throw new Error('offline'); }) };
    render(<WorkingLimit api={api} />);
    await waitFor(() => expect(field()).toHaveValue('5'));
    fireEvent.change(field(), { target: { value: '8' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be saved');
    expect(field()).toHaveValue('5');
  });

  it('says when the limit cannot be loaded', async () => {
    render(<WorkingLimit api={{ settings: vi.fn(async () => { throw new Error('offline'); }), changeSettings: vi.fn() }} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
    expect(field()).toBeDisabled();
  });
});
