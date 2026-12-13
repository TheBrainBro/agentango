import { Handle, Position, useViewportStore, type NodeProps } from '@xyflow/react';
import { CircleAlert, Pause, Play } from 'lucide-react';

import { currentTask, presentAgentState } from '../runtime/presentation';
import type { AgentNode as AgentNodeType } from '../types/canvas';

const statusIcons = {
  Working: Play,
  Blocked: CircleAlert,
  Idle: Pause,
};

function zoomLevel(zoom: number): 'far' | 'middle' | 'near' {
  if (zoom < 0.55) return 'far';
  if (zoom < 1.05) return 'middle';
  return 'near';
}

export function AgentNode({ data, selected }: NodeProps<AgentNodeType>) {
  const zoom = useViewportStore((state) => state.transform[2]);
  const StatusIcon = statusIcons[data.status];
  const level = zoomLevel(zoom);
  const initials = data.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();

  return (
    <article
      className={`canvas-agent provider-${data.provider.toLowerCase()} status-${data.status.toLowerCase()} ${data.status === 'Blocked' ? 'needs-attention' : ''} ${selected ? 'is-selected' : ''}`}
      data-zoom-level={level}
      aria-label={`${data.name}, ${data.status}, ${data.task}`}
    >
      <Handle type="target" position={Position.Left} aria-label="Incoming connection" />
      <div className="canvas-agent-far" aria-hidden="true">
        <span>{initials}</span>
      </div>
      <div className="canvas-agent-content">
        <header>
          <span className="provider-mark" aria-hidden="true">{initials}</span>
          <span className="agent-heading">
            <strong>{data.name}</strong>
            <small>{data.projectName ?? data.project}</small>
          </span>
          <span className="agent-status" title={presentAgentState(data).label}>
            <StatusIcon size={13} aria-hidden="true" />
            {data.status}
          </span>
        </header>
        <div className="agent-task">
          <span>{data.task}</span>
          <small>{currentTask(data) === null ? 'Ready for a new task' : 'Current task'}</small>
        </div>
      </div>
      <Handle type="source" position={Position.Right} aria-label="Outgoing connection" />
    </article>
  );
}

