import { Handle, Position, useConnection, useUpdateNodeInternals, useViewportStore, type NodeProps } from '@xyflow/react';
import { ArrowRight, CircleAlert, Hourglass, Pause, Play } from 'lucide-react';
import { useEffect } from 'react';

import { AgentFace } from '../agents/AgentFace';
import { ProviderLogo } from '../agents/ProviderLogo';
import { currentTask, presentActivity, presentAgentState } from '../runtime/presentation';
import type { AgentData, AgentNode as AgentNodeType } from '../types/canvas';

const statusIcons = {
  Working: Play,
  Blocked: CircleAlert,
  Idle: Pause,
};

function zoomLevel(zoom: number): 'far' | 'near' {
  return zoom < 0.55 ? 'far' : 'near';
}

export function AgentNode({ id, data, selected }: NodeProps<AgentNodeType>) {
  const level = useViewportStore((state) => zoomLevel(state.transform[2]));
  // Whether the connection that the user is dragging can end in this agent.
  const acceptsConnection = useConnection((connection) =>
    connection.inProgress && connection.fromNode.id !== id && (connection.fromNode.data as AgentData).project === data.project);
  const StatusIcon = statusIcons[data.status];
  const state = presentAgentState(data).label;
  const model = data.modelName ?? data.model;
  const current = currentTask(data);
  const task = current ?? 'Ready for a new task';

  // The small card takes the same place as the whole one, so XYFlow does not notice on its own that
  // the connection points moved, and the edges would end where they were before.
  const updateNodeInternals = useUpdateNodeInternals();
  useEffect(() => updateNodeInternals(id), [id, level, updateNodeInternals]);

  return (
    <article
      className={`canvas-agent status-${data.status.toLowerCase()} ${data.status === 'Blocked' ? 'needs-attention' : ''} ${selected ? 'is-selected' : ''} ${acceptsConnection ? 'accepts-connection' : ''}`}
      data-zoom-level={level}
      aria-label={`${data.name}, ${data.status}, ${task}`}
    >
      <div className="canvas-agent-far" aria-hidden="true">
        <AgentFace seed={id} status={data.status} />
      </div>
      <div className="canvas-agent-content">
        <header>
          <AgentFace seed={id} status={data.status} />
          <span className="agent-heading">
            <strong>{data.name}</strong>
            <small>{data.repository}</small>
          </span>
          <span className="agent-status" title={state}>
            <StatusIcon size={13} aria-hidden="true" />
            {data.status}
          </span>
        </header>
        <p className="agent-task" title={task}>{task}</p>
        {/* Without a task, the activity would only say again that the agent is ready. */}
        {current !== null && <p className="agent-activity">{presentActivity(data)}</p>}
        {data.waitingFor && data.waitingFor.length > 0 && (
          <p className="agent-waiting" title={`It starts when the work of ${data.waitingFor.join(', ')} arrives.`}>
            <Hourglass size={12} aria-hidden="true" />
            <span>Waiting for {data.waitingFor.join(', ')}</span>
          </p>
        )}
        <footer>
          <span className="agent-provider" title={[data.provider, model].filter(Boolean).join(' · ')}>
            <span className="sr-only">{data.provider}</span>
            {model && <small>{model}</small>}
            <ProviderLogo provider={data.provider} />
          </span>
        </footer>
      </div>
      {/* After the content: while a connection is dragged, this one covers the card to receive it. */}
      <Handle type="target" position={Position.Left} isConnectableStart={false} aria-label="Incoming connection">
        {acceptsConnection && <span className="port-hint">Drop here</span>}
      </Handle>
      <Handle type="source" position={Position.Right} isConnectableEnd={false} aria-label="Outgoing connection">
        <ArrowRight size={13} aria-hidden="true" />
        <span className="port-hint">Drag to an agent or to empty space</span>
      </Handle>
    </article>
  );
}
