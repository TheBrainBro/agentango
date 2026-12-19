import type { ReactFlowProps } from '@xyflow/react';
import { render } from '@testing-library/react';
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

function renderCanvas(initialViewport?: { x: number; y: number; zoom: number }) {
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
