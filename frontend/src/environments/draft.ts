import type { ApiEnvironmentGraph, EnvironmentGraphDraft } from '../api/contracts';

/** An environment while it is edited. `key` is empty until it is saved, and then comes from its name. */
export type EditorEnvironment = { id: string; key: string; name: string; branch: string };
/** A promotion while it is edited. It points to the environments by their `id`, which survives renames. */
export type EditorTransition = { id: string; from: string; to: string; requiresApproval: boolean };
export type EditorGraph = { name: string; environments: EditorEnvironment[]; transitions: EditorTransition[] };

export const EMPTY_GRAPH: EditorGraph = { name: 'Delivery', environments: [], transitions: [] };

const newId = () => crypto.randomUUID();

export function fromSaved(graph: ApiEnvironmentGraph): EditorGraph {
  return {
    name: graph.name,
    environments: graph.environments.map(({ id, key, name, branch }) => ({ id, key, name, branch })),
    transitions: graph.transitions.map(({ id, sourceId, targetId, requiresApproval }) => ({ id, from: sourceId, to: targetId, requiresApproval })),
  };
}

export function fromDraft(draft: EnvironmentGraphDraft): EditorGraph {
  const environments = draft.environments.map((environment) => ({ id: newId(), ...environment }));
  const idOf = new Map(environments.map((environment) => [environment.key, environment.id]));
  return {
    name: draft.name,
    environments,
    transitions: draft.transitions.map((transition) => ({
      id: newId(),
      from: idOf.get(transition.from) ?? '',
      to: idOf.get(transition.to) ?? '',
      requiresApproval: transition.requiresApproval,
    })),
  };
}

/** What the backend receives. A new environment gets its key from its name. */
export function toDraft(graph: EditorGraph): EnvironmentGraphDraft {
  const keyOf = new Map(graph.environments.map((environment, index) => [environment.id, environmentKey(environment, index)]));
  return {
    name: graph.name,
    environments: graph.environments.map((environment, index) => ({ key: environmentKey(environment, index), name: environment.name.trim(), branch: environment.branch.trim() })),
    transitions: graph.transitions.map((transition) => ({
      from: keyOf.get(transition.from) ?? '',
      to: keyOf.get(transition.to) ?? '',
      requiresApproval: transition.requiresApproval,
    })),
  };
}

export function environmentKey(environment: EditorEnvironment, index: number): string {
  if (environment.key) return environment.key;
  const slug = environment.name.trim().toLowerCase().replaceAll(/[^a-z0-9_]+/g, '-').replaceAll(/^-|-$/g, '');
  return slug || `environment-${index + 1}`;
}

export function addEnvironment(graph: EditorGraph): EditorGraph {
  return { ...graph, environments: [...graph.environments, { id: newId(), key: '', name: '', branch: '' }] };
}

/** Its promotions go with it. */
export function removeEnvironment(graph: EditorGraph, id: string): EditorGraph {
  return {
    ...graph,
    environments: graph.environments.filter((environment) => environment.id !== id),
    transitions: graph.transitions.filter((transition) => transition.from !== id && transition.to !== id),
  };
}

/** The next pair of environments in order that has no promotion yet. */
export function addTransition(graph: EditorGraph): EditorGraph {
  const { environments, transitions } = graph;
  const taken = new Set(transitions.map((transition) => `${transition.from}>${transition.to}`));
  const pair = environments.slice(1).map((target, index) => [environments[index], target] as const)
    .find(([source, target]) => !taken.has(`${source.id}>${target.id}`))
    ?? [environments[0], environments[1]];
  return { ...graph, transitions: [...transitions, { id: newId(), from: pair[0]?.id ?? '', to: pair[1]?.id ?? '', requiresApproval: true }] };
}

/** Promotions to these branches always need the approval of the user. */
export function isProtected(graph: EditorGraph, transition: EditorTransition, protectedBranches: readonly string[]): boolean {
  const target = graph.environments.find((environment) => environment.id === transition.to);
  return Boolean(target && protectedBranches.includes(target.branch.trim()));
}

/** The environments in the order of their promotions, when they form one line. */
export function line(graph: EditorGraph): EditorEnvironment[] | null {
  const { environments, transitions } = graph;
  if (environments.length === 0 || transitions.length !== environments.length - 1) return null;
  const next = new Map(transitions.map((transition) => [transition.from, transition.to]));
  const targets = new Set(transitions.map((transition) => transition.to));
  if (next.size !== transitions.length) return null;
  const byId = new Map(environments.map((environment) => [environment.id, environment]));
  const ordered: EditorEnvironment[] = [];
  let current = environments.find((environment) => !targets.has(environment.id));
  while (current && ordered.length < environments.length) {
    ordered.push(current);
    const following = next.get(current.id);
    current = following === undefined ? undefined : byId.get(following);
  }
  return ordered.length === environments.length && current === undefined ? ordered : null;
}
