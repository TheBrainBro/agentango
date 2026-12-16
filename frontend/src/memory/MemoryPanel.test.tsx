import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/client';
import type { BrainBroConnection } from '../api/contracts';
import type { EnvironmentsApi } from '../environments/useEnvironmentEditor';
import { ProjectEditDialog } from '../projects/ProjectDialog';
import type { MemoryApi } from './useMemoryEditor';

const disconnected: BrainBroConnection = { connected: false, url: '', hasToken: false, updatedAt: null };
const connected: BrainBroConnection = { connected: true, url: 'https://brain.example/api/mcp', hasToken: true, updatedAt: '2026-12-16T10:00:00Z' };

function makeApi(saved: BrainBroConnection) {
  return {
    activeEnvironmentGraph: vi.fn().mockResolvedValue({ graph: null, protectedBranches: [] }),
    environmentGraphSuggestions: vi.fn().mockResolvedValue([]),
    saveEnvironmentGraph: vi.fn(),
    environmentGraphYaml: vi.fn(),
    importEnvironmentGraph: vi.fn(),
    brainbro: vi.fn().mockResolvedValue(saved),
    saveBrainbro: vi.fn().mockResolvedValue(connected),
    deleteBrainbro: vi.fn().mockResolvedValue(undefined),
    checkBrainbro: vi.fn().mockResolvedValue({ tools: ['capture', 'search_items'], readOnlyTools: ['search_items'] }),
  } satisfies EnvironmentsApi & MemoryApi;
}

function renderDialog(api: EnvironmentsApi & MemoryApi) {
  const onSave = vi.fn().mockResolvedValue(undefined);
  render(<ProjectEditDialog api={api} projectId="p" project={{ name: 'Shop', slug: 'shop', localPath: '/code/shop' }} existingProjects={[]} onSave={onSave} onCancel={vi.fn()} />);
  return onSave;
}

const openMemory = async () => {
  fireEvent.click(screen.getByRole('tab', { name: /Memory/ }));
  return screen.findByLabelText('MCP address');
};
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

describe('memory of a project', () => {
  it('connects BrainBro before the project is saved', async () => {
    const api = makeApi(disconnected);
    const order: string[] = [];
    api.saveBrainbro.mockImplementation(async () => { order.push('memory'); return connected; });
    const onSave = renderDialog(api);
    onSave.mockImplementation(async () => { order.push('project'); });

    fireEvent.change(await openMemory(), { target: { value: ' https://brain.example/api/mcp ' } });
    fireEvent.change(screen.getByLabelText('Personal token'), { target: { value: 'brainbro_secret' } });
    expect(screen.getByRole('tab', { name: /Memory/ })).toHaveTextContent('Memory •');
    save();

    await waitFor(() => expect(order).toEqual(['memory', 'project']));
    expect(api.saveBrainbro).toHaveBeenCalledWith('p', { url: 'https://brain.example/api/mcp', token: 'brainbro_secret' });
  });

  it('keeps the saved token when only the address changes', async () => {
    const api = makeApi(connected);
    renderDialog(api);

    const url = await openMemory();
    expect(url).toHaveValue(connected.url);
    expect(screen.getByLabelText('Personal token')).toHaveValue('');
    expect(screen.getByLabelText('Personal token')).toHaveAttribute('placeholder', 'Saved. Enter a new one to replace it.');
    fireEvent.change(url, { target: { value: 'https://other.example/api/mcp' } });
    save();

    await waitFor(() => expect(api.saveBrainbro).toHaveBeenCalledWith('p', { url: 'https://other.example/api/mcp' }));
  });

  it('saves nothing when nothing changed', async () => {
    const api = makeApi(connected);
    const onSave = renderDialog(api);

    await openMemory();
    save();

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(api.saveBrainbro).not.toHaveBeenCalled();
  });

  it('stays on the tab with the reason when BrainBro cannot be saved', async () => {
    const api = makeApi(disconnected);
    api.saveBrainbro.mockRejectedValue(new ApiError('validation_error', 'Use https, because the token travels with every request.', 422));
    const onSave = renderDialog(api);

    fireEvent.change(await openMemory(), { target: { value: 'http://brain.example/api/mcp' } });
    save();

    expect(await screen.findByRole('alert')).toHaveTextContent('Use https');
    expect(screen.getByRole('tab', { name: /Memory/ })).toHaveAttribute('aria-selected', 'true');
    expect(onSave).not.toHaveBeenCalled();
  });

  it('tests the connection and says what BrainBro offers', async () => {
    const api = makeApi(connected);
    renderDialog(api);

    await openMemory();
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Connected. 2 tools, 1 of them only read and run without asking.');
    expect(api.checkBrainbro).toHaveBeenCalledWith('p', { url: connected.url });
  });

  it('says why the connection failed', async () => {
    const api = makeApi(connected);
    api.checkBrainbro.mockRejectedValue(new ApiError('brainbro_unavailable', 'BrainBro did not accept the token.', 502));
    renderDialog(api);

    await openMemory();
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('BrainBro did not accept the token.');
  });

  it('cannot test without a token', async () => {
    renderDialog(makeApi(disconnected));

    fireEvent.change(await openMemory(), { target: { value: 'https://brain.example/api/mcp' } });

    expect(screen.getByRole('button', { name: 'Test connection' })).toBeDisabled();
  });

  it('disconnects BrainBro', async () => {
    const api = makeApi(connected);
    renderDialog(api);

    await openMemory();
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));

    await waitFor(() => expect(screen.getByLabelText('MCP address')).toHaveValue(''));
    expect(api.deleteBrainbro).toHaveBeenCalledWith('p');
    expect(screen.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument();
  });
});
