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
  type XYPosition,
} from '@xyflow/react';
import { useEffect, useMemo, useRef, type MouseEvent, type ReactNode } from 'react';

import type { AgentEdge, AgentNode as AgentNodeType } from '../types/canvas';
import { AgentNode } from './AgentNode';
import { GRID, snapToGrid } from './arrange';
import { newAgentSource, releasePoint } from './connectionDrop';
import {
  buildProjectGroups,
  moveProjectAgents,
  projectAt,
  syncCanvasNodes,
  type ProjectGroupNode as ProjectGroupNodeType,
} from './layout';
import { ProjectGroupNode } from './ProjectGroupNode';
import { RelationshipEdge } from './RelationshipEdge';
import { SnapToGridButton } from './SnapToGridButton';

import './canvas.css';

export type CanvasContextMenu = {
  clientX: number;
  clientY: number;
  flowX: number;
  flowY: number;
  /** The project under the pointer, when there is one. */
  projectId?: string;
  /** The agents that are selected, and whether the pointer is on one of them. */
  selectedIds: string[];
  onSelection: boolean;
};

type AgentCanvasProps = {
  agents: AgentNodeType[];
  /** When the icon of each project changed, by project id. */
  projectIcons?: ReadonlyMap<string, string | null | undefined>;
  edges: AgentEdge[];
  theme: 'dark' | 'light';
  /** Where the camera starts. Without one, the canvas fits its agents. */
  initialViewport?: Viewport;
  /** Whether what is dragged snaps to the grid. */
  snap: boolean;
  onSnapChange: (snap: boolean) => void;
  onAgentPositionsChange: (positions: Record<string, XYPosition>) => void;
  onEdgesChange: (changes: EdgeChangeset<AgentEdge>) => void;
  onConnect: (connection: Connection) => void;
  /** A connection from this agent was dropped on empty canvas, to create the agent it goes to. */
  onConnectToNewAgent?: (sourceId: string, position: XYPosition) => void;
  onAgentClick: (agentId: string) => void;
  onEdgeClick: (edge: AgentEdge) => void;
  onPaneClick: () => void;
  onPaneContextMenu: (menu: CanvasContextMenu) => void;
  onViewportChange: (viewport: Viewport) => void;
  children?: ReactNode;
};

// Fitting one agent does not zoom in past its real size.
const fitViewOptions = { padding: 0.2, maxZoom: 1 };

const snapGrid: [number, number] = [GRID, GRID];

const selectionKeys = ['Shift', 'Meta', 'Control'];

function positionsOf(nodes: CanvasNode[]): Record<string, XYPosition> {
  return Object.fromEntries(nodes.filter((node) => node.type === 'agent').map((node) => [node.id, node.position]));
}

const nodeTypes = {
  agent: AgentNode,
  projectGroup: ProjectGroupNode,
};

const edgeTypes = { relationship: RelationshipEdge };
// The same colors as the lines, in canvas.css. A message is --violet, which depends on the theme.
const arrowColors = { dependency: '#81778f', handoff: '#c57b38', review: '#318169' };
const messageArrowColors = { dark: '#c4a3f2', light: '#6a2ba8' };
const stoppedArrowColor = '#e5484d';
type CanvasNode = AgentNodeType | ProjectGroupNodeType;
type ProjectDrag = { from: XYPosition; agents: Record<string, XYPosition> };

export function AgentCanvas({
  agents,
  projectIcons,
  edges,
  theme,
  initialViewport,
  snap,
  onSnapChange,
  onAgentPositionsChange,
  onEdgesChange,
  onConnect,
  onConnectToNewAgent,
  onAgentClick,
  onEdgeClick,
  onPaneClick,
  onPaneContextMenu,
  onViewportChange,
  children,
}: AgentCanvasProps) {
  const flow = useReactFlow();
  const draggingIds = useRef<ReadonlySet<string>>(new Set());
  const projectDrag = useRef<ProjectDrag | null>(null);
  const projectGroups = useMemo(() => buildProjectGroups(agents, projectIcons), [agents, projectIcons]);
  const externalNodes = useMemo<CanvasNode[]>(
    () => [...projectGroups, ...agents],
    [agents, projectGroups],
  );
  // Here and not in each edge, so the ones that are already stored get it too.
  const directedEdges = useMemo(() => {
    const colors = { ...arrowColors, message: messageArrowColors[theme] };
    return edges.map((edge) => {
      const { kind = 'message', cycle } = edge.data ?? {};
      const marker = { type: MarkerType.ArrowClosed, width: 16, height: 16, color: cycle?.status === 'stopped' ? stoppedArrowColor : colors[kind] };
      // A review that repeats goes both ways: the work, and the changes.
      return { ...edge, markerEnd: marker, markerStart: cycle && kind === 'review' ? marker : undefined };
    });
  }, [edges, theme]);
  const [canvasNodes, setCanvasNodes, onCanvasNodesChange] = useNodesState(externalNodes);

  useEffect(() => {
    setCanvasNodes((current) => syncCanvasNodes(current, externalNodes, draggingIds.current));
  }, [externalNodes, setCanvasNodes]);

  const openContextMenu = (event: MouseEvent | globalThis.MouseEvent, { projectId, onSelection = false }: { projectId?: string; onSelection?: boolean } = {}) => {
    event.preventDefault();
    const selectedIds = canvasNodes.filter((node) => node.type === 'agent' && node.selected).map((node) => node.id);
    const position = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    onPaneContextMenu({ clientX: event.clientX, clientY: event.clientY, flowX: position.x, flowY: position.y, projectId: projectId ?? projectAt(projectGroups, position), selectedIds, onSelection });
  };

  /** Where the area of a project is while it is dragged. With the grid, it moves in whole steps, so
   * its agents stay on the grid and keep their distances. */
  const projectPosition = (from: XYPosition, to: XYPosition): XYPosition => snap
    ? { x: from.x + snapToGrid(to.x - from.x), y: from.y + snapToGrid(to.y - from.y) }
    : to;

  return (
    <ReactFlow
      nodes={canvasNodes}
      edges={directedEdges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      defaultViewport={initialViewport}
      fitView={!initialViewport}
      fitViewOptions={fitViewOptions}
      minZoom={0.2}
      maxZoom={1.8}
      snapToGrid={snap}
      snapGrid={snapGrid}
      onNodesChange={onCanvasNodesChange}
      // Shift draws a box, and with any of these a click adds an agent to the selection.
      multiSelectionKeyCode={selectionKeys}
      onSelectionDragStart={(_, dragged) => { draggingIds.current = new Set(dragged.map((node) => node.id)); }}
      onSelectionDragStop={(_, dragged) => {
        draggingIds.current = new Set();
        onAgentPositionsChange(positionsOf(dragged));
      }}
      onNodeDragStart={(_, node, dragged) => {
        if (node.type === 'agent') {
          // With several selected, all of them move.
          draggingIds.current = new Set(dragged.map((item) => item.id));
          return;
        }
        const projectAgents = agents.filter((agent) => agent.data.project === node.data.projectId);
        draggingIds.current = new Set([node.id, ...projectAgents.map((agent) => agent.id)]);
        projectDrag.current = {
          from: node.position,
          agents: Object.fromEntries(projectAgents.map((agent) => [agent.id, agent.position])),
        };
      }}
      onNodeDrag={(_, node) => {
        if (node.type !== 'projectGroup' || !projectDrag.current) return;
        const position = projectPosition(projectDrag.current.from, node.position);
        const positions = { ...moveProjectAgents(projectDrag.current.agents, projectDrag.current.from, position), [node.id]: position };
        setCanvasNodes((current) => current.map((candidate) =>
          positions[candidate.id] ? { ...candidate, position: positions[candidate.id] } : candidate,
        ));
      }}
      onNodeDragStop={(_, node, dragged) => {
        draggingIds.current = new Set();
        if (node.type === 'agent') {
          onAgentPositionsChange(positionsOf(dragged));
        } else if (projectDrag.current) {
          const { agents: start, from } = projectDrag.current;
          onAgentPositionsChange(moveProjectAgents(start, from, projectPosition(from, node.position)));
          projectDrag.current = null;
        }
      }}
      onEdgesChange={onEdgesChange}
      onConnect={onConnect}
      onConnectEnd={(event, state) => {
        if (!onConnectToNewAgent) return;
        const point = releasePoint(event);
        const sourceId = newAgentSource(state, document.elementFromPoint(point.x, point.y));
        if (!sourceId) return;
        onConnectToNewAgent(sourceId, flow.screenToFlowPosition(point));
      }}
      connectOnClick={false}
      onNodeClick={(event, node) => {
        // A click on a connection point is an attempt to connect, not to open the agent.
        if ((event.target as Element).closest('.react-flow__handle')) return;
        // It selects several agents, to do something with all of them.
        if (event.shiftKey || event.metaKey || event.ctrlKey) return;
        if (node.type === 'agent') onAgentClick(node.id);
      }}
      onEdgeClick={(_, edge) => onEdgeClick(edge)}
      onPaneClick={onPaneClick}
      onPaneContextMenu={(event) => openContextMenu(event)}
      // The header of a project takes the pointer, so a click on it does not reach the pane.
      onNodeContextMenu={(event, node) => {
        if (node.type === 'projectGroup') openContextMenu(event, { projectId: node.data.projectId });
        else if (node.selected && canvasNodes.filter((candidate) => candidate.selected).length > 1) openContextMenu(event, { onSelection: true });
      }}
      onSelectionContextMenu={(event) => openContextMenu(event, { onSelection: true })}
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
        gap={GRID}
        // Puts the dots on the grid. Without it, they are in the middle of its cells.
        offset={GRID / 2}
        size={0.75}
        color={
          theme === 'dark' ? 'rgba(171, 156, 194, 0.16)' : 'rgba(110, 96, 132, 0.22)'
        }
      />
      <Controls position="bottom-right" showInteractive={false}>
        <SnapToGridButton active={snap} onChange={onSnapChange} />
      </Controls>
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

