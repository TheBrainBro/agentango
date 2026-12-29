import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/client';
import type { ActiveEnvironmentGraph, EnvironmentGraphDraft, EnvironmentGraphSuggestion } from '../api/contracts';
import { ProjectEditDialog } from '../projects/ProjectDialog';
import type { ProjectIconApi } from '../projects/useProjectIconEditor';
import type { MemoryApi } from '../memory/useMemoryEditor';
import type { EnvironmentsApi } from './useEnvironmentEditor';

const developMain: EnvironmentGraphDraft = {
  name: 'Delivery',
  environments: [{ key: 'develop', name: 'Develop', branch: 'develop' }, { key: 'production', name: 'Production', branch: 'main' }],
  transitions: [{ from: 'develop', to: 'production', requiresApproval: true }],
};
const template: EnvironmentGraphSuggestion = { id: 'develop-main', source: 'template', label: 'Develop and main', description: 'Work merges to develop.', problem: null, graph: developMain };
const staged: EnvironmentGraphDraft = {
  name: 'Delivery',
  environments: [...developMain.environments.slice(0, 1), { key: 'staging', name: 'Staging', branch: 'staging' }, developMain.environments[1]],
  transitions: [{ from: 'develop', to: 'staging', requiresApproval: true }, { from: 'staging', to: 'production', requiresApproval: true }],
};
const fileOf = (graph: EnvironmentGraphDraft | null, extra: Partial<EnvironmentGraphSuggestion> = {}): EnvironmentGraphSuggestion => ({
  id: 'repository-1', source: 'repository', label: 'Environments file', description: '.agentango/environments.yml in shop', problem: null, graph, ...extra,
});
const savedDevelopMain: ActiveEnvironmentGraph = {
  graph: {
    id: 'g', name: 'Delivery', version: 3, isActive: true,
    environments: [
      { id: 'a', key: 'develop', name: 'Develop', branch: 'develop', position: 0, metadata: {} },
      { id: 'b', key: 'production', name: 'Production', branch: 'main', position: 1, metadata: {} },
    ],
    transitions: [{ id: 't', sourceId: 'a', targetId: 'b', name: 'Develop to Production', requiresApproval: true }],
  },
  protectedBranches: ['main', 'master'],
};
const nothingSaved: ActiveEnvironmentGraph = { graph: null, protectedBranches: ['main', 'master'] };

function makeApi(active: ActiveEnvironmentGraph, suggestions: EnvironmentGraphSuggestion[]) {
  return {
    activeEnvironmentGraph: vi.fn().mockResolvedValue(active),
    environmentGraphSuggestions: vi.fn().mockResolvedValue(suggestions),
    saveEnvironmentGraph: vi.fn().mockResolvedValue(savedDevelopMain),
    environmentGraphYaml: vi.fn().mockResolvedValue('version: 1\n'),
    importEnvironmentGraph: vi.fn(),
    projectMemory: vi.fn().mockResolvedValue({ enabled: true, collectionId: null, collectionName: null, connected: false }),
    saveProjectMemory: vi.fn(),
    brainbroCollections: vi.fn(),
    uploadProjectIcon: vi.fn(),
    detectProjectIcon: vi.fn(),
    removeProjectIcon: vi.fn(),
  } satisfies EnvironmentsApi & MemoryApi & ProjectIconApi;
}

function renderDialog(api: EnvironmentsApi & MemoryApi & ProjectIconApi, localPath = '/code/shop') {
  const onSave = vi.fn().mockResolvedValue(undefined);
  render(
    <ProjectEditDialog api={api} projectId="p" project={{ name: 'Shop', slug: 'shop', localPath }} existingProjects={[]} onSave={onSave} onCancel={vi.fn()} />,
  );
  return onSave;
}

const openEnvironments = () => fireEvent.click(screen.getByRole('tab', { name: /Environments/ }));
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

afterEach(() => vi.unstubAllGlobals());

describe('environments of a project', () => {
  it('loads the file of the codebase when nothing is saved, and saves it before the project', async () => {
    const api = makeApi(nothingSaved, [template, fileOf(staged)]);
    const order: string[] = [];
    api.saveEnvironmentGraph.mockImplementation(async () => { order.push('environments'); return savedDevelopMain; });
    const onSave = renderDialog(api);
    onSave.mockImplementation(async () => { order.push('project'); });

    openEnvironments();
    expect(await screen.findByRole('status')).toHaveTextContent('Loaded from .agentango/environments.yml in shop. Save to use it.');
    expect(screen.getByLabelText('Branch of environment 2')).toHaveValue('staging');
    save();

    await waitFor(() => expect(order).toEqual(['environments', 'project']));
    expect(api.saveEnvironmentGraph).toHaveBeenCalledWith('p', staged);
  });

  it('does not save a file the user has not looked at', async () => {
    const api = makeApi(nothingSaved, [fileOf(staged)]);
    const onSave = renderDialog(api);
    await waitFor(() => expect(api.environmentGraphSuggestions).toHaveBeenCalled());

    fireEvent.change(screen.getByLabelText('Project name'), { target: { value: 'Shop 2' } });
    save();

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(api.saveEnvironmentGraph).not.toHaveBeenCalled();
  });

  it('says when the file differs from the saved version, and loads it when asked', async () => {
    const api = makeApi(savedDevelopMain, [template, fileOf(staged, { matchesSaved: false })]);
    renderDialog(api);
    openEnvironments();

    expect(await screen.findByText('Version 3')).toBeInTheDocument();
    expect(screen.getByText('Version 3')).toHaveAttribute('title', 'Saving a change creates version 4.');
    expect(screen.getByRole('status')).toHaveTextContent('.agentango/environments.yml in shop differs from the saved version.');
    expect(screen.getByLabelText('Branch of environment 2')).toHaveValue('main');
    fireEvent.click(screen.getByRole('button', { name: 'Load it' }));
    expect(screen.getByLabelText('Branch of environment 2')).toHaveValue('staging');
  });

  it('keeps the dialog and the edits when the environments are rejected', async () => {
    const api = makeApi(nothingSaved, [template]);
    api.saveEnvironmentGraph.mockRejectedValue(new ApiError('validation_error', 'Staging: Enter its branch.', 422));
    const onSave = renderDialog(api);
    openEnvironments();

    fireEvent.click(await screen.findByRole('button', { name: 'Add environment' }));
    fireEvent.change(screen.getByLabelText('Name of environment 1'), { target: { value: 'Staging' } });
    save();

    expect(await screen.findByRole('alert')).toHaveTextContent('Staging: Enter its branch.');
    expect(screen.getByLabelText('Name of environment 1')).toHaveValue('Staging');
    expect(onSave).not.toHaveBeenCalled();
  });

  it('explains the empty states, and links to the format of the file', async () => {
    renderDialog(makeApi(nothingSaved, [template]));
    openEnvironments();

    expect(await screen.findByText('No environments yet')).toBeInTheDocument();
    expect(screen.getByText(/Add environments first/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Full reference/ })).toHaveAttribute('href', expect.stringContaining('docs/environments.md'));

    fireEvent.click(screen.getByRole('button', { name: 'Add environment' }));
    fireEvent.change(screen.getByLabelText('Branch of environment 1'), { target: { value: 'trunk' } });
    expect(screen.getByText(/work merges straight to trunk/)).toBeInTheDocument();
  });

  it('starts from a template, with promotions to main always approved', async () => {
    renderDialog(makeApi(nothingSaved, [template]));
    openEnvironments();

    fireEvent.click(await screen.findByRole('button', { name: /Develop and main/ }));

    expect(screen.getByRole('checkbox', { name: 'Needs approval' })).toBeDisabled();
    expect(screen.getByRole('list', { name: 'Flow' })).toHaveTextContent(/Develop.*develop.*Production.*main/);
    // Once there are environments, the starting points are gone: removing them all brings them back.
    expect(screen.queryByRole('button', { name: /Develop and main/ })).not.toBeInTheDocument();
  });

  it('imports a YAML file without pasting it, and copies the saved one', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const api = makeApi(savedDevelopMain, [template]);
    api.importEnvironmentGraph.mockResolvedValue(staged);
    renderDialog(api);
    openEnvironments();

    fireEvent.click(await screen.findByRole('button', { name: 'Copy saved YAML' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('version: 1\n'));

    const file = new File(['environments: []'], 'environments.yml', { type: 'application/yaml' });
    // jsdom has no Blob.text, which every browser has.
    Object.defineProperty(file, 'text', { value: () => Promise.resolve('environments: []') });
    fireEvent.change(screen.getByLabelText('YAML file to import'), { target: { files: [file] } });

    await waitFor(() => expect(screen.getByLabelText('Branch of environment 2')).toHaveValue('staging'));
    expect(api.importEnvironmentGraph).toHaveBeenCalledWith('p', 'environments: []');
  });

  it('says where it looks for the file when the project has no folder', async () => {
    renderDialog(makeApi(nothingSaved, [template]), '');
    openEnvironments();
    expect(await screen.findByText(/Add the folder of the project/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Go to General' }));
    expect(screen.getByLabelText('Project location')).toHaveValue('');
  });
});
