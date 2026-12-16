import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/client';
import type { BrainBroConnection } from '../api/contracts';
import { BrainBroSection } from './BrainBroSection';
import type { BrainBroApi } from './useBrainBroSettings';

const disconnected: BrainBroConnection = { connected: false, url: '', hasToken: false, updatedAt: null };
const connected: BrainBroConnection = { connected: true, url: 'https://brain.example/api/mcp', hasToken: true, updatedAt: '2026-12-16T10:00:00Z' };

function makeApi(saved: BrainBroConnection) {
  return {
    brainbro: vi.fn().mockResolvedValue(saved),
    saveBrainbro: vi.fn().mockResolvedValue(connected),
    deleteBrainbro: vi.fn().mockResolvedValue(undefined),
    checkBrainbro: vi.fn().mockResolvedValue({ tools: ['capture', 'search_items'], readOnlyTools: ['search_items'] }),
  } satisfies BrainBroApi;
}

describe('BrainBro in Settings', () => {
  it('connects BrainBro once for every project', async () => {
    const api = makeApi(disconnected);
    render(<BrainBroSection api={api} />);

    fireEvent.change(await screen.findByLabelText('MCP address'), { target: { value: ' https://brain.example/api/mcp ' } });
    fireEvent.change(screen.getByLabelText('Personal token'), { target: { value: 'brainbro_secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

    await waitFor(() => expect(api.saveBrainbro).toHaveBeenCalledWith({ url: 'https://brain.example/api/mcp', token: 'brainbro_secret' }));
    expect(await screen.findByRole('button', { name: 'Disconnect' })).toBeInTheDocument();
    expect(screen.getByLabelText('Personal token')).toHaveValue('');
  });

  it('keeps the saved token when only the address changes', async () => {
    const api = makeApi(connected);
    render(<BrainBroSection api={api} />);

    const url = await screen.findByLabelText('MCP address');
    expect(screen.getByLabelText('Personal token')).toHaveAttribute('placeholder', 'Saved. Enter a new one to replace it.');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(url, { target: { value: 'https://other.example/api/mcp' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(api.saveBrainbro).toHaveBeenCalledWith({ url: 'https://other.example/api/mcp' }));
  });

  it('says why it could not be saved', async () => {
    const api = makeApi(disconnected);
    api.saveBrainbro.mockRejectedValue(new ApiError('validation_error', 'Use https, because the token travels with every request.', 422));
    render(<BrainBroSection api={api} />);

    fireEvent.change(await screen.findByLabelText('MCP address'), { target: { value: 'http://brain.example/api/mcp' } });
    fireEvent.change(screen.getByLabelText('Personal token'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Use https');
  });

  it('tests the connection and says what BrainBro offers', async () => {
    const api = makeApi(connected);
    render(<BrainBroSection api={api} />);

    await screen.findByLabelText('MCP address');
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Connected. 2 tools, 1 of them only read and run without asking.');
    expect(api.checkBrainbro).toHaveBeenCalledWith({ url: connected.url });
  });

  it('says why the connection failed', async () => {
    const api = makeApi(connected);
    api.checkBrainbro.mockRejectedValue(new ApiError('brainbro_unavailable', 'BrainBro did not accept the token.', 502));
    render(<BrainBroSection api={api} />);

    await screen.findByLabelText('MCP address');
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('BrainBro did not accept the token.');
  });

  it('cannot test without a token', async () => {
    render(<BrainBroSection api={makeApi(disconnected)} />);

    fireEvent.change(await screen.findByLabelText('MCP address'), { target: { value: 'https://brain.example/api/mcp' } });

    expect(screen.getByRole('button', { name: 'Test connection' })).toBeDisabled();
  });

  it('disconnects BrainBro', async () => {
    const api = makeApi(connected);
    render(<BrainBroSection api={api} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));

    await waitFor(() => expect(screen.getByLabelText('MCP address')).toHaveValue(''));
    expect(api.deleteBrainbro).toHaveBeenCalled();
  });
});
