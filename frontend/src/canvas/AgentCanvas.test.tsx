import { NodeChangeset, type ReactFlowProps } from '@xyflow/react';
import { act, render } from '@testing-library/react';
import type { ComponentProps, MouseEvent } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureAgents } from '../test/fixtures';
import { AgentCanvas } from './AgentCanvas';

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
