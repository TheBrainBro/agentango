import { NodeChangeset, type ReactFlowProps } from '@xyflow/react';
import { act, render } from '@testing-library/react';
import type { ComponentProps, MouseEvent } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureAgents } from '../test/fixtures';
import { AgentCanvas } from './AgentCanvas';
import { GRID } from './arrange';
import { buildProjectGroups } from './layout';

const flowProps = vi.hoisted(() => ({ current: null as ReactFlowProps | null }));

vi.mock('@xyflow/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@xyflow/react')>()),
  ReactFlow: (props: ReactFlowProps) => {
    flowProps.current = props;
    return null;
  },
  useReactFlow: () => ({ screenToFlowPosition: (point: { x: number; y: number }) => point }),
}));

function renderCanvas(initialViewport?: { x: number; y: number; zoom: number }, handlers: Partial<ComponentProps<typeof AgentCanvas>> = {}) {
  render(
    <AgentCanvas
      agents={fixtureAgents}
      edges={[]}
      theme="dark"
      initialViewport={initialViewport}
      snap={false}
      onSnapChange={vi.fn()}
      onAgentPositionsChange={vi.fn()}
      onEdgesChange={vi.fn()}
      onConnect={vi.fn()}
      onAgentClick={vi.fn()}
      onEdgeClick={vi.fn()}
      onPaneClick={vi.fn()}
      onPaneContextMenu={vi.fn()}
      onViewportChange={vi.fn()}
      {...handlers}
    />,
  );
  return flowProps.current!;
}

describe('Agent canvas viewport', () => {
  beforeEach(() => { flowProps.current = null; });

  it('fits its agents when the project has no viewport of its own yet', () => {
    const props = renderCanvas();

    expect(props.fitView).toBe(true);
    expect(props.defaultViewport).toBeUndefined();
    expect(props.fitViewOptions?.maxZoom).toBe(1);
  });

  it('opens where the project was left', () => {
    const props = renderCanvas({ x: 40, y: -80, zoom: 0.6 });

    expect(props.fitView).toBe(false);
    expect(props.defaultViewport).toEqual({ x: 40, y: -80, zoom: 0.6 });
  });
});

describe('Selecting several agents', () => {
  const [first, second] = fixtureAgents;
  const click = { target: document.createElement('div'), preventDefault: vi.fn(), clientX: 5, clientY: 6 } as unknown as MouseEvent;

  it('adds an agent to the selection instead of opening it', () => {
    const onAgentClick = vi.fn();
    const props = renderCanvas(undefined, { onAgentClick });
    props.onNodeClick!({ ...click, shiftKey: true }, first);
    props.onNodeClick!({ ...click, metaKey: true }, first);
    expect(onAgentClick).not.toHaveBeenCalled();
    props.onNodeClick!(click, first);
    expect(onAgentClick).toHaveBeenCalledWith(first.id);
  });

  it('keeps where all of them were moved', () => {
    const onAgentPositionsChange = vi.fn();
    const props = renderCanvas(undefined, { onAgentPositionsChange });
    const moved = [{ ...first, position: { x: 1, y: 2 } }, { ...second, position: { x: 3, y: 4 } }];
    props.onNodeDragStop!(click as unknown as globalThis.MouseEvent, moved[0], moved);
    const expected = { [first.id]: { x: 1, y: 2 }, [second.id]: { x: 3, y: 4 } };
    expect(onAgentPositionsChange).toHaveBeenLastCalledWith(expected);
    props.onSelectionDragStop!(click, moved);
    expect(onAgentPositionsChange).toHaveBeenCalledTimes(2);
  });

  it('opens the menu of the selection on any of its agents', () => {
    const onPaneContextMenu = vi.fn();
    const props = renderCanvas(undefined, { onPaneContextMenu });
    props.onNodeContextMenu!(click, { ...first, selected: true });
    expect(onPaneContextMenu).not.toHaveBeenCalled();

    act(() => props.onNodesChange!(new NodeChangeset([first, second].map(({ id }) => ({ id, type: 'select' as const, selected: true })))));
    flowProps.current!.onNodeContextMenu!(click, { ...first, selected: true });
    expect(onPaneContextMenu).toHaveBeenCalledWith(expect.objectContaining({ selectedIds: [first.id, second.id], onSelection: true }));
  });
});

describe('Snapping to the grid', () => {
  const [group] = buildProjectGroups(fixtureAgents);
  const event = {} as globalThis.MouseEvent;
  const dragProject = (snap: boolean, by: { x: number; y: number }) => {
    const onAgentPositionsChange = vi.fn();
    const props = renderCanvas(undefined, { snap, onAgentPositionsChange });
    const moved = { ...group, position: { x: group.position.x + by.x, y: group.position.y + by.y } };
    props.onNodeDragStart!(event, group, [group]);
    act(() => props.onNodeDrag!(event, moved, [moved]));
    const shown = flowProps.current!.nodes!.find((node) => node.id === group.id)!.position;
    flowProps.current!.onNodeDragStop!(event, moved, [moved]);
    return { shown, positions: onAgentPositionsChange.mock.lastCall![0] as Record<string, { x: number; y: number }> };
  };

  it('is what XYFlow does only when it is on', () => {
    expect(renderCanvas().snapToGrid).toBe(false);
    const onAgentPositionsChange = vi.fn();
    const props = renderCanvas(undefined, { snap: true, onAgentPositionsChange });
    expect(props).toMatchObject({ snapToGrid: true, snapGrid: [GRID, GRID] });
    expect(props.nodes!.filter((node) => node.type === 'agent').map((node) => node.position)).toEqual(fixtureAgents.map((agent) => agent.position));
    expect(onAgentPositionsChange).not.toHaveBeenCalled();
  });

  it('moves a project in whole steps, with its agents', () => {
    const { shown, positions } = dragProject(true, { x: GRID + 5, y: -5 });
    const { x, y } = fixtureAgents[0].position;
    expect(positions[fixtureAgents[0].id]).toEqual({ x: x + GRID, y });
    expect(shown).toEqual({ x: group.position.x + GRID, y: group.position.y });
  });

  it('moves a project freely when it is off', () => {
    const { x, y } = fixtureAgents[0].position;
    expect(dragProject(false, { x: 33, y: -5 }).positions[fixtureAgents[0].id]).toEqual({ x: x + 33, y: y - 5 });
  });
});
