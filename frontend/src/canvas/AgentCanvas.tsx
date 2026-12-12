import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  useReactFlow,
  type Connection,
  type EdgeChangeset,
  type Viewport,
} from '@xyflow/react';
import { useMemo } from 'react';

import type { AgentEdge, AgentNode as AgentNodeType } from '../types/canvas';
import { AgentNode } from './AgentNode';
import { buildProjectGroups } from './layout';
import { ProjectGroupNode } from './ProjectGroupNode';
import { RelationshipEdge } from './RelationshipEdge';

import './canvas.css';

type CanvasContextMenu = {
  clientX: number;
  clientY: number;
  flowX: number;
  flowY: number;
};

type AgentCanvasProps = {
  agents: AgentNodeType[];
  edges: AgentEdge[];
  theme: 'dark' | 'light';
  defaultViewport: Viewport;
  onAgentsChange: (agents: AgentNodeType[]) => void;
  onEdgesChange: (changes: EdgeChangeset<AgentEdge>) => void;
  onConnect: (connection: Connection) => void;
  onAgentClick: (agentId: string) => void;
  onEdgeClick: (edge: AgentEdge) => void;
  onPaneClick: () => void;
  onPaneContextMenu: (menu: CanvasContextMenu) => void;
  onViewportChange: (viewport: Viewport) => void;
};

const nodeTypes = {
  agent: AgentNode,
  projectGroup: ProjectGroupNode,
};

const edgeTypes = { relationship: RelationshipEdge };

export function AgentCanvas({
  agents,
  edges,
  theme,
  defaultViewport,
  onAgentsChange,
  onEdgesChange,
  onConnect,
  onAgentClick,
  onEdgeClick,
  onPaneClick,
  onPaneContextMenu,
  onViewportChange,
}: AgentCanvasProps) {
  const flow = useReactFlow();
  const projectGroups = useMemo(() => buildProjectGroups(agents), [agents]);
  const nodes = useMemo(() => [...projectGroups, ...agents], [agents, projectGroups]);
  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      defaultViewport={defaultViewport}
      minZoom={0.2}
      maxZoom={1.8}
      onNodesChange={(changes) => {
        const changedNodes = changes.applyTo(nodes);
        onAgentsChange(
          changedNodes.filter((node): node is AgentNodeType => node.type === 'agent'),
        );
      }}
      onEdgesChange={onEdgesChange}
      onConnect={onConnect}
      onNodeClick={(_, node) => {
        if (node.type === 'agent') onAgentClick(node.id);
      }}
      onEdgeClick={(_, edge) => onEdgeClick(edge)}
      onPaneClick={onPaneClick}
      onPaneContextMenu={(event) => {
        event.preventDefault();
        const position = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
        onPaneContextMenu({
          clientX: event.clientX,
          clientY: event.clientY,
          flowX: position.x,
          flowY: position.y,
        });
      }}
      onMoveEnd={(_, viewport) => onViewportChange(viewport)}
      nodesFocusable
      edgesFocusable
      autoPanOnNodeFocus
      deleteKeyCode={null}
      aria-label="Agent collaboration canvas"
      proOptions={{ hideAttribution: false }}
    >
      <Background
        variant={BackgroundVariant.Dots}
        bgColor={theme === 'dark' ? '#111318' : '#f8f9fc'}
        gap={28}
        size={0.75}
        color={
          theme === 'dark' ? 'rgba(154, 164, 188, 0.16)' : 'rgba(96, 106, 128, 0.22)'
        }
      />
      <Controls position="bottom-right" showInteractive={false} />
      <MiniMap
        position="bottom-left"
        pannable
        zoomable
        nodeStrokeWidth={2}
        nodeColor={(node) => {
          if (node.type === 'projectGroup') return '#eef0f6';
          return node.data.provider === 'Claude' ? '#d97757' : '#5b6ee1';
        }}
        maskColor={
          theme === 'dark' ? 'rgba(17, 19, 24, 0.76)' : 'rgba(248, 249, 252, 0.72)'
        }
      />
    </ReactFlow>
  );
}

