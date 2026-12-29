import {
  BaseEdge,
  EdgeLabelRenderer,
  type EdgeProps,
} from '@xyflow/react';
import { Pause, Repeat2, RotateCcw, TriangleAlert } from 'lucide-react';

import type { AgentEdge, CycleState } from '../types/canvas';
import { relationshipPath, returnPath } from './edgePath';
import { relationshipIcons, relationshipLabels } from './relationship';

export function RelationshipEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  markerEnd,
  markerStart,
  data,
  selected,
}: EdgeProps<AgentEdge>) {
  const kind = data?.kind ?? 'message';
  const cycle = data?.cycle;
  const points = { sourceX, sourceY, targetX, targetY };
  const { path, labelX, labelY } = cycle && kind === 'handoff' ? returnPath(points) : relationshipPath(kind, points, Boolean(cycle));
  const Icon = relationshipIcons[kind];
  // It sends after each turn of its source, and stays until the user deletes it.
  const lasting = Boolean(data?.relationshipId);
  const classes = [
    `kind-${kind}`,
    lasting && 'lasting',
    data?.paused && 'paused',
    cycle && `cycle cycle-${cycle.status}`,
  ].filter(Boolean).join(' ');

  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} markerStart={markerStart} className={`relationship-path ${classes}`} />
      <EdgeLabelRenderer>
        <div
          className={`relationship-label ${classes} ${selected ? 'selected' : ''} ${data?.waitsForUser ? 'waits-for-user' : ''}`}
          style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
        >
          <Icon size={12} />
          {cycle && kind === 'handoff' ? 'Changes' : relationshipLabels[kind]}{data?.waitsForUser && <span className="sr-only">, waiting for you</span>}
          {cycle && <CycleMark cycle={cycle} />}
          {data?.whenRight && <span className="relationship-condition">when right</span>}
          {lasting && (data?.paused
            ? <><Pause size={11} aria-hidden="true" data-testid="relationship-paused" /><span className="sr-only">, paused</span></>
            : !cycle && !data?.whenRight && <><Repeat2 size={11} aria-hidden="true" data-testid="relationship-lasting" /><span className="sr-only">, after each turn</span></>)}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

function CycleMark({ cycle: { round, maxRounds, status } }: { cycle: CycleState }) {
  return (
    <span className="cycle-mark">
      {status === 'stopped' ? <TriangleAlert size={11} aria-hidden="true" /> : <RotateCcw size={11} aria-hidden="true" />}
      <span aria-hidden="true">{round}/{maxRounds}</span>
      <span className="sr-only">, round {round} of {maxRounds}{status === 'stopped' ? ', stopped' : ''}</span>
    </span>
  );
}
