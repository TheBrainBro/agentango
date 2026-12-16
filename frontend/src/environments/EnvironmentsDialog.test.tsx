import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/client';
import type { ActiveEnvironmentGraph, EnvironmentGraphSuggestion } from '../api/contracts';
import { EnvironmentsDialog, type EnvironmentsApi } from './EnvironmentsDialog';

const developMain: EnvironmentGraphSuggestion = {
  id: 'develop-main', source: 'template', label: 'Develop and main', description: 'Work merges to develop.', problem: null,
  graph: {
    name: 'Delivery',
    environments: [{ key: 'develop', name: 'Develop', branch: 'develop' }, { key: 'production', name: 'Production', branch: 'main' }],
    transitions: [{ from: 'develop', to: 'production', requiresApproval: true }],
  },
};
const brokenFile: EnvironmentGraphSuggestion = { id: 'repository-1', source: 'repository', label: '.agentango/environments.yml of shop', description: '', graph: null, problem: 'The YAML is not valid near line 2.' };

function makeApi(active: ActiveEnvironmentGraph = { graph: null, protectedBranches: ['main', 'master'] }) {
  return {
    activeEnvironmentGraph: vi.fn().mockResolvedValue(active),
    environmentGraphSuggestions: vi.fn().mockResolvedValue([developMain, brokenFile]),
    saveEnvironmentGraph: vi.fn().mockResolvedValue(active),
    environmentGraphYaml: vi.fn().mockResolvedValue('version: 1\n'),
    importEnvironmentGraph: vi.fn(),
  } satisfies EnvironmentsApi;
}

afterEach(() => vi.unstubAllGlobals());

describe('environments dialog', () => {
  it('starts from a template and saves it', async () => {
    const api = makeApi();
    const onClose = vi.fn();
    render(<EnvironmentsDialog api={api} projectId="p" projectName="Shop" onClose={onClose} />);

    fireEvent.click(await screen.findByRole('button', { name: /Develop and main/ }));
    expect(screen.getByLabelText('Branch of environment 2')).toHaveValue('main');
    // Promotions to main always need approval.
    expect(screen.getByRole('checkbox', { name: 'Needs approval' })).toBeDisabled();
    expect(screen.getByRole('list', { name: 'Flow' })).toHaveTextContent('Develop develop');

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.saveEnvironmentGraph).toHaveBeenCalledWith('p', developMain.graph);
  });

  it('shows why a file of the codebase cannot be used', async () => {
    render(<EnvironmentsDialog api={makeApi()} projectId="p" projectName="Shop" onClose={vi.fn()} />);
    expect(await screen.findByRole('button', { name: /environments.yml of shop/ })).toBeDisabled();
    expect(screen.getByText('The YAML is not valid near line 2.')).toBeInTheDocument();
  });

  it('keeps the edits when the backend rejects them', async () => {
    const api = makeApi();
    api.saveEnvironmentGraph.mockRejectedValue(new ApiError('validation_error', 'Staging: Enter its branch.', 422));
    const onClose = vi.fn();
    render(<EnvironmentsDialog api={api} projectId="p" projectName="Shop" onClose={onClose} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Add environment' }));
    fireEvent.change(screen.getByLabelText('Name of environment 1'), { target: { value: 'Staging' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Staging: Enter its branch.');
    expect(screen.getByLabelText('Name of environment 1')).toHaveValue('Staging');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('imports YAML into the editor without saving, and copies the saved one', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const api = makeApi({
      graph: { id: 'g', name: 'Delivery', version: 3, isActive: true, environments: [{ id: 'a', key: 'production', name: 'Production', branch: 'main', position: 0, metadata: {} }], transitions: [] },
      protectedBranches: ['main'],
    });
    api.importEnvironmentGraph.mockResolvedValue(developMain.graph);
    render(<EnvironmentsDialog api={api} projectId="p" projectName="Shop" onClose={vi.fn()} />);

    expect(await screen.findByText('Version 3. Saving creates version 4.')).toBeInTheDocument();
    expect(screen.getByText(/trunk-based/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Copy saved YAML' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('version: 1\n'));

    fireEvent.click(screen.getByRole('button', { name: 'Import YAML' }));
    fireEvent.change(screen.getByLabelText('YAML to import'), { target: { value: 'environments: []' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read YAML' }));

    expect(await screen.findByLabelText('Branch of environment 2')).toHaveValue('main');
    expect(api.importEnvironmentGraph).toHaveBeenCalledWith('p', 'environments: []');
    expect(api.saveEnvironmentGraph).not.toHaveBeenCalled();
  });
});
