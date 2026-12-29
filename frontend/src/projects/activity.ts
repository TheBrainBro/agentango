import type { AgentData } from '../types/canvas';

/** How many agents of a project work, and how many need the user. */
export type ProjectActivity = { working: number; blocked: number };

/** The activity of each project, by its id. The projects with only idle agents are left out. */
export function summarizeActivity(agents: Pick<AgentData, 'project' | 'status'>[]): Map<string, ProjectActivity> {
  const activity = new Map<string, ProjectActivity>();
  for (const { project, status } of agents) {
    if (status === 'Idle') continue;
    const current = activity.get(project) ?? { working: 0, blocked: 0 };
    if (status === 'Blocked') current.blocked += 1;
    else current.working += 1;
    activity.set(project, current);
  }
  return activity;
}

/** What needs the user goes first. */
export function describeActivity({ working, blocked }: ProjectActivity): string {
  const parts = [];
  if (blocked > 0) parts.push(`${blocked} ${blocked === 1 ? 'needs' : 'need'} your attention`);
  if (working > 0) parts.push(`${working} working`);
  return parts.join(', ');
}
