import { beforeEach, describe, expect, it } from 'vitest';

import { loadProjectOrder, moveProject, saveProjectOrder, sortProjects } from './order';

const projects = [{ id: 'b', name: 'Beta' }, { id: 'a', name: 'Alpha' }, { id: 'c', name: 'Gamma' }];

describe('project order', () => {
  beforeEach(() => localStorage.clear());

  it('is by name until the user moves one, and new projects go last', () => {
    expect(sortProjects(projects, []).map((project) => project.id)).toEqual(['a', 'b', 'c']);
    expect(sortProjects(projects, ['c', 'deleted', 'b']).map((project) => project.id)).toEqual(['c', 'b', 'a']);
  });

  it('moves in both directions and ignores impossible moves', () => {
    expect(moveProject(['a', 'b', 'c'], 'a', 2)).toEqual(['b', 'c', 'a']);
    expect(moveProject(['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b']);
    expect(moveProject(['a', 'b', 'c'], 'a', -1)).toEqual(['a', 'b', 'c']);
    expect(moveProject(['a', 'b', 'c'], 'c', 3)).toEqual(['a', 'b', 'c']);
    expect(moveProject(['a', 'b', 'c'], 'x', 1)).toEqual(['a', 'b', 'c']);
  });

  it('survives a reload and a damaged value', () => {
    saveProjectOrder(['b', 'a']);
    expect(loadProjectOrder()).toEqual(['b', 'a']);
    localStorage.setItem('agentango.project-order.v1', '{"b":1}');
    expect(loadProjectOrder()).toEqual([]);
  });
});
