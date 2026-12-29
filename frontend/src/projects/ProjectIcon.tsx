import { useState, type ReactNode } from 'react';

import { projectIconUrl } from '../api/client';

type ProjectIconProps = {
  projectId: string;
  iconUpdatedAt?: string | null;
  className?: string;
  /** What goes in its place when the project has no icon, or it cannot be loaded. */
  fallback: ReactNode;
};

/** The icon of a project, found in its folder or uploaded. It is decorative: the name is always next to it. */
export function ProjectIcon({ projectId, iconUpdatedAt, className, fallback }: ProjectIconProps) {
  const url = projectIconUrl(projectId, iconUpdatedAt);
  const [failed, setFailed] = useState<string | null>(null);
  if (!url || failed === url) return <>{fallback}</>;
  return <img className={className} src={url} alt="" draggable={false} onError={() => setFailed(url)} />;
}
