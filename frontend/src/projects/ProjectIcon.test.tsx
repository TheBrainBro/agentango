import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/client';
import type { ApiProject } from '../api/contracts';
import { buildProjectGroups } from '../canvas/layout';
import type { EnvironmentsApi } from '../environments/useEnvironmentEditor';
import type { MemoryApi } from '../memory/useMemoryEditor';
import type { AgentNode } from '../types/canvas';
import { ProjectEditDialog } from './ProjectDialog';
import { ProjectIcon } from './ProjectIcon';
import { ProjectList } from './ProjectList';
import type { ProjectIconApi } from './useProjectIconEditor';

const project = (iconUpdatedAt: string | null): ApiProject => ({ id: 'p', name: 'Shop', slug: 'shop', status: 'active', iconUpdatedAt });

function makeApi() {
  return {
    activeEnvironmentGraph: vi.fn().mockResolvedValue({ graph: null, protectedBranches: ['main'] }),
    environmentGraphSuggestions: vi.fn().mockResolvedValue([]),
    saveEnvironmentGraph: vi.fn(),
    environmentGraphYaml: vi.fn(),
    importEnvironmentGraph: vi.fn(),
    projectMemory: vi.fn().mockResolvedValue({ enabled: false, collectionId: null, collectionName: null, connected: false }),
    saveProjectMemory: vi.fn(),
    brainbroCollections: vi.fn(),
    uploadProjectIcon: vi.fn().mockResolvedValue(project('2026-12-17T10:00:00Z')),
    detectProjectIcon: vi.fn().mockRejectedValue(new ApiError('icon_not_found', 'No icon was found in the folder of this project.', 404)),
    removeProjectIcon: vi.fn().mockResolvedValue(project(null)),
  } satisfies EnvironmentsApi & MemoryApi & ProjectIconApi;
}

function renderDialog(api: ReturnType<typeof makeApi>, iconUpdatedAt: string | null, onIconChange = vi.fn()) {
  render(
    <ProjectEditDialog
      api={api}
      projectId="p"
      project={{ name: 'Shop', slug: 'shop', localPath: '/code/shop' }}
      iconUpdatedAt={iconUpdatedAt}
      onIconChange={onIconChange}
      existingProjects={[]}
      onSave={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  return onIconChange;
}

const iconImage = (container: ParentNode = document) => container.querySelector('img');

describe('project icon', () => {
  it('shows the icon, and what goes in its place when there is none or it fails', () => {
    const { rerender } = render(<ProjectIcon projectId="p" iconUpdatedAt={null} fallback="SH" />);
    expect(screen.getByText('SH')).toBeInTheDocument();

    rerender(<ProjectIcon projectId="p" iconUpdatedAt="2026-12-17T10:00:00Z" fallback="SH" />);
    expect(iconImage()).toHaveAttribute('src', '/api/v1/projects/p/icon/?v=2026-12-17T10%3A00%3A00Z');

    fireEvent.error(iconImage()!);
    expect(screen.getByText('SH')).toBeInTheDocument();
  });

  it('takes the place of the folder in the list of projects', () => {
    render(<ProjectList projects={[project('2026-12-17T10:00:00Z')]} selected="p" busyProjects={new Set()} activity={new Map()} onSelect={vi.fn()} onCreate={vi.fn()} onEdit={vi.fn()} onKnowledge={vi.fn()} onDelete={vi.fn()} onReorder={vi.fn()} />);
    expect(iconImage(screen.getByRole('button', { name: 'Shop' }))).toHaveClass('project-avatar');
  });

  it('goes to the area of its project on the canvas', () => {
    const agent = { id: 'a', type: 'agent', position: { x: 0, y: 0 }, data: { project: 'p', projectName: 'Shop', repository: 'shop' } } as unknown as AgentNode;
    const [group] = buildProjectGroups([agent], new Map([['p', '2026-12-17T10:00:00Z']]));
    expect(group.data.iconUpdatedAt).toBe('2026-12-17T10:00:00Z');
    expect(buildProjectGroups([agent])[0].data.iconUpdatedAt).toBeNull();
  });

  it('is uploaded and removed from the dialog, saved at once', async () => {
    const api = makeApi();
    const onIconChange = renderDialog(api, null);
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();

    const file = new File(['<svg/>'], 'icon.svg', { type: 'image/svg+xml' });
    fireEvent.change(screen.getByLabelText('Icon'), { target: { files: [file] } });
    await waitFor(() => expect(onIconChange).toHaveBeenCalledWith(project('2026-12-17T10:00:00Z')));
    expect(api.uploadProjectIcon).toHaveBeenCalledWith('p', file);
    expect(iconImage(screen.getByRole('dialog'))).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(onIconChange).toHaveBeenLastCalledWith(project(null)));
    expect(iconImage(screen.getByRole('dialog'))).not.toBeInTheDocument();
  });

  it('says when detecting again finds nothing, and keeps the current icon', async () => {
    const api = makeApi();
    const onIconChange = renderDialog(api, '2026-12-17T09:00:00Z');

    fireEvent.click(screen.getByRole('button', { name: 'Detect again' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('No icon was found');
    expect(onIconChange).not.toHaveBeenCalled();
    expect(iconImage(screen.getByRole('dialog'))).toHaveAttribute('src', expect.stringContaining('v=2026-12-17T09'));
  });
});
