import { Handle, Position, useViewportStore, type NodeProps } from '@xyflow/react';
import { CircleAlert, GitBranch, Play, TimerReset } from 'lucide-react';

import type { AgentNode as AgentNodeType } from '../types/canvas';

const statusIcons = {
  Working: Play,
  Waiting: TimerReset,
  'Needs attention': CircleAlert,
  Idle: TimerReset,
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
  const taskReference = data.issue ? `Issue #${data.issue}` : 'Unassigned task';

  return (
    <article
      className={`canvas-agent provider-${data.provider.toLowerCase()} status-${data.status
        .toLowerCase()
        .replaceAll(' ', '-')} ${selected ? 'is-selected' : ''}`}
      data-zoom-level={level}
      aria-label={`${data.name}, ${data.provider}, ${data.status}, ${data.task}`}
    >
      <Handle type="target" position={Position.Left} aria-label="Incoming connection" />
      <div className="canvas-agent-far" aria-hidden="true">
        <span>{data.provider === 'Claude' ? 'CL' : data.provider === 'Codex' ? 'CX' : 'SM'}</span>
      </div>
      <div className="canvas-agent-content">
        <header>
          <span className="provider-mark" aria-hidden="true">
            {data.provider === 'Claude' ? 'CL' : data.provider === 'Codex' ? 'CX' : 'SM'}
          </span>
          <span className="agent-heading">
            <strong>{data.name}</strong>
            <small>{data.provider}</small>
          </span>
          <span className="agent-status" title={data.status}>
            <StatusIcon size={13} />
            {data.status}
          </span>
          <span className={`data-origin origin-${data.origin}`}>{data.origin === 'simulated' ? 'Simulated' : data.origin === 'live' ? 'Live' : 'Unavailable'}</span>
        </header>
        <div className="agent-task">
          <span>{data.task}</span>
          <small>{taskReference}</small>
        </div>
        <footer>
          <GitBranch size={13} />
          <span>{data.repository}</span>
        </footer>
      </div>
      <Handle type="source" position={Position.Right} aria-label="Outgoing connection" />
    </article>
  );
}

