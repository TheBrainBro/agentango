import {
  BaseEdge,
  EdgeLabelRenderer,
  type EdgeProps,
} from '@xyflow/react';
import { ArrowRight, GitBranch, MessageCircle, PackageOpen, Search } from 'lucide-react';

import type { AgentEdge } from '../types/canvas';
import { relationshipLabels } from './relationship';

const icons = {
  message: MessageCircle,
  dependency: GitBranch,
  handoff: PackageOpen,
  review: Search,
};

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
  const curveOffset = { message: -28, dependency: -10, handoff: 12, review: 30 }[kind];
  const horizontalDistance = Math.max(Math.abs(targetX - sourceX) * 0.5, 44);
  const sourceControlX = sourcePosition === 'left' ? sourceX - horizontalDistance : sourceX + horizontalDistance;
  const targetControlX = targetPosition === 'right' ? targetX + horizontalDistance : targetX - horizontalDistance;
  const path = `M ${sourceX} ${sourceY} C ${sourceControlX} ${sourceY + curveOffset}, ${targetControlX} ${targetY + curveOffset}, ${targetX} ${targetY}`;
  const labelX = (sourceX + targetX) / 2;
  const labelY = (sourceY + targetY) / 2 + curveOffset * 0.75;
  const Icon = icons[kind];

  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} className={`relationship-path kind-${kind}`} />
      <EdgeLabelRenderer>
        <div
          className={`relationship-label kind-${kind} ${selected ? 'selected' : ''}`}
          style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
        >
          <Icon size={12} />
          {relationshipLabels[kind]}
          <ArrowRight size={11} />
        </div>
      </EdgeLabelRenderer>
    </>
  );
}
