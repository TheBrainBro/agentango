import type { Node } from '@xyflow/react';

import type { AgentNode } from '../types/canvas';

export const AGENT_WIDTH = 248;
export const AGENT_HEIGHT = 164;
const GROUP_PADDING_X = 72;
const GROUP_PADDING_TOP = 88;
const GROUP_PADDING_BOTTOM = 64;
const GROUP_MIN_WIDTH = 440;
const GROUP_MIN_HEIGHT = 330;

export type ProjectGroupData = {
  project: string;
  repositories: string[];
  agentCount: number;
  attentionCount: number;
};

export type ProjectGroupNode = Node<ProjectGroupData, 'projectGroup'>;

/** Takes new agent data without losing what only the canvas knows. A node without its measured size
 * is hidden, with its edges, until it is measured again. */
export function syncCanvasNodes<CanvasNode extends Node>(
  current: CanvasNode[],
  next: CanvasNode[],
  draggingId: string | null,
): CanvasNode[] {
  const currentById = new Map(current.map((node) => [node.id, node]));
  return next.map((node) => {
    const previous = currentById.get(node.id);
    if (!previous) return node;
    return {
      ...node,
      measured: previous.measured,
      selected: previous.selected,
      position: node.id === draggingId ? previous.position : node.position,
    };
  });
}

export function buildProjectGroups(agents: AgentNode[]): ProjectGroupNode[] {
  const projects = new Map<string, AgentNode[]>();

  for (const agent of agents) {
    const projectAgents = projects.get(agent.data.project) ?? [];
    projectAgents.push(agent);
    projects.set(agent.data.project, projectAgents);
  }

  return Array.from(projects.entries()).map(([project, projectAgents]) => {
    const minX = Math.min(...projectAgents.map((agent) => agent.position.x));
    const minY = Math.min(...projectAgents.map((agent) => agent.position.y));
    const maxX = Math.max(...projectAgents.map((agent) => agent.position.x + AGENT_WIDTH));
    const maxY = Math.max(...projectAgents.map((agent) => agent.position.y + AGENT_HEIGHT));
    const repositories = Array.from(
      new Set(projectAgents.map((agent) => agent.data.repository)),
    ).sort();
    const width = Math.max(GROUP_MIN_WIDTH, maxX - minX + GROUP_PADDING_X * 2);
    const height = Math.max(
      GROUP_MIN_HEIGHT,
      maxY - minY + GROUP_PADDING_TOP + GROUP_PADDING_BOTTOM,
    );

    return {
      id: `project-group-${project.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')}`,
      type: 'projectGroup',
      position: {
        x: minX - GROUP_PADDING_X,
        y: minY - GROUP_PADDING_TOP,
      },
      data: {
        project: projectAgents[0].data.projectName ?? project,
        repositories,
        agentCount: projectAgents.length,
        attentionCount: projectAgents.filter(
          (agent) => agent.data.status === 'Needs attention',
        ).length,
      },
      draggable: false,
      selectable: false,
      connectable: false,
      focusable: false,
      deletable: false,
      zIndex: 1,
      initialWidth: width,
      initialHeight: height,
      style: {
        width,
        height,
      },
    };
  });
}

