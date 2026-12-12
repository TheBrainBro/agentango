import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  useNodesState,
  useReactFlow,
  type Connection,
  type EdgeChangeset,
  type Viewport,
} from '@xyflow/react';
import { useEffect, useMemo, useRef } from 'react';

import type { AgentEdge, AgentNode as AgentNodeType } from '../types/canvas';
import { AgentNode } from './AgentNode';
import { buildProjectGroups, type ProjectGroupNode as ProjectGroupNodeType } from './layout';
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
  onAgentPositionChange: (agentId: string, position: AgentNodeType['position']) => void;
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
type CanvasNode = AgentNodeType | ProjectGroupNodeType;

export function AgentCanvas({
  agents,
  edges,
  theme,
  defaultViewport,
  onAgentPositionChange,
  onEdgesChange,
  onConnect,
  onAgentClick,
  onEdgeClick,
  onPaneClick,
  onPaneContextMenu,
  onViewportChange,
}: AgentCanvasProps) {
  const flow = useReactFlow();
  const draggingAgentId = useRef<string | null>(null);
  const projectGroups = useMemo(() => buildProjectGroups(agents), [agents]);
  const externalNodes = useMemo<CanvasNode[]>(
    () => [...projectGroups, ...agents],
    [agents, projectGroups],
  );
  const [canvasNodes, setCanvasNodes, onCanvasNodesChange] = useNodesState(externalNodes);

  useEffect(() => {
    setCanvasNodes((current) => {
      const draggedNode = current.find((node) => node.id === draggingAgentId.current);
      return externalNodes.map((node) =>
        node.id === draggedNode?.id ? { ...node, position: draggedNode.position } : node,
      );
    });
  }, [externalNodes, setCanvasNodes]);

  return (
    <ReactFlow
      nodes={canvasNodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      defaultViewport={defaultViewport}
      minZoom={0.2}
      maxZoom={1.8}
      onNodesChange={onCanvasNodesChange}
      onNodeDragStart={(_, node) => {
        if (node.type === 'agent') draggingAgentId.current = node.id;
      }}
      onNodeDragStop={(_, node) => {
        if (node.type !== 'agent') return;
        draggingAgentId.current = null;
        onAgentPositionChange(node.id, node.position);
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
          return node.data.provider === 'Claude Code' ? '#d97757' : '#5b6ee1';
        }}
        maskColor={
          theme === 'dark' ? 'rgba(17, 19, 24, 0.76)' : 'rgba(248, 249, 252, 0.72)'
        }
      />
    </ReactFlow>
  );
}

