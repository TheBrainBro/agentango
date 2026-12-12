import {
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type EdgeChangeset,
  type XYPosition,
} from '@xyflow/react';
import {
  Folder,
  Network,
  Plus,
  Settings,
  Moon,
  Sun,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import { createRoot } from 'react-dom/client';

import '@xyflow/react/dist/style.css';
import './style.css';

import { AgentCanvas } from './canvas/AgentCanvas';
import {
  createCanvasStatePersistence,
  defaultViewport,
  loadCanvasState,
} from './canvas/storage';
import { RelationshipDetails } from './canvas/RelationshipDetails';
import { loadLocalCanvas, saveLocalCanvas } from './canvas/localStorage';
import { RelationshipDialog } from './canvas/RelationshipDialog';
import {
  createRelationshipEdge,
  emptyRelationshipDraft,
  validateRelationship,
  type RelationshipDraft,
} from './canvas/relationship';
import { AgentCreationDialog } from './agents/AgentCreationDialog';
import { CanvasContextMenu } from './agents/CanvasContextMenu';
import {
  createAgentNode,
  emptyAgentDraft,
  type AgentDraft,
} from './agents/creation';
import { demoAgents, demoEdges } from './data/demo';
import { FocusView } from './focus/FocusView';
import { selectFocusAgent } from './focus/selection';
import { InboxView } from './inbox/InboxView';
import { AgentInspector } from './inspector/AgentInspector';
import {
  getEligibleHandoffAgents,
  getInspectorSession,
  initialInspectorState,
  inspectorReducer,
} from './inspector/state';
import { loadStoredValue } from './storage';
import { loadNavigationState, saveNavigationState } from './navigation/storage';
import { normalizeTheme, type Theme } from './theme';
import type { AgentEdge, AgentNode } from './types/canvas';
import { applyRuntimeEvent } from './runtime/projection';
import { RemoteRuntimeAdapter } from './runtime/RemoteRuntimeAdapter';
import { SimulatorAdapter } from './runtime/simulator/SimulatorAdapter';
import { AgentangoApi } from './api/client';
import type { ApiAgent, ProjectBootstrap } from './api/contracts';

type ContextMenu = {
  clientX: number;
  clientY: number;
  flowX: number;
  flowY: number;
};

const views = ['Canvas', 'Focus', 'Inbox'] as const;
type View = (typeof views)[number];
const localMode = new URLSearchParams(window.location.search).get('mode') === 'local';

function App() {
  const initialCanvas = useMemo(() => {
    const stored = loadCanvasState(demoAgents, demoEdges);
    return localMode ? { ...stored, nodes: [], edges: [] } : stored;
  }, []);
  const initialNavigation = useMemo(() => loadNavigationState(), []);
  const [nodes, setNodes] = useState<AgentNode[]>(initialCanvas.nodes);
  const [edges, setEdges] = useState<AgentEdge[]>(initialCanvas.edges);
  const [viewport, setViewport] = useState(initialCanvas.viewport);
  const [selected, setSelected] = useState<string | null>(initialNavigation.selectedAgentId);
  const [selectedAction, setSelectedAction] = useState<string | null>(initialNavigation.selectedActionId);
  const [view, setView] = useState<View>(initialNavigation.view);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorState, dispatchInspector] = useReducer(
    inspectorReducer,
    initialInspectorState,
  );
  const [project, setProject] = useState(initialNavigation.project);
  const [menu, setMenu] = useState<ContextMenu | null>(null);
  const [creating, setCreating] = useState(false);
  const [creationDraft, setCreationDraft] = useState<AgentDraft>(emptyAgentDraft);
  const [creationPosition, setCreationPosition] = useState<XYPosition | null>(null);
  const [creationMode, setCreationMode] = useState<'toolbar' | 'canvas'>('toolbar');
  const [settings, setSettings] = useState(false);
  const [sound, setSound] = useState(loadStoredValue('agentango.sound', false));
  const [theme, setTheme] = useState<Theme>(() =>
    normalizeTheme(loadStoredValue<unknown>('agentango.theme', 'dark')),
  );
  const [edgeInfo, setEdgeInfo] = useState<AgentEdge | null>(null);
  const [pendingConnection, setPendingConnection] = useState<Connection | null>(null);
  const [relationshipDraft, setRelationshipDraft] = useState<RelationshipDraft>(emptyRelationshipDraft);
  const [relationshipError, setRelationshipError] = useState<string | null>(null);
  const [relationshipNotice, setRelationshipNotice] = useState<string | null>(null);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [localBootstraps, setLocalBootstraps] = useState<ProjectBootstrap[]>([]);
  const [localLoaded, setLocalLoaded] = useState(false);
  const api = useMemo(() => new AgentangoApi(), []);
  const runtime = useMemo(() => localMode
    ? new RemoteRuntimeAdapter(api, setRuntimeError)
    : new SimulatorAdapter(), [api]);
  const canvasPersistence = useMemo(() => createCanvasStatePersistence(), []);
  const flow = useReactFlow();

  const selectedAgent = nodes.find((node) => node.id === selected);
  const agent = inspectorOpen ? selectedAgent : undefined;
  const inspectorSession = agent
    ? getInspectorSession(inspectorState, agent.id)
    : null;
  const handoffPeers = agent ? getEligibleHandoffAgents(nodes, agent) : [];
  const projects = Array.from(new Set(nodes.map((node) => node.data.project))).sort();
  const projectLabels = new Map(nodes.map((node) => [node.data.project, node.data.projectName ?? node.data.project]));
  const projectSubscriptionKey = projects.join('\u0000');
  const repositories = localMode
    ? localBootstraps
      .find((item) => item.project.name === creationDraft.project)?.repositories.map((item) => item.name) ?? []
    : Array.from(
    new Set(
      nodes
        .filter(
          (node) =>
            !creationDraft.project || node.data.project === creationDraft.project.trim(),
        )
        .map((node) => node.data.repository),
    ),
  ).sort();
  const creationProjects = localMode ? localBootstraps.map((item) => item.project.name) : projects;
  const filteredNodes = useMemo(
    () =>
      project === 'All projects'
        ? nodes
        : nodes.filter((node) => node.data.project === project),
    [nodes, project],
  );
  const filteredEdges = useMemo(() => {
    const visibleIds = new Set(filteredNodes.map((node) => node.id));
    return edges.filter(
      (edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target),
    );
  }, [edges, filteredNodes]);
  const focusAgent = selectFocusAgent(filteredNodes, selected);

  useEffect(() => {
    if (!localMode) return;
    let active = true;
    void api.projects().then(async (availableProjects) => {
      const bootstraps = await Promise.all(availableProjects.map((item) => api.bootstrap(item.id)));
      if (!active) return;
      const loaded = bootstraps.flatMap(nodesFromBootstrap);
      const localCanvas = loadLocalCanvas(loaded);
      setLocalBootstraps(bootstraps);
      setNodes(localCanvas.nodes);
      setEdges(localCanvas.edges);
      setViewport(localCanvas.viewport);
      setLocalLoaded(true);
      setProject((current) => current === 'All projects' || availableProjects.some((item) => item.id === current) ? current : 'All projects');
      for (const bootstrap of bootstraps) {
        if (runtime instanceof RemoteRuntimeAdapter) runtime.setCursor(bootstrap.project.id, bootstrap.cursor);
      }
      setRuntimeError(null);
    }).catch((error: unknown) => setRuntimeError(runtimeErrorMessage(error)));
    return () => { active = false; };
  }, [api, runtime]);

  useEffect(() => {
    if (localMode && nodes.length === 0) return;
    const unsubscribers = projects.map((projectId) =>
      runtime.subscribe(projectId, (event) => {
        setNodes((current) => applyRuntimeEvent(current, event));
      }),
    );
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, [projectSubscriptionKey, runtime]);

  useEffect(() => {
    if (localMode) return;
    const agentsWithoutSessions = initialCanvas.nodes.filter((node) => !node.data.sessionId);
    if (agentsWithoutSessions.length === 0) return;
    void Promise.all(
      agentsWithoutSessions.map(async (node) => {
        const session = await runtime.start({
          projectId: node.data.project,
          agentId: node.id,
          provider: node.data.provider,
          instruction: node.data.definition,
        });
        setNodes((current) => current.map((candidate) =>
          candidate.id === node.id
            ? { ...candidate, data: { ...candidate.data, sessionId: session.id, origin: session.origin } }
            : candidate,
        ));
      }),
    ).catch((error: unknown) => setRuntimeError(runtimeErrorMessage(error)));
  }, [initialCanvas.nodes, runtime]);

  useEffect(() => {
    if (localMode) {
      if (localLoaded) saveLocalCanvas(nodes, edges, viewport);
      return;
    }
    canvasPersistence.schedule(nodes, edges, viewport);
  }, [canvasPersistence, edges, localLoaded, nodes, viewport]);

  useEffect(() => () => canvasPersistence.flush(), [canvasPersistence]);

  useEffect(() => {
    localStorage.setItem('agentango.sound', JSON.stringify(sound));
  }, [sound]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('agentango.theme', JSON.stringify(theme));
  }, [theme]);

  useEffect(() => {
    saveNavigationState({
      version: 1,
      view,
      project: projects.includes(project) || project === 'All projects' ? project : 'All projects',
      selectedAgentId: selected,
      selectedActionId: selectedAction,
    });
  }, [project, projects, selected, selectedAction, view]);

  useEffect(() => {
    if (view === 'Focus' && focusAgent && focusAgent.id !== selected) {
      setSelected(focusAgent.id);
    }
  }, [focusAgent, selected, view]);

  const openAgent = (id: string) => {
    setSelected(id);
    setSelectedAction(null);
    setInspectorOpen(true);
  };

  const addAgent = (draft: AgentDraft) => {
    if (localMode) {
      const bootstrap = localBootstraps.find((item) => item.project.name === draft.project);
      const repository = bootstrap?.repositories.find((item) => item.name === draft.repository);
      if (!bootstrap || !repository) {
        setRuntimeError('Choose an existing local project and repository.');
        return;
      }
      const position = creationPosition ?? flow.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
      void api.createAgent(bootstrap.project.id, { repositoryId: repository.id, name: draft.name.trim(), definition: draft.instruction.trim() })
        .then(async (created) => {
          const node = nodeFromApi(created, bootstrap, position);
          setNodes((current) => [...current, node]);
          setCreating(false);
          setCreationDraft(emptyAgentDraft);
          setProject('All projects');
          openAgent(created.id);
          const session = await runtime.start({ projectId: bootstrap.project.id, agentId: created.id, provider: 'Simulator', instruction: draft.instruction.trim() });
          setNodes((current) => current.map((candidate) => candidate.id === created.id ? { ...candidate, data: { ...candidate.data, sessionId: session.id, status: 'Working' } } : candidate));
        }).catch((error: unknown) => setRuntimeError(runtimeErrorMessage(error)));
      return;
    }
    const id = crypto.randomUUID();
    const position = creationPosition ?? flow.screenToFlowPosition({
      x: window.innerWidth / 2,
      y: window.innerHeight / 2,
    });
    const newAgent = createAgentNode(draft, position, id);

    setNodes((current) => [...current, newAgent]);
    setCreating(false);
    setMenu(null);
    setCreationDraft(emptyAgentDraft);
    setCreationPosition(null);
    setProject('All projects');
    openAgent(id);
    void runtime.start({
      projectId: newAgent.data.project,
      agentId: id,
      provider: newAgent.data.provider,
      instruction: newAgent.data.definition,
    }).then((session) => {
      setNodes((current) => current.map((candidate) =>
        candidate.id === id
          ? { ...candidate, data: { ...candidate.data, sessionId: session.id, origin: session.origin, status: 'Working' } }
          : candidate,
      ));
    }).catch((error: unknown) => setRuntimeError(runtimeErrorMessage(error)));
  };

  const openCreation = (mode: 'toolbar' | 'canvas', position: XYPosition) => {
    setCreationMode(mode);
    setCreationPosition(position);
    setMenu(null);
    setCreating(true);
  };

  const closeCreation = useCallback(() => {
    setCreating(false);
    setCreationPosition(null);
  }, []);

  const closeContextMenu = useCallback(() => setMenu(null), []);
  const closeInspector = useCallback(() => setInspectorOpen(false), []);

  const handleConnect = useCallback(
    (connection: Connection) => {
      const error = validateRelationship(connection, 'message', nodes, []);
      if (error) {
        setRelationshipNotice(error === 'same-agent' ? 'An agent cannot relate to itself.' : error === 'cross-project' ? 'Relationships cannot cross project boundaries.' : 'The selected agents are unavailable.');
        return;
      }
      setRelationshipNotice(null);
      setRelationshipError(null);
      setRelationshipDraft(emptyRelationshipDraft);
      setPendingConnection(connection);
    },
    [nodes],
  );

  const createPendingRelationship = () => {
    if (!pendingConnection) return;
    const error = validateRelationship(pendingConnection, relationshipDraft.kind, nodes, edges);
    if (error) {
      setRelationshipError(error === 'duplicate' ? 'This relationship already exists.' : 'This relationship is not allowed.');
      return;
    }
    setEdges((current) => [...current, createRelationshipEdge(pendingConnection, relationshipDraft, crypto.randomUUID())]);
    setPendingConnection(null);
    setRelationshipDraft(emptyRelationshipDraft);
    setRelationshipError(null);
  };

  const handleEdgesChange = (changes: EdgeChangeset<AgentEdge>) => {
    setEdges((current) => changes.applyTo(current));
  };

  const submitInstruction = (agentId: string, instruction: string) => {
    const target = nodes.find((node) => node.id === agentId);
    if (!target?.data.sessionId || !instruction) return;
    setRuntimeError(null);
    void runtime.send({ projectId: target.data.project, agentId, sessionId: target.data.sessionId, commandId: crypto.randomUUID(), instruction })
      .catch((error: unknown) => setRuntimeError(runtimeErrorMessage(error)));
  };

  const cancelSession = (agentId: string) => {
    const target = nodes.find((node) => node.id === agentId);
    if (!target?.data.sessionId) return;
    setRuntimeError(null);
    void runtime.cancel({ projectId: target.data.project, agentId, sessionId: target.data.sessionId, commandId: crypto.randomUUID() })
      .catch((error: unknown) => setRuntimeError(runtimeErrorMessage(error)));
  };

  const resolveApproval = (agentId: string, approvalId: string, resolution: 'approved' | 'rejected') => {
    const target = nodes.find((node) => node.id === agentId);
    if (!target?.data.sessionId) return;
    setRuntimeError(null);
    void runtime.respondToApproval({ projectId: target.data.project, agentId, sessionId: target.data.sessionId, commandId: crypto.randomUUID(), approvalId, resolution })
      .then(() => setSelectedAction(null))
      .catch((error: unknown) => setRuntimeError(runtimeErrorMessage(error)));
  };

  const sendHandoff = (sourceId: string, targetId: string, summary: string) => {
    const source = nodes.find((node) => node.id === sourceId);
    const target = nodes.find((node) => node.id === targetId);
    if (!source || !target || source.data.project !== target.data.project || !summary) {
      return;
    }

    submitInstruction(sourceId, `Send handoff to ${target.data.name}: ${summary}`);
    submitInstruction(targetId, `Received handoff from ${source.data.name}: ${summary}`);
    setEdges((current) => {
      const connection: Connection = { source: sourceId, target: targetId, sourceHandle: null, targetHandle: null };
      if (validateRelationship(connection, 'handoff', nodes, current)) return current;
      return [...current, createRelationshipEdge(connection, { kind: 'handoff', summary, artifacts: '' }, crypto.randomUUID())];
    });
  };

  return (
    <div className={`app ${agent && inspectorState.docked ? 'has-docked-inspector' : ''}`}>
      <header className="top">
        <div className="brand">
          <Network size={22} /> Agentango <small>{localMode ? 'CONNECTED LOCAL · SIMULATOR' : 'DEMO'}</small>
        </div>
        <nav>
          {views.map((nextView) => (
            <button
              className={view === nextView ? 'active' : ''}
              key={nextView}
              onClick={() => {
                setView(nextView);
                setInspectorOpen(false);
                if (nextView !== 'Focus') setSelectedAction(null);
              }}
            >
              {nextView}
            </button>
          ))}
        </nav>
        <div className="right">
          <button
            className="primary"
            onClick={() => {
              openCreation(
                'toolbar',
                flow.screenToFlowPosition({
                  x: window.innerWidth / 2,
                  y: window.innerHeight / 2,
                }),
              );
            }}
          >
            <Plus size={17} /> New agent
          </button>
          <button aria-label="Settings" onClick={() => setSettings(true)}>
            <Settings size={20} />
          </button>
        </div>
      </header>
      <aside>
        <label>Projects</label>
        {['All projects', ...projects].map((projectName) => (
          <button
            key={projectName}
            className={projectName === project ? 'active' : ''}
            onClick={() => {
              setProject(projectName);
              setSelectedAction(null);
              setInspectorOpen(false);
            }}
          >
            <Folder size={16} />
            {projectName === 'All projects' ? projectName : projectLabels.get(projectName)}
          </button>
        ))}
        <label>Provider usage</label>
        <small>Not connected in demo</small>
      </aside>
      <main>
        {runtimeError && <div className="canvas-notice" role="alert">{runtimeError}<button aria-label="Dismiss runtime error" onClick={() => setRuntimeError(null)}><X size={14} /></button></div>}
        {relationshipNotice && <div className="canvas-notice" role="alert">{relationshipNotice}<button aria-label="Dismiss relationship warning" onClick={() => setRelationshipNotice(null)}><X size={14} /></button></div>}
        {view === 'Canvas' ? (
          <AgentCanvas
            agents={filteredNodes}
            edges={filteredEdges}
            theme={theme}
            defaultViewport={viewport ?? defaultViewport}
            onAgentPositionChange={(agentId, position) => {
              setNodes((current) =>
                current.map((node) =>
                  node.id === agentId ? { ...node, position } : node,
                ),
              );
            }}
            onEdgesChange={handleEdgesChange}
            onConnect={handleConnect}
            onAgentClick={openAgent}
            onEdgeClick={setEdgeInfo}
            onPaneClick={() => setMenu(null)}
            onPaneContextMenu={(contextMenu) => setMenu(contextMenu)}
            onViewportChange={setViewport}
          />
        ) : view === 'Focus' ? (
          <FocusView
            agents={filteredNodes}
            agent={focusAgent}
            highlightedActionId={selectedAction}
            session={focusAgent ? getInspectorSession(inspectorState, focusAgent.id) : undefined}
            onSelectAgent={(agentId) => {
              setSelected(agentId);
              setSelectedAction(null);
            }}
            onCreateAgent={() => openCreation('toolbar', flow.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 }))}
            onOpenInspector={() => setInspectorOpen(true)}
            onAction={dispatchInspector}
            onInstruction={submitInstruction}
            onCancel={cancelSession}
            onResolveApproval={resolveApproval}
          />
        ) : (
          <InboxView
            agents={filteredNodes}
            project={project}
            onOpenItem={(agentId, actionId) => {
              setSelected(agentId);
              setSelectedAction(actionId);
              setView('Focus');
              setInspectorOpen(false);
            }}
            onOpenCanvas={() => setView('Canvas')}
            onShowAllProjects={() => setProject('All projects')}
          />
        )}
      </main>
      {menu && !creating && (
        <CanvasContextMenu
          clientX={menu.clientX}
          clientY={menu.clientY}
          onClose={closeContextMenu}
          onCreate={() => openCreation('canvas', { x: menu.flowX, y: menu.flowY })}
        />
      )}
      {agent && !inspectorState.docked && (
        <div className="backdrop" onClick={closeInspector} />
      )}
      {agent && inspectorSession && (
        <AgentInspector
          agent={agent}
          peers={handoffPeers}
          docked={inspectorState.docked}
          session={inspectorSession}
          onAction={dispatchInspector}
          onClose={closeInspector}
          onInstruction={submitInstruction}
          onHandoff={sendHandoff}
        />
      )}
      {creating && (
        <AgentCreationDialog
          draft={creationDraft}
          projects={creationProjects}
          repositories={repositories}
          creationMode={creationMode}
          onChange={setCreationDraft}
          onCancel={closeCreation}
          onCreate={addAgent}
        />
      )}
      {pendingConnection && (() => {
        const source = nodes.find((node) => node.id === pendingConnection.source);
        const target = nodes.find((node) => node.id === pendingConnection.target);
        return source && target ? (
          <RelationshipDialog
            source={source}
            target={target}
            draft={relationshipDraft}
            error={relationshipError}
            onChange={(draft) => { setRelationshipDraft(draft); setRelationshipError(null); }}
            onCancel={() => { setPendingConnection(null); setRelationshipError(null); }}
            onCreate={createPendingRelationship}
          />
        ) : null;
      })()}
      {settings && (
        <div className="overlay">
          <section className="dialog" role="dialog" aria-label="Settings">
            <header>
              <strong>Settings</strong>
              <button aria-label="Close" onClick={() => setSettings(false)}>
                <X size={18} />
              </button>
            </header>
            <div className="body">
              <fieldset className="theme-setting">
                <legend>Appearance</legend>
                <div className="theme-options">
                  <button
                    type="button"
                    className={theme === 'dark' ? 'active' : ''}
                    aria-pressed={theme === 'dark'}
                    onClick={() => setTheme('dark')}
                  >
                    <Moon size={16} /> Dark
                  </button>
                  <button
                    type="button"
                    className={theme === 'light' ? 'active' : ''}
                    aria-pressed={theme === 'light'}
                    onClick={() => setTheme('light')}
                  >
                    <Sun size={16} /> Light
                  </button>
                </div>
              </fieldset>
              <label className="preference-toggle">
                <input
                  type="checkbox"
                  checked={sound}
                  onChange={(event) => setSound(event.target.checked)}
                />
                Notification sounds (preference only)
              </label>
              <p className="muted">Native notifications and provider usage are not connected.</p>
            </div>
          </section>
        </div>
      )}
      {edgeInfo && <RelationshipDetails edge={edgeInfo} agents={nodes} onClose={() => setEdgeInfo(null)} />}
    </div>
  );
}

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Agentango root element was not found.');

createRoot(rootElement).render(
  <ReactFlowProvider>
    <App />
  </ReactFlowProvider>,
);

function runtimeErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'The runtime could not complete the command.';
}

function nodeFromApi(agent: ApiAgent, bootstrap: ProjectBootstrap, position: XYPosition): AgentNode {
  const repository = bootstrap.repositories.find((item) => item.id === agent.repositoryId);
  const session = bootstrap.sessions.find((item) => item.agentId === agent.id);
  return {
    id: agent.id,
    type: 'agent',
    ariaRole: 'button',
    position,
    data: {
      name: agent.name,
      provider: 'Simulator',
      project: bootstrap.project.id,
      projectName: bootstrap.project.name,
      repository: repository?.name ?? 'No repository',
      repositoryId: repository?.id ?? null,
      status: session ? runtimeStatusToAgentStatus(session.status) : 'Idle',
      task: agent.definition.split('\n')[0] || 'No active task',
      definition: agent.definition,
      events: [],
      origin: session?.origin ?? 'unavailable',
      sessionId: session?.id,
    },
  };
}

function nodesFromBootstrap(bootstrap: ProjectBootstrap): AgentNode[] {
  const columns = 3;
  const base = bootstrap.agents.map((agent, index) => nodeFromApi(agent, bootstrap, {
    x: 180 + (index % columns) * 340,
    y: 180 + Math.floor(index / columns) * 260,
  }));
  return bootstrap.events.reduce(applyRuntimeEvent, base);
}

function runtimeStatusToAgentStatus(status: string): AgentNode['data']['status'] {
  if (status === 'waiting_for_approval' || status === 'failed' || status === 'disconnected') return 'Needs attention';
  if (status === 'waiting_for_input') return 'Waiting';
  if (status === 'cancelled' || status === 'completed') return 'Idle';
  return 'Working';
}
