import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useEffect, useMemo, useRef } from 'react';

import type { InboxItem } from '../inbox/actions';
import { inDesktopApp } from '../notifications/desktop';
import type { AgentAction } from '../types/canvas';

/** An agent that needs the user, as the menu bar icon of the desktop app lists it. */
export type MenuBarAgent = {
  agentId: string;
  /** Its most urgent item in Inbox, which choosing it opens. */
  actionId: string;
  name: string;
  reason: string;
};

export type MenuBarProject = { name: string; agents: MenuBarAgent[] };

/** What choosing an agent in the menu or in the island sends back to the interface. Without an item,
 * it opens the conversation of the agent. */
export type MenuBarChoice = { agentId: string; actionId: string | null };

export const reasons: Record<AgentAction['kind'], string> = {
  error: 'Stopped with an error',
  blocker: 'Blocked',
  approval: 'Approval required',
  question: 'Asks a question',
  decision: 'Waits for a decision',
  handoff: 'Hand-off to approve',
  review: 'Asks for your review',
};

/** The same agents as Inbox, each once, grouped by project in the order of the project list. Inbox
 * items come sorted by urgency, so the first item of an agent says why it waits. */
export function menuBarProjects(items: InboxItem[], projects: { id: string; name: string }[]): MenuBarProject[] {
  const byAgent = new Map<string, { project: string; agent: MenuBarAgent; more: number }>();
  for (const item of items) {
    const known = byAgent.get(item.agent.id);
    if (known) {
      known.more += 1;
      continue;
    }
    byAgent.set(item.agent.id, {
      project: item.agent.data.project,
      agent: { agentId: item.agent.id, actionId: item.id, name: item.agent.data.name, reason: reasons[item.kind] },
      more: 0,
    });
  }
  const entries = [...byAgent.values()].map(({ project, agent, more }) => ({
    project,
    agent: more ? { ...agent, reason: `${agent.reason} (+${more})` } : agent,
  }));
  const ordered = [...projects, ...missingProjects(entries, projects)];
  return ordered
    .map((project) => ({ name: project.name, agents: entries.filter((entry) => entry.project === project.id).map((entry) => entry.agent) }))
    .filter((project) => project.agents.length > 0);
}

/** An agent whose project the list does not have yet still counts. */
function missingProjects(entries: { project: string }[], projects: { id: string }[]): { id: string; name: string }[] {
  const known = new Set(projects.map((project) => project.id));
  return [...new Set(entries.map((entry) => entry.project).filter((id) => !known.has(id)))].map((id) => ({ id, name: 'Other project' }));
}

/** In the desktop app, keeps the menu bar icon up to date with who needs the user, and opens the item
 * of the agent chosen there. It sends the list only when it changes. */
export function useMenuBar(items: InboxItem[], projects: { id: string; name: string }[], { loaded, onOpen }: { loaded: boolean; onOpen: (choice: MenuBarChoice) => void }): void {
  const desktop = inDesktopApp();
  const list = useMemo(() => JSON.stringify(menuBarProjects(items, projects)), [items, projects]);
  const sent = useRef<string | null>(null);
  const open = useRef(onOpen);
  open.current = onOpen;

  useEffect(() => {
    if (!desktop || !loaded || sent.current === list) return;
    sent.current = list;
    void invoke('set_attention', { projects: JSON.parse(list) as MenuBarProject[] }).catch(() => {
      // An older app without the command: the menu stays as it was.
      sent.current = null;
    });
  }, [desktop, list, loaded]);

  useEffect(() => {
    if (!desktop) return;
    const stop = listen<MenuBarChoice>('open-agent', (event) => open.current(event.payload));
    return () => { void stop.then((unlisten) => unlisten()).catch(() => undefined); };
  }, [desktop]);
}
