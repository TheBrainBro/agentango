import type { FinalConnectionState } from '@xyflow/react';

/**
 * The agent whose output was dropped where a new agent can go: on empty canvas or on a project, not on
 * an agent or back on a connection point. A click on the output ends the same way, on the handle.
 */
export function newAgentSource(state: Pick<FinalConnectionState, 'isValid' | 'fromNode' | 'fromHandle'>, dropTarget: Element | null): string | null {
  if (state.isValid || !state.fromNode || state.fromNode.type !== 'agent' || state.fromHandle?.type !== 'source') return null;
  if (!dropTarget?.closest('.react-flow')) return null;
  if (dropTarget.closest('.react-flow__handle, .react-flow__node-agent, .react-flow__panel, .react-flow__controls, .react-flow__minimap')) return null;
  return state.fromNode.id;
}

/** Where the pointer was released, for a mouse or a touch. */
export function releasePoint(event: MouseEvent | TouchEvent): { x: number; y: number } {
  const point = 'changedTouches' in event ? event.changedTouches[0] : event;
  return { x: point.clientX, y: point.clientY };
}
