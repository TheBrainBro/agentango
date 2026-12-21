import type { XYPosition } from '@xyflow/react';

import type { AgentGroup, TemplateAgent } from '../api/contracts';
import { AGENT_HEIGHT, AGENT_WIDTH } from '../canvas/layout';
import type { AgentNode } from '../types/canvas';
import type { Relationship } from '../types/coordination';

const SPACE = 96;

/** The name, or with a number when another agent of the project already has it. */
export function freeName(name: string, taken: Iterable<string>): string {
  const names = new Set([...taken].map((item) => item.toLowerCase()));
  if (!names.has(name.toLowerCase())) return name;
  let number = 2;
  while (names.has(`${name} ${number}`.toLowerCase())) number += 1;
  return `${name} ${number}`;
}

export function groupBounds(agents: XYPosition[]): { x: number; y: number; width: number; height: number } {
  const x = Math.min(...agents.map((agent) => agent.x));
  const y = Math.min(...agents.map((agent) => agent.y));
  return {
    x,
    y,
    width: Math.max(...agents.map((agent) => agent.x)) + AGENT_WIDTH - x,
    height: Math.max(...agents.map((agent) => agent.y)) + AGENT_HEIGHT - y,
  };
}

/** Where the group begins without a place chosen by the user: under the agents of its project, so
 * it covers none. */
export function freePlace(existing: XYPosition[], center: XYPosition, group: XYPosition[]): XYPosition {
  const { width, height } = groupBounds(group);
  if (existing.length === 0) return { x: center.x - width / 2, y: center.y - height / 2 };
  const bounds = groupBounds(existing);
  return { x: bounds.x, y: bounds.y + bounds.height + SPACE };
}

/** The agents and the arrows between them, without what is only of their project. */
export function groupFrom(nodes: AgentNode[], relationships: Relationship[]): AgentGroup {
  const ids = new Set(nodes.map((node) => node.id));
  const { x, y } = nodes.length ? groupBounds(nodes.map((node) => node.position)) : { x: 0, y: 0 };
  return {
    agents: nodes.map(({ id, position, data }): TemplateAgent => ({
      key: id,
      name: data.name,
      provider: data.provider,
      model: data.model ?? '',
      reasoningEffort: data.reasoningEffort ?? '',
      approvalMode: data.approvalMode ?? 'ask',
      newConversationPerTask: data.newConversationPerTask ?? false,
      x: Math.round(position.x - x),
      y: Math.round(position.y - y),
    })),
    relationships: relationships
      .filter(({ sourceId, targetId }) => ids.has(sourceId) && ids.has(targetId))
      .map(({ sourceId, targetId, kind, instructions, maxRounds }) => ({ source: sourceId, target: targetId, kind, instructions, maxRounds: maxRounds ?? null })),
  };
}

/** Where the camera goes to show a group with its project around it, never closer than its real size. */
export function cameraOn({ x, y, width, height }: ReturnType<typeof groupBounds>, viewWidth: number, viewHeight: number): [number, number, { zoom: number; duration: number }] {
  const zoom = Math.min(1, viewWidth / (width + 420), viewHeight / (height + 320));
  return [x + width / 2, y + height / 2, { zoom, duration: 300 }];
}
