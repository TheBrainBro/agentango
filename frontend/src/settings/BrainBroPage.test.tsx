import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/client';
import type { BrainBroConnection } from '../api/contracts';
import { BrainBroPage } from './BrainBroPage';
import type { BrainBroApi } from './useBrainBroSettings';

const desktop = vi.hoisted(() => ({ inApp: vi.fn(() => false), openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock('../notifications/desktop', () => ({ inDesktopApp: desktop.inApp }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: desktop.openUrl }));

const disconnected: BrainBroConnection = { connected: false, url: '', auth: null, hasToken: false, signedOut: false, updatedAt: null };
const connected: BrainBroConnection = { connected: true, url: 'https://brain.example/api/mcp', auth: 'token', hasToken: true, signedOut: false, updatedAt: '2026-12-16T10:00:00Z' };
const signedIn: BrainBroConnection = { ...connected, auth: 'oauth', updatedAt: '2026-12-16T11:00:00Z' };
const AUTHORIZATION_URL = 'https://brain.example/oauth/authorize?client_id=client-1';

function makeApi(saved: BrainBroConnection) {
  return {
    brainbro: vi.fn().mockResolvedValue(saved),
    saveBrainbro: vi.fn().mockResolvedValue(connected),
    deleteBrainbro: vi.fn().mockResolvedValue({ revoked: false }),
    checkBrainbro: vi.fn().mockResolvedValue({ tools: ['capture', 'search_items'], readOnlyTools: ['search_items'] }),
    signInBrainbro: vi.fn().mockResolvedValue(AUTHORIZATION_URL),
  } satisfies BrainBroApi;
}

function fakeTab() {
  const tab = { opener: window as Window | null, location: { href: '' }, close: vi.fn() };
  const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
  return { tab, open };
}

afterEach(() => {
  desktop.inApp.mockReturnValue(false);
  desktop.openUrl.mockClear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('BrainBro in Settings', () => {
  it('connects by signing in with BrainBro, without a token', async () => {
    const api = makeApi(disconnected);
    const { tab, open } = fakeTab();
    render(<BrainBroPage api={api} />);

    fireEvent.change(await screen.findByLabelText('MCP address'), { target: { value: ' https://brain.example/api/mcp ' } });
    expect(screen.queryByLabelText('Personal token')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

    await waitFor(() => expect(tab.location.href).toBe(AUTHORIZATION_URL));
    expect(api.signInBrainbro).toHaveBeenCalledWith('https://brain.example/api/mcp');
    expect(open).toHaveBeenCalledWith('', '_blank');
    expect(tab.opener).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for BrainBro');

    // The user allows Agentango in BrainBro and comes back.
    api.brainbro.mockResolvedValue(signedIn);
    await waitFor(() => {
      act(() => { window.dispatchEvent(new Event('focus')); });
      expect(screen.getByText('Signed in. Your agents now use BrainBro as memory.')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Disconnect' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect again' })).toBeInTheDocument();
  });

  it('offers both ways side by side, also when a personal token is saved', async () => {
    const api = makeApi(connected);
    fakeTab();
    render(<BrainBroPage api={api} />);

    const token = await screen.findByRole('button', { name: 'Personal token' });
    const signIn = screen.getByRole('button', { name: 'Sign in' });
    expect(token).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(signIn);

    expect(signIn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByLabelText('Personal token')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(api.signInBrainbro).toHaveBeenCalledWith(connected.url));
  });

  it('signs in from the default browser in the desktop app, without leaving the app', async () => {
    desktop.inApp.mockReturnValue(true);
    const api = makeApi(disconnected);
    const open = vi.spyOn(window, 'open');
    const page = window.location.href;
    render(<BrainBroPage api={api} />);

    fireEvent.change(await screen.findByLabelText('MCP address'), { target: { value: 'https://brain.example/api/mcp' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

    await waitFor(() => expect(desktop.openUrl).toHaveBeenCalledWith(AUTHORIZATION_URL));
    expect(open).not.toHaveBeenCalled();
    expect(window.location.href).toBe(page);
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for BrainBro');
  });

  it('says why the sign-in could not start', async () => {
    const api = makeApi(disconnected);
    api.signInBrainbro.mockRejectedValue(new ApiError('brainbro_unavailable', 'This BrainBro does not offer sign-in for apps. Use a personal token.', 502));
    const { tab } = fakeTab();
    render(<BrainBroPage api={api} />);

    fireEvent.change(await screen.findByLabelText('MCP address'), { target: { value: 'https://brain.example/api/mcp' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('does not offer sign-in for apps');
    expect(tab.close).toHaveBeenCalled();
  });

  it('says when the sign-in expired or was disconnected in BrainBro', async () => {
    render(<BrainBroPage api={makeApi({ ...signedIn, signedOut: true })} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('The BrainBro sign-in expired or was disconnected in BrainBro.');
    expect(screen.getByRole('button', { name: 'Connect again' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Test connection' })).not.toBeInTheDocument();
  });

  it('tests a signed-in connection with what is saved', async () => {
    const api = makeApi(signedIn);
    render(<BrainBroPage api={api} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Test connection' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Connected. 2 tools');
    expect(api.checkBrainbro).toHaveBeenCalledWith({ url: signedIn.url });
  });

  it('reminds that BrainBro still lists Agentango after disconnecting', async () => {
    const api = makeApi(signedIn);
    render(<BrainBroPage api={api} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));

    expect(await screen.findByRole('status')).toHaveTextContent('disconnect it in BrainBro under Connected apps');
    expect(api.deleteBrainbro).toHaveBeenCalled();
  });

  it('says nothing more when BrainBro ended the sign-in too', async () => {
    const api = makeApi(signedIn);
    api.deleteBrainbro.mockResolvedValue({ revoked: true });
    render(<BrainBroPage api={api} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument());
    expect(api.deleteBrainbro).toHaveBeenCalled();
    expect(screen.queryByText(/Connected apps/)).not.toBeInTheDocument();
  });

  it('connects with a personal token instead', async () => {
    const api = makeApi(disconnected);
    render(<BrainBroPage api={api} />);

    fireEvent.change(await screen.findByLabelText('MCP address'), { target: { value: ' https://brain.example/api/mcp ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Personal token' }));
    fireEvent.change(screen.getByLabelText('Personal token'), { target: { value: 'brainbro_secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

    await waitFor(() => expect(api.saveBrainbro).toHaveBeenCalledWith({ url: 'https://brain.example/api/mcp', token: 'brainbro_secret' }));
    expect(await screen.findByRole('button', { name: 'Disconnect' })).toBeInTheDocument();
    expect(screen.getByLabelText('Personal token')).toHaveValue('');
  });

  it('keeps the saved token when only the address changes', async () => {
    const api = makeApi(connected);
    render(<BrainBroPage api={api} />);

    const url = await screen.findByLabelText('MCP address');
    expect(screen.getByLabelText('Personal token')).toHaveAttribute('placeholder', 'Saved. Enter a new one to replace it.');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(url, { target: { value: 'https://other.example/api/mcp' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(api.saveBrainbro).toHaveBeenCalledWith({ url: 'https://other.example/api/mcp' }));
  });

  it('says why the token could not be saved', async () => {
    const api = makeApi(disconnected);
    api.saveBrainbro.mockRejectedValue(new ApiError('validation_error', 'Use https, because the token travels with every request.', 422));
    render(<BrainBroPage api={api} />);

    fireEvent.change(await screen.findByLabelText('MCP address'), { target: { value: 'http://brain.example/api/mcp' } });
    fireEvent.click(screen.getByRole('button', { name: 'Personal token' }));
    fireEvent.change(screen.getByLabelText('Personal token'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Use https');
  });

  it('tests the token and says what BrainBro offers', async () => {
    const api = makeApi(connected);
    render(<BrainBroPage api={api} />);

    await screen.findByLabelText('MCP address');
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Connected. 2 tools, 1 of them only read and run without asking.');
    expect(api.checkBrainbro).toHaveBeenCalledWith({ url: connected.url });
  });

  it('says why the connection failed', async () => {
    const api = makeApi(connected);
    api.checkBrainbro.mockRejectedValue(new ApiError('brainbro_unavailable', 'BrainBro did not accept the token.', 502));
    render(<BrainBroPage api={api} />);

    await screen.findByLabelText('MCP address');
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('BrainBro did not accept the token.');
  });

  it('cannot test a personal token without one', async () => {
    render(<BrainBroPage api={makeApi(disconnected)} />);

    fireEvent.change(await screen.findByLabelText('MCP address'), { target: { value: 'https://brain.example/api/mcp' } });
    fireEvent.click(screen.getByRole('button', { name: 'Personal token' }));

    expect(screen.getByRole('button', { name: 'Test connection' })).toBeDisabled();
  });

  it('disconnects BrainBro', async () => {
    const api = makeApi(connected);
    render(<BrainBroPage api={api} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));

    await waitFor(() => expect(screen.getByLabelText('MCP address')).toHaveValue(''));
    expect(api.deleteBrainbro).toHaveBeenCalled();
  });
});
