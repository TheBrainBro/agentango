import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/client';
import type { BrainBroCollection, ProjectMemory } from '../api/contracts';
import type { EnvironmentsApi } from '../environments/useEnvironmentEditor';
import { ProjectEditDialog } from '../projects/ProjectDialog';
import type { ProjectIconApi } from '../projects/useProjectIconEditor';
import { collectionLabels } from './MemoryPanel';
import type { MemoryApi } from './useMemoryEditor';

const allOfIt: ProjectMemory = { enabled: true, collectionId: null, collectionName: null, connected: true };
const collections: BrainBroCollection[] = [
  { id: 'c-1', name: 'Projects', kind: 'area', parent: null },
  { id: 'c-2', name: 'Shop', kind: 'project', parent: 'c-1' },
];

function makeApi(memory: ProjectMemory) {
  return {
    activeEnvironmentGraph: vi.fn().mockResolvedValue({ graph: null, protectedBranches: [] }),
    environmentGraphSuggestions: vi.fn().mockResolvedValue([]),
    saveEnvironmentGraph: vi.fn(),
    environmentGraphYaml: vi.fn(),
    importEnvironmentGraph: vi.fn(),
    projectMemory: vi.fn().mockResolvedValue(memory),
    saveProjectMemory: vi.fn().mockImplementation(async (_id: string, input: { enabled: boolean; collectionId?: string; collectionName?: string }) => ({
      enabled: input.enabled, collectionId: input.collectionId ?? null, collectionName: input.collectionName ?? null, connected: true,
    })),
    brainbroCollections: vi.fn().mockResolvedValue(collections),
    uploadProjectIcon: vi.fn(),
    detectProjectIcon: vi.fn(),
    removeProjectIcon: vi.fn(),
  } satisfies EnvironmentsApi & MemoryApi & ProjectIconApi;
}

function renderDialog(api: EnvironmentsApi & MemoryApi & ProjectIconApi, onOpenSettings = vi.fn()) {
  const onSave = vi.fn().mockResolvedValue(undefined);
  render(<ProjectEditDialog api={api} projectId="p" project={{ name: 'Shop', slug: 'shop', localPath: '/code/shop' }} existingProjects={[]} onSave={onSave} onCancel={vi.fn()} onOpenSettings={onOpenSettings} />);
  return onSave;
}

const openMemory = () => fireEvent.click(screen.getByRole('tab', { name: /Memory/ }));
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

describe('memory of a project', () => {
  it('uses all of BrainBro until the project chooses a collection, saved before the project', async () => {
    const api = makeApi(allOfIt);
    const order: string[] = [];
    const saveMemory = api.saveProjectMemory.getMockImplementation()!;
    api.saveProjectMemory.mockImplementation(async (...args) => { order.push('memory'); return saveMemory(...args); });
    const onSave = renderDialog(api);
    onSave.mockImplementation(async () => { order.push('project'); });

    openMemory();
    const select = await screen.findByLabelText('Memory');
    expect(select).toHaveValue('all');
    await screen.findByRole('option', { name: 'Projects / Shop' });
    fireEvent.change(select, { target: { value: 'c-2' } });
    expect(screen.getByRole('tab', { name: /Memory/ })).toHaveTextContent('Memory •');
    save();

    await waitFor(() => expect(order).toEqual(['memory', 'project']));
    expect(api.saveProjectMemory).toHaveBeenCalledWith('p', { enabled: true, collectionId: 'c-2', collectionName: 'Shop' });
  });

  it('turns it off for the project', async () => {
    const api = makeApi(allOfIt);
    renderDialog(api);

    openMemory();
    fireEvent.change(await screen.findByLabelText('Memory'), { target: { value: 'off' } });
    save();

    await waitFor(() => expect(api.saveProjectMemory).toHaveBeenCalledWith('p', { enabled: false }));
  });

  it('saves nothing when nothing changed', async () => {
    const api = makeApi(allOfIt);
    const onSave = renderDialog(api);

    openMemory();
    await screen.findByLabelText('Memory');
    save();

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(api.saveProjectMemory).not.toHaveBeenCalled();
  });

  it('keeps showing a chosen collection that BrainBro no longer lists', async () => {
    renderDialog(makeApi({ ...allOfIt, collectionId: 'gone', collectionName: 'Old' }));

    openMemory();

    expect(await screen.findByRole('option', { name: 'Old (not found)' })).toBeInTheDocument();
    expect(screen.getByLabelText('Memory')).toHaveValue('gone');
  });

  it('says why the collections could not be loaded', async () => {
    const api = makeApi(allOfIt);
    api.brainbroCollections.mockRejectedValue(new ApiError('brainbro_unavailable', 'Could not reach BrainBro at brain.example.', 502));
    renderDialog(api);

    openMemory();

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach BrainBro');
    expect(screen.getByLabelText('Memory')).toHaveValue('all');
  });

  it('sends the user to Settings when BrainBro is not connected', async () => {
    const api = makeApi({ ...allOfIt, connected: false });
    const onOpenSettings = vi.fn();
    renderDialog(api, onOpenSettings);

    openMemory();
    fireEvent.click(await screen.findByRole('button', { name: 'Open Settings' }));

    expect(onOpenSettings).toHaveBeenCalled();
    expect(api.brainbroCollections).not.toHaveBeenCalled();
  });

  it('names each collection with the ones it is in', () => {
    const loop: BrainBroCollection[] = [{ id: 'a', name: 'A', kind: 'area', parent: 'b' }, { id: 'b', name: 'B', kind: 'area', parent: 'a' }];

    expect(collectionLabels(collections).get('c-2')).toBe('Projects / Shop');
    expect(collectionLabels(loop).get('a')).toBe('B / A');
  });
});
