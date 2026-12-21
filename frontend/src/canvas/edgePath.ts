import type { RelationshipKind } from '../types/canvas';
import { AGENT_HEIGHT } from './layout';

type Points = { sourceX: number; sourceY: number; targetX: number; targetY: number };
type Path = { path: string; labelX: number; labelY: number };

const curves: Record<RelationshipKind, number> = { message: -28, dependency: -10, handoff: 12, review: 30 };

/** From the right of an agent to the left of another one. */
export function relationshipPath(kind: RelationshipKind, { sourceX, sourceY, targetX, targetY }: Points, straight = false): Path {
  // Keeps the types apart between the same agents, with less curve when they are close.
  const closeness = Math.min(1, Math.hypot(targetX - sourceX, targetY - sourceY) / 240);
  const curveOffset = straight ? 0 : curves[kind] * closeness;
  const distance = Math.max(Math.abs(targetX - sourceX) * 0.5, 44);
  return {
    path: `M ${sourceX} ${sourceY} C ${sourceX + distance} ${sourceY + curveOffset}, ${targetX - distance} ${targetY + curveOffset}, ${targetX} ${targetY}`,
    labelX: (sourceX + targetX) / 2,
    labelY: (sourceY + targetY) / 2 + curveOffset * 0.75,
  };
}

const SIDE = 34;
const BELOW = 44;
const RADIUS = 18;

/** The way back to an agent that is before, under the cards, so it does not cross the ones between. */
export function returnPath({ sourceX, sourceY, targetX, targetY }: Points): Path {
  if (targetX > sourceX) return relationshipPath('handoff', { sourceX, sourceY, targetX, targetY });
  const right = sourceX + SIDE;
  const left = targetX - SIDE;
  const bottom = Math.max(sourceY, targetY) + AGENT_HEIGHT / 2 + BELOW;
  return {
    path: [
      `M ${sourceX} ${sourceY}`,
      `L ${right - RADIUS} ${sourceY} Q ${right} ${sourceY} ${right} ${sourceY + RADIUS}`,
      `L ${right} ${bottom - RADIUS} Q ${right} ${bottom} ${right - RADIUS} ${bottom}`,
      `L ${left + RADIUS} ${bottom} Q ${left} ${bottom} ${left} ${bottom - RADIUS}`,
      `L ${left} ${targetY + RADIUS} Q ${left} ${targetY} ${left + RADIUS} ${targetY}`,
      `L ${targetX} ${targetY}`,
    ].join(' '),
    labelX: (right + left) / 2,
    labelY: bottom,
  };
}
