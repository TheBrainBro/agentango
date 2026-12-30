import { invoke } from '@tauri-apps/api/core';
import { useEffect, useMemo, useRef } from 'react';

import type { InboxItem } from '../inbox/actions';
import { inDesktopApp } from '../notifications/desktop';
import { isBusy } from '../runtime/session';
import type { AgentNode, AgentProvider, AgentStatus } from '../types/canvas';
import { reasons } from './menuBar';

/** An agent as the island shows it: one that needs the user or works. */
export type IslandAgent = {
  agentId: string;
  /** Its most urgent item in Inbox, which choosing it opens. Without one, its conversation opens. */
  actionId: string | null;
  name: string;
  provider: AgentProvider;
  /** What it waits for, or the task it works on. */
  detail: string;
  needsYou: boolean;
  /** For its face. */
  status: AgentStatus;
};

export type IslandProject = { name: string; agents: IslandAgent[] };

export type IslandState = { working: number; needYou: number; projects: IslandProject[] };

/** The agents that need the user, as in Inbox, and then the ones that work, by project in the order of
 * the project list. Idle agents stay out. */
export function islandState(agents: AgentNode[], items: InboxItem[], projects: { id: string; name: string }[]): IslandState {
  const firstItem = new Map<string, InboxItem>();
  for (const item of items) if (!firstItem.has(item.agent.id)) firstItem.set(item.agent.id, item);
  const shown = agents
    .map((agent) => ({ agent, item: firstItem.get(agent.id) }))
    .filter(({ agent, item }) => item || isBusy(agent.data))
    .map(({ agent, item }): { project: string; agent: IslandAgent } => ({
      project: agent.data.project,
      agent: {
        agentId: agent.id,
        actionId: item?.id ?? null,
        name: agent.data.name,
        provider: agent.data.provider,
        detail: item ? reasons[item.kind] : firstLine(agent.data.task) || 'Working',
        needsYou: Boolean(item),
        // The face stares when the agent needs the user.
        status: item ? 'Blocked' : 'Working',
      },
    }));
  const known = new Set(projects.map((project) => project.id));
  const others = [...new Set(shown.map((entry) => entry.project).filter((id) => !known.has(id)))].map((id) => ({ id, name: 'Other project' }));
  return {
    working: shown.filter((entry) => !entry.agent.needsYou).length,
    needYou: shown.filter((entry) => entry.agent.needsYou).length,
    projects: [...projects, ...others]
      .map((project) => ({
        name: project.name,
        agents: shown
          .filter((entry) => entry.project === project.id)
          .map((entry) => entry.agent)
          .sort((left, right) => Number(right.needsYou) - Number(left.needsYou)),
      }))
      .filter((project) => project.agents.length > 0),
  };
}

/** In the desktop app, shows the island while it is turned on and keeps it up to date. It sends the
 * state only when it changes, and nothing while it is off, which closes the island. */
export function useIsland(enabled: boolean, agents: AgentNode[], items: InboxItem[], projects: { id: string; name: string }[], loaded: boolean): void {
  const desktop = inDesktopApp();
  const state = useMemo(() => (enabled ? JSON.stringify(islandState(agents, items, projects)) : null), [agents, enabled, items, projects]);
  const sent = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    if (!desktop || !loaded || sent.current === state) return;
    sent.current = state;
    void invoke('set_island', { state: state === null ? null : JSON.parse(state) as IslandState }).catch(() => {
      // An older app without the island.
      sent.current = undefined;
    });
  }, [desktop, loaded, state]);
}

const DETAIL_LENGTH = 120;

/** A task can be a whole prompt: the island shows its start. */
function firstLine(text: string): string {
  const line = text.trim().split('\n')[0].trim();
  return line.length > DETAIL_LENGTH ? `${line.slice(0, DETAIL_LENGTH - 1)}…` : line;
}
