import { afterEach, describe, expect, it } from 'vitest';
import type { FinalConnectionState } from '@xyflow/react';

import { newAgentSource, releasePoint } from './connectionDrop';

type State = Pick<FinalConnectionState, 'isValid' | 'fromNode' | 'fromHandle'>;

const fromAgent = (overrides: Partial<Record<keyof State, unknown>> = {}) => ({
  isValid: false,
  fromNode: { id: 'developer', type: 'agent' },
  fromHandle: { type: 'source' },
  ...overrides,
}) as unknown as State;

function canvas(markup: string): HTMLElement {
  const root = document.createElement('div');
  root.className = 'react-flow';
  root.innerHTML = markup;
  document.body.append(root);
  return root;
}

describe('dropping a connection to create an agent', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('creates an agent from a drop on empty canvas or on a project', () => {
    const root = canvas('<div class="react-flow__pane"></div><div class="react-flow__node react-flow__node-projectGroup"><section class="project-group"></section></div>');
    expect(newAgentSource(fromAgent(), root.querySelector('.react-flow__pane'))).toBe('developer');
    expect(newAgentSource(fromAgent(), root.querySelector('.project-group'))).toBe('developer');
  });

  it('does nothing for a click on the output, a drop on an agent or a connection that was made', () => {
    const root = canvas('<div class="react-flow__pane"></div><div class="react-flow__node react-flow__node-agent"><article><div class="react-flow__handle"></div></article></div><div class="react-flow__panel"></div>');
    expect(newAgentSource(fromAgent(), root.querySelector('.react-flow__handle'))).toBeNull();
    expect(newAgentSource(fromAgent(), root.querySelector('article'))).toBeNull();
    expect(newAgentSource(fromAgent(), root.querySelector('.react-flow__panel'))).toBeNull();
    expect(newAgentSource(fromAgent({ isValid: true }), root.querySelector('.react-flow__pane'))).toBeNull();
  });

  it('does nothing outside the canvas or from anything but the output of an agent', () => {
    const root = canvas('<div class="react-flow__pane"></div>');
    const outside = document.createElement('div');
    document.body.append(outside);
    expect(newAgentSource(fromAgent(), outside)).toBeNull();
    expect(newAgentSource(fromAgent(), null)).toBeNull();
    const pane = root.querySelector('.react-flow__pane');
    expect(newAgentSource(fromAgent({ fromHandle: { type: 'target' } }), pane)).toBeNull();
    expect(newAgentSource(fromAgent({ fromNode: { id: 'shop', type: 'projectGroup' } }), pane)).toBeNull();
    expect(newAgentSource(fromAgent({ fromNode: null, fromHandle: null }), pane)).toBeNull();
  });

  it('reads where a mouse or a touch was released', () => {
    expect(releasePoint(new MouseEvent('mouseup', { clientX: 10, clientY: 20 }))).toEqual({ x: 10, y: 20 });
    expect(releasePoint({ changedTouches: [{ clientX: 30, clientY: 40 }] } as unknown as TouchEvent)).toEqual({ x: 30, y: 40 });
  });
});
