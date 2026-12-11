import { useViewportStore, type NodeProps } from '@xyflow/react';
import { FolderKanban, GitFork } from 'lucide-react';

import type { ProjectGroupNode as ProjectGroupNodeType } from './layout';

export function ProjectGroupNode({ data }: NodeProps<ProjectGroupNodeType>) {
  const zoom = useViewportStore((state) => state.transform[2]);
  const repositoryLabel =
    data.repositories.length === 1
      ? data.repositories[0]
      : `${data.repositories.length} repositories`;

  return (
    <section
      className="project-group"
      data-overview={zoom < 0.55 ? 'true' : 'false'}
      aria-label={`${data.project}, ${data.agentCount} agents, ${repositoryLabel}`}
    >
      <header>
        <span className="project-icon">
          <FolderKanban size={17} />
        </span>
        <span>
          <strong>{data.project}</strong>
          <small>
            <GitFork size={12} />
            {repositoryLabel}
          </small>
        </span>
        <span className="project-summary">
          {data.agentCount} {data.agentCount === 1 ? 'agent' : 'agents'}
          {data.attentionCount > 0 && (
            <em>{data.attentionCount} needs attention</em>
          )}
        </span>
      </header>
      <div className="repository-list" aria-label="Repositories">
        {data.repositories.map((repository) => (
          <span key={repository}>{repository}</span>
        ))}
      </div>
    </section>
  );
}

