import {
  BaseEdge,
  EdgeLabelRenderer,
  type EdgeProps,
} from '@xyflow/react';

import type { AgentEdge } from '../types/canvas';
import { relationshipIcons, relationshipLabels } from './relationship';

export function RelationshipEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  data,
  selected,
}: EdgeProps<AgentEdge>) {
  const kind = data?.kind ?? 'message';
  // Keeps the types apart between the same agents, with less curve when they are close.
  const closeness = Math.min(1, Math.hypot(targetX - sourceX, targetY - sourceY) / 240);
  const curveOffset = { message: -28, dependency: -10, handoff: 12, review: 30 }[kind] * closeness;
  const horizontalDistance = Math.max(Math.abs(targetX - sourceX) * 0.5, 44);
  const sourceControlX = sourcePosition === 'left' ? sourceX - horizontalDistance : sourceX + horizontalDistance;
  const targetControlX = targetPosition === 'right' ? targetX + horizontalDistance : targetX - horizontalDistance;
  const path = `M ${sourceX} ${sourceY} C ${sourceControlX} ${sourceY + curveOffset}, ${targetControlX} ${targetY + curveOffset}, ${targetX} ${targetY}`;
  const labelX = (sourceX + targetX) / 2;
  const labelY = (sourceY + targetY) / 2 + curveOffset * 0.75;
  const Icon = relationshipIcons[kind];

  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} className={`relationship-path kind-${kind} ${data?.paused ? 'paused' : ''}`} />
      <EdgeLabelRenderer>
        <div
          className={`relationship-label kind-${kind} ${selected ? 'selected' : ''} ${data?.waitsForUser ? 'waits-for-user' : ''} ${data?.paused ? 'paused' : ''}`}
          style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
        >
          <Icon size={12} />
          {relationshipLabels[kind]}{data?.waitsForUser && <span className="sr-only">, waiting for you</span>}{data?.paused && <span className="sr-only">, paused</span>}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}
