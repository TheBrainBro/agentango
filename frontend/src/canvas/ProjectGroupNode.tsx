import { useViewportStore, type NodeProps } from '@xyflow/react';
import type { CSSProperties } from 'react';
import type { ProjectGroupNode as ProjectGroupNodeType } from './layout';

export function projectInitials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
}

export function ProjectGroupNode({ data }: NodeProps<ProjectGroupNodeType>) {
  const zoom = useViewportStore((state) => state.transform[2]);
  const initials = projectInitials(data.project);
  const hue = Array.from(data.project).reduce((value, character) => value + character.charCodeAt(0), 0) % 360;

  return (
    <section
      className={`project-group ${data.attentionCount > 0 ? 'needs-attention' : ''}`}
      data-overview={zoom < 0.55 ? 'true' : 'false'}
      aria-label={data.attentionCount > 0 ? `${data.project}, needs attention` : data.project}
    >
      <header>
        <span className="project-icon" style={{ '--project-hue': hue } as CSSProperties}>{initials}</span>
        <span>
          <strong>{data.project}</strong>
          <small>Project</small>
        </span>
      </header>
    </section>
  );
}

