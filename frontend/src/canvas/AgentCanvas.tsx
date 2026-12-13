import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  useNodesState,
  useReactFlow,
  type Connection,
  type EdgeChangeset,
  type Viewport,
} from '@xyflow/react';
import { useEffect, useMemo, useRef, type MouseEvent, type ReactNode } from 'react';

import type { AgentEdge, AgentNode as AgentNodeType } from '../types/canvas';
import { AgentNode } from './AgentNode';
import { buildProjectGroups, syncCanvasNodes, type ProjectGroupNode as ProjectGroupNodeType } from './layout';
import { ProjectGroupNode } from './ProjectGroupNode';
import { RelationshipEdge } from './RelationshipEdge';

import './canvas.css';

export type CanvasContextMenu = {
  clientX: number;
  clientY: number;
  flowX: number;
  flowY: number;
  /** The project under the pointer, when there is one. */
  projectId?: string;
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
  children?: ReactNode;
};

const nodeTypes = {
  agent: AgentNode,
  projectGroup: ProjectGroupNode,
};

const edgeTypes = { relationship: RelationshipEdge };
// The same colors as the lines, in canvas.css. A message is --violet, which depends on the theme.
const arrowColors = { dependency: '#81778f', handoff: '#c57b38', review: '#318169' };
const messageArrowColors = { dark: '#c4a3f2', light: '#6a2ba8' };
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
  children,
}: AgentCanvasProps) {
  const flow = useReactFlow();
  const draggingAgentId = useRef<string | null>(null);
  const projectGroups = useMemo(() => buildProjectGroups(agents), [agents]);
  const externalNodes = useMemo<CanvasNode[]>(
    () => [...projectGroups, ...agents],
    [agents, projectGroups],
  );
  // Here and not in each edge, so the ones that are already stored get it too.
  const directedEdges = useMemo(() => {
    const colors = { ...arrowColors, message: messageArrowColors[theme] };
    return edges.map((edge) => ({
      ...edge,
      markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: colors[edge.data?.kind ?? 'message'] },
    }));
  }, [edges, theme]);
  const [canvasNodes, setCanvasNodes, onCanvasNodesChange] = useNodesState(externalNodes);

  useEffect(() => {
    setCanvasNodes((current) => syncCanvasNodes(current, externalNodes, draggingAgentId.current));
  }, [externalNodes, setCanvasNodes]);

  const openContextMenu = (event: MouseEvent | globalThis.MouseEvent, projectId?: string) => {
    event.preventDefault();
    const position = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    onPaneContextMenu({ clientX: event.clientX, clientY: event.clientY, flowX: position.x, flowY: position.y, projectId });
  };

  return (
    <ReactFlow
      nodes={canvasNodes}
      edges={directedEdges}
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
      connectOnClick={false}
      onNodeClick={(event, node) => {
        // A click on a connection point is an attempt to connect, not to open the agent.
        if ((event.target as Element).closest('.react-flow__handle')) return;
        if (node.type === 'agent') onAgentClick(node.id);
      }}
      onEdgeClick={(_, edge) => onEdgeClick(edge)}
      onPaneClick={onPaneClick}
      onPaneContextMenu={(event) => openContextMenu(event)}
      // The area of a project covers the canvas, so a click on it does not reach the pane.
      onNodeContextMenu={(event, node) => {
        if (node.type === 'projectGroup') openContextMenu(event, node.data.projectId);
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
        bgColor={theme === 'dark' ? '#130c1f' : '#faf8fc'}
        gap={28}
        size={0.75}
        color={
          theme === 'dark' ? 'rgba(171, 156, 194, 0.16)' : 'rgba(110, 96, 132, 0.22)'
        }
      />
      <Controls position="bottom-right" showInteractive={false} />
      <MiniMap
        position="bottom-left"
        pannable
        zoomable
        nodeStrokeWidth={2}
        nodeColor={(node) => {
          if (node.type === 'projectGroup') return theme === 'dark' ? '#30243f' : '#ebe5f2';
          return node.data.provider === 'Claude Code' ? '#d97757' : '#9a63dc';
        }}
        maskColor={
          theme === 'dark' ? 'rgba(19, 12, 31, 0.76)' : 'rgba(250, 248, 252, 0.72)'
        }
      />
      {children}
    </ReactFlow>
  );
}

