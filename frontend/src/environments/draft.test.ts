import { describe, expect, it } from 'vitest';

import type { ApiEnvironmentGraph } from '../api/contracts';
import { addEnvironment, addTransition, EMPTY_GRAPH, fromDraft, fromSaved, isProtected, line, removeEnvironment, toDraft } from './draft';

const staged = {
  name: 'Delivery',
  environments: [
    { key: 'develop', name: 'Develop', branch: 'develop' },
    { key: 'staging', name: 'Staging', branch: 'staging' },
    { key: 'production', name: 'Production', branch: 'main' },
  ],
  transitions: [
    { from: 'develop', to: 'staging', requiresApproval: false },
    { from: 'staging', to: 'production', requiresApproval: true },
  ],
};

describe('environment graph drafts', () => {
  it('goes from a draft to the editor and back without changes', () => {
    expect(toDraft(fromDraft(staged))).toEqual(staged);
  });

  it('reads a saved graph by the ids of its environments', () => {
    const saved: ApiEnvironmentGraph = {
      id: 'g', name: 'Delivery', version: 2, isActive: true,
      environments: [
        { id: 'a', key: 'develop', name: 'Develop', branch: 'develop', position: 0, metadata: {} },
        { id: 'b', key: 'production', name: 'Production', branch: 'main', position: 1, metadata: {} },
      ],
      transitions: [{ id: 't', sourceId: 'a', targetId: 'b', name: 'Develop to Production', requiresApproval: true }],
    };

    expect(toDraft(fromSaved(saved)).transitions).toEqual([{ from: 'develop', to: 'production', requiresApproval: true }]);
  });

  it('gives a new environment a key from its name, and keeps its promotions after a rename', () => {
    let graph = addEnvironment(addEnvironment(EMPTY_GRAPH));
    graph = { ...graph, environments: graph.environments.map((environment, index) => ({ ...environment, name: ['QA env', '项目'][index], branch: ['qa', 'main'][index] })) };
    graph = addTransition(graph);

    expect(toDraft(graph)).toEqual({
      name: 'Delivery',
      environments: [{ key: 'qa-env', name: 'QA env', branch: 'qa' }, { key: 'environment-2', name: '项目', branch: 'main' }],
      transitions: [{ from: 'qa-env', to: 'environment-2', requiresApproval: true }],
    });
  });

  it('adds the next missing promotion, and removing an environment removes its promotions', () => {
    let graph = fromDraft({ ...staged, transitions: [] });
    graph = addTransition(addTransition(graph));
    expect(toDraft(graph).transitions.map(({ from, to }) => `${from}>${to}`)).toEqual(['develop>staging', 'staging>production']);

    graph = removeEnvironment(graph, graph.environments[1].id);
    expect(graph.transitions).toEqual([]);
  });

  it('knows which promotions always need approval', () => {
    const graph = fromDraft(staged);
    expect(graph.transitions.map((transition) => isProtected(graph, transition, ['main', 'master']))).toEqual([false, true]);
  });

  it('shows the flow only when it is one line', () => {
    const graph = fromDraft(staged);
    expect(line(graph)?.map((environment) => environment.key)).toEqual(['develop', 'staging', 'production']);

    const branched = fromDraft({ ...staged, transitions: [{ from: 'develop', to: 'staging', requiresApproval: true }, { from: 'develop', to: 'production', requiresApproval: true }] });
    expect(line(branched)).toBeNull();
    expect(line(fromDraft({ ...staged, transitions: [] }))).toBeNull();
  });
});
