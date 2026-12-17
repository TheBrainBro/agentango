import type { ApiProject } from '../api/contracts';
import { loadStoredValue } from '../storage';

const STORAGE_KEY = 'agentango.project-order.v1';

export function loadProjectOrder(): string[] {
  const stored = loadStoredValue<unknown>(STORAGE_KEY, []);
  return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [];
}

export function saveProjectOrder(order: string[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(order));
}

/** The projects that the user placed, and then the others by name. */
export function sortProjects<Project extends Pick<ApiProject, 'id' | 'name'>>(projects: Project[], order: string[]): Project[] {
  const places = new Map(order.map((id, index) => [id, index]));
  const place = (project: Project) => places.get(project.id) ?? order.length;
  return [...projects].sort((a, b) => place(a) - place(b) || a.name.localeCompare(b.name));
}

/** Moves one id to the place of another one, which steps aside. */
export function moveProject(ids: string[], id: string, targetIndex: number): string[] {
  const index = ids.indexOf(id);
  if (index < 0 || targetIndex < 0 || targetIndex >= ids.length || index === targetIndex) return ids;
  const next = ids.filter((candidate) => candidate !== id);
  next.splice(targetIndex, 0, id);
  return next;
}
