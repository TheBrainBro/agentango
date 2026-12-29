import { useEffect, useMemo, useState } from 'react';

import type { AgentangoApi } from '../api/client';
import type { AgentWaiting } from '../api/contracts';
import type { AgentNode } from '../types/canvas';
import type { CoordinationItem, Relationship } from '../types/coordination';

/** Whether an agent gets work from more than one arrow, so waiting for all of it makes sense. The
 * work that a cycle sends goes alone. */
export function gathersWork(agentId: string, relationships: Relationship[]): boolean {
  return relationships.filter(({ targetId, kind, maxRounds }) => targetId === agentId && (kind === 'handoff' || kind === 'review') && !maxRounds).length > 1;
}

/** What changes what the agents of each project wait for. Only the projects with an agent that waits. */
export function waitingSignatures(nodes: AgentNode[], items: CoordinationItem[], relationships: Relationship[]): Map<string, string> {
  const signatures = new Map<string, string>();
  for (const projectId of new Set(nodes.filter((node) => node.data.waitForAll).map((node) => node.data.project))) {
    const parts = [
      ...nodes.filter((node) => node.data.project === projectId && node.data.waitForAll).map((node) => node.id),
      ...items.filter((item) => item.projectId === projectId && item.chainId).map((item) => `${item.id}:${item.status}`),
      ...relationships.filter((relationship) => relationship.projectId === projectId).map((relationship) => `${relationship.id}:${relationship.paused}`),
    ];
    signatures.set(projectId, parts.join(','));
  }
  return signatures;
}

/** The agents that wait for more work. The backend decides it, and it is asked again a moment after
 * anything that can change it. */
export function useWaiting(api: Pick<AgentangoApi, 'waiting'>, nodes: AgentNode[], items: CoordinationItem[], relationships: Relationship[]): AgentWaiting[] {
  const signatures = useMemo(() => waitingSignatures(nodes, items, relationships), [items, nodes, relationships]);
  const key = JSON.stringify([...signatures]);
  const [found, setFound] = useState<Record<string, AgentWaiting[]>>({});
  useEffect(() => {
    const projects = (JSON.parse(key) as [string, string][]).map(([projectId]) => projectId);
    let active = true;
    // Several events come together, and one question is enough for all of them.
    const timer = setTimeout(() => {
      for (const projectId of projects) {
        void api.waiting(projectId).then(
          (waiting) => { if (active) setFound((current) => ({ ...current, [projectId]: waiting })); },
          // The canvas asks again with the next change.
          () => undefined,
        );
      }
    }, 300);
    return () => { active = false; clearTimeout(timer); };
  }, [api, key]);
  return useMemo(() => [...signatures.keys()].flatMap((projectId) => found[projectId] ?? []), [found, signatures]);
}

/** The names of the agents whose work an agent still waits for, in any chain. */
export function waitingFor(waiting: AgentWaiting[], agentId: string, names: ReadonlyMap<string, { name: string }>): string[] {
  const ids = new Set(waiting.filter((entry) => entry.agentId === agentId).flatMap((entry) => entry.waitingFor));
  return [...ids].map((id) => names.get(id)?.name ?? 'another agent');
}
