import { useState } from 'react';

import type { AgentangoApi } from '../api/client';
import type { ApiProject } from '../api/contracts';

export type ProjectIconApi = Pick<AgentangoApi, 'uploadProjectIcon' | 'detectProjectIcon' | 'removeProjectIcon'>;
export type ProjectIconEditor = ReturnType<typeof useProjectIconEditor>;

type IconAction = 'upload' | 'detect' | 'remove';

/** The icon of a project in its dialog. Each change is saved at once, apart from the rest of the project. */
export function useProjectIconEditor(api: ProjectIconApi, projectId: string, initial: string | null | undefined, onChange: (project: ApiProject) => void) {
  const [iconUpdatedAt, setIconUpdatedAt] = useState(initial ?? null);
  const [busy, setBusy] = useState<IconAction | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: IconAction, call: () => Promise<ApiProject>) => {
    setBusy(action);
    setError(null);
    try {
      const project = await call();
      setIconUpdatedAt(project.iconUpdatedAt ?? null);
      onChange(project);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The icon could not be changed.');
    } finally {
      setBusy(null);
    }
  };

  return {
    projectId,
    iconUpdatedAt,
    busy,
    error,
    upload: (file: File) => run('upload', () => api.uploadProjectIcon(projectId, file)),
    detect: () => run('detect', () => api.detectProjectIcon(projectId)),
    remove: () => run('remove', () => api.removeProjectIcon(projectId)),
  };
}
