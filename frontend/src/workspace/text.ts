import type { AgentNode } from '../types/canvas';

export function countChanges(count: number): string {
  return `${count} uncommitted ${count === 1 ? 'change' : 'changes'}`;
}

/** The end of a path, which is what tells one folder from another. */
export function shortPath(path: string): string {
  const parts = path.split('/').filter(Boolean);
  return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : path;
}

/** What stays on the computer when an agent is deleted or archived, or null without a worktree. */
export function keptWorktree({ name, workspace }: Pick<AgentNode['data'], 'name' | 'workspace'>): string | null {
  if (workspace?.mode !== 'worktree' || !workspace.path || workspace.canRestore) return null;
  const changes = workspace.uncommittedChanges ? `, with ${countChanges(workspace.uncommittedChanges)}` : '';
  return `The folder and the branch of ${name} stay on your computer${changes}: ${workspace.path}`;
}
