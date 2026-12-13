import {
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type EdgeChangeset,
  type XYPosition,
} from '@xyflow/react';
import {
  Bot,
  ChevronDown,
  Folder,
  FolderPlus,
  Network,
  Plus,
  Settings,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

import '@xyflow/react/dist/style.css';
import './style.css';

import { AgentCanvas, type CanvasContextMenu as ContextMenu } from './canvas/AgentCanvas';
import { RelationshipDetails } from './canvas/RelationshipDetails';
import { defaultViewport, loadLocalCanvas, saveLocalCanvas } from './canvas/localStorage';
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
  emptyAgentDraft,
  type AgentDraft,
} from './agents/creation';
import type { QuestionReply } from './conversation/PendingQuestion';
import { FocusView } from './focus/FocusView';
import { selectFocusAgent } from './focus/selection';
import { getInboxItems } from './inbox/actions';
import { InboxView } from './inbox/InboxView';
import { Onboarding } from './onboarding/Onboarding';
import { AgentInspector } from './inspector/AgentInspector';
import {
  getInspectorSession,
  initialInspectorState,
  inspectorReducer,
} from './inspector/state';
import { playAttentionSound, unlockSound } from './notifications/sound';
import { useAttentionSound } from './notifications/useAttentionSound';
import { loadStoredValue } from './storage';
import { loadNavigationState, saveNavigationState } from './navigation/storage';
import { MenuButton, type MenuItem } from './menu/Menu';
import { ProjectCreationDialog, type ProjectDraft } from './projects/ProjectCreationDialog';
import { normalizeTheme, type Theme } from './theme';
import type { AgentEdge, AgentNode } from './types/canvas';
import { nodeFromApi, nodesFromBootstrap } from './runtime/bootstrap';
import { applyRuntimeEvent, applyStartedSession } from './runtime/projection';
import { ModelChanges } from './runtime/ModelChanges';
import { RemoteRuntimeAdapter } from './runtime/RemoteRuntimeAdapter';
import { needsNewSession } from './runtime/session';
import { AgentangoApi } from './api/client';
import type { ApiProvider, ProjectBootstrap } from './api/contracts';
import { SettingsDialog } from './settings/SettingsDialog';

const views = ['Inbox', 'Canvas', 'Focus'] as const;
type View = (typeof views)[number];
function App() {
  const initialNavigation = useMemo(() => loadNavigationState(), []);
  const [nodes, setNodes] = useState<AgentNode[]>([]);
  const [edges, setEdges] = useState<AgentEdge[]>([]);
  const [viewport, setViewport] = useState(defaultViewport);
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
  const [creatingProject, setCreatingProject] = useState(false);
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
  const [providers, setProviders] = useState<ApiProvider[]>([]);
  const [localLoaded, setLocalLoaded] = useState(false);
  const api = useMemo(() => new AgentangoApi(), []);
  const runtime = useMemo(() => new RemoteRuntimeAdapter(api, setRuntimeError), [api]);
  const flow = useReactFlow();
  const modelChanges = useMemo(() => new ModelChanges(), []);
  // Agents whose new session is still being created: the node does not have it yet.
  const startingAgents = useRef(new Set<string>());

  const selectedAgent = nodes.find((node) => node.id === selected);
  const agent = inspectorOpen ? selectedAgent : undefined;
  const inspectorSession = agent
    ? getInspectorSession(inspectorState, agent.id)
    : null;
  const projects = useMemo(() => localBootstraps.map((item) => item.project).sort((a, b) => a.name.localeCompare(b.name)), [localBootstraps]);
  const projectLabels = new Map(projects.map((item) => [item.id, item.name]));
  // Only the projects with agents have events, and the browser limits how many streams it opens.
  const streamedProjects = Array.from(new Set(nodes.map((node) => node.data.project))).sort();
  const projectSubscriptionKey = streamedProjects.join('\u0000');
  const creationProjects = localBootstraps.map((item) => ({
    name: item.project.name,
    repositories: item.repositories.map((repository) => repository.name),
  }));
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
  // From every project, so nothing is missed while another project is selected.
  const inboxItems = useMemo(() => getInboxItems(nodes), [nodes]);
  useAttentionSound(inboxItems, { enabled: sound, loaded: localLoaded });
  const focusAgent = selectFocusAgent(filteredNodes, selected);

  const loadLocalData = useCallback(async () => {
      const [availableProjects, availableProviders] = await Promise.all([api.projects(), api.providers()]);
      const bootstraps = await Promise.all(availableProjects.map((item) => api.bootstrap(item.id)));
      const loaded = bootstraps.flatMap(nodesFromBootstrap);
      const localCanvas = loadLocalCanvas(loaded);
      setLocalBootstraps(bootstraps);
      setProviders(availableProviders);
      setNodes(localCanvas.nodes);
      setEdges(localCanvas.edges);
      setViewport(localCanvas.viewport);
      setLocalLoaded(true);
      setProject((current) => current === 'All projects' || availableProjects.some((item) => item.id === current) ? current : 'All projects');
      for (const bootstrap of bootstraps) {
        runtime.setCursor(bootstrap.project.id, bootstrap.cursor);
      }
      setRuntimeError(null);
  }, [api, runtime]);

  useEffect(() => {
    let active = true;
    void loadLocalData().catch((error: unknown) => {
      if (active) setRuntimeError(runtimeErrorMessage(error));
    });
    return () => { active = false; };
  }, [loadLocalData]);

  useEffect(() => {
    if (!localLoaded || streamedProjects.length === 0) return;
    const unsubscribers = streamedProjects.map((projectId) =>
      runtime.subscribe(projectId, (event) => {
        setNodes((current) => applyRuntimeEvent(current, event));
      }),
    );
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, [projectSubscriptionKey, runtime]);

  useEffect(() => {
    if (localLoaded) saveLocalCanvas(nodes, edges, viewport);
  }, [edges, localLoaded, nodes, viewport]);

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
      project: projects.some((item) => item.id === project) ? project : 'All projects',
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
    const bootstrap = localBootstraps.find((item) => item.project.name === draft.project);
    const repository = bootstrap?.repositories.find((item) => item.name === draft.repository);
    if (!bootstrap || !repository) {
      setRuntimeError('Choose an existing local project and codebase.');
      return;
    }
    const position = creationPosition ?? flow.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    void api.createAgent(bootstrap.project.id, { repositoryId: repository.id, name: draft.name.trim(), provider: draft.provider, model: draft.model, reasoningEffort: draft.reasoningEffort, approvalMode: draft.approvalMode, definition: draft.instruction.trim() })
      .then(async (created) => {
        const node = nodeFromApi(created, bootstrap, position);
        setNodes((current) => [...current, node]);
        setCreating(false);
        setMenu(null);
        setCreationDraft(emptyAgentDraft);
        setCreationPosition(null);
        // Stay in the project on screen when the agent belongs to it.
        setProject((current) => current === bootstrap.project.id ? current : 'All projects');
        openAgent(created.id);
        startingAgents.current.add(created.id);
        const session = await runtime.start({ projectId: bootstrap.project.id, agentId: created.id, provider: created.provider, instruction: draft.instruction.trim() })
          .finally(() => startingAgents.current.delete(created.id));
        setNodes((current) => current.map((candidate) => candidate.id === created.id ? { ...candidate, data: applyStartedSession(candidate.data, session, candidate.data.task) } : candidate));
      }).catch((error: unknown) => setRuntimeError(runtimeErrorMessage(error)));
  };

  const openCreation = (mode: 'toolbar' | 'canvas', position: XYPosition, projectId = project) => {
    const initialProject = localBootstraps.find((item) => item.project.id === projectId) ?? localBootstraps[0];
    setCreationDraft({
      ...emptyAgentDraft,
      project: initialProject?.project.name ?? '',
      repository: initialProject?.repositories[0]?.name ?? '',
      provider: (providers.find((provider) => provider.available && provider.authenticated)?.name ?? 'Claude Code') as AgentDraft['provider'],
    });
    setCreationMode(mode);
    setCreationPosition(position);
    setMenu(null);
    setCreating(true);
  };

  const createAgentInView = () => openCreation('toolbar', flow.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 }));

  const closeProjectCreation = useCallback(() => setCreatingProject(false), []);

  const addProject = async (draft: ProjectDraft) => {
    const created = await api.createProject(draft);
    let bootstrap: ProjectBootstrap;
    try {
      bootstrap = await api.bootstrap(created.id);
    } catch {
      // It already exists, so trying again from the dialog would only say that the name is taken.
      setCreatingProject(false);
      setRuntimeError('The project was created, but it could not be loaded. Reload the page to see it.');
      return;
    }
    runtime.setCursor(created.id, bootstrap.cursor);
    setLocalBootstraps((current) => [...current, bootstrap]);
    setProject(created.id);
    setSelectedAction(null);
    setInspectorOpen(false);
    setView('Canvas');
    setCreatingProject(false);
  };

  const creationItems = (onCreateAgent: () => void): MenuItem[] => [
    { label: 'New agent', icon: Bot, onSelect: onCreateAgent },
    { label: 'New project', icon: FolderPlus, onSelect: () => setCreatingProject(true) },
  ];

  const closeCreation = useCallback(() => {
    setCreating(false);
    setCreationPosition(null);
  }, []);

  const changeSound = (enabled: boolean) => {
    setSound(enabled);
    if (!enabled) return;
    unlockSound();
    playAttentionSound();
  };

  const closeContextMenu = useCallback(() => setMenu(null), []);
  const closeInspector = useCallback(() => setInspectorOpen(false), []);
  const closeRelationship = useCallback(() => setEdgeInfo(null), []);
  const cancelRelationship = useCallback(() => {
    setPendingConnection(null);
    setRelationshipError(null);
  }, []);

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

  const deleteRelationship = (edgeId: string) => {
    setEdges((current) => current.filter((edge) => edge.id !== edgeId));
    setEdgeInfo(null);
  };

  const handleEdgesChange = (changes: EdgeChangeset<AgentEdge>) => {
    setEdges((current) => changes.applyTo(current));
  };

  const modelsOf = (node: AgentNode) => providers.find((provider) => provider.name === node.data.provider)?.configuration.models ?? [];

  const changeModel = (agentId: string, model: string) => {
    const target = nodes.find((node) => node.id === agentId);
    if (!target) return;
    const showModel = (value: string | undefined) => setNodes((current) => current.map((node) => node.id === agentId
      ? { ...node, data: { ...node.data, model: value } }
      : node));
    setRuntimeError(null);
    showModel(model);
    void modelChanges.save({
      agentId,
      current: target.data.model,
      model,
      request: () => api.changeAgentModel(target.data.project, agentId, model),
      onRevert: showModel,
    }).catch((error: unknown) => setRuntimeError(runtimeErrorMessage(error)));
  };

  const submitInstruction = (agentId: string, instruction: string) => {
    const target = nodes.find((node) => node.id === agentId);
    if (!target || !instruction) return;
    setRuntimeError(null);
    const handleRejection = (error: unknown) => {
      setRuntimeError(runtimeErrorMessage(error));
      dispatchInspector({ type: 'restore-instruction', agentId, value: instruction });
    };
    const modelSaved = modelChanges.settled(agentId);
    if (needsNewSession(target.data)) {
      if (startingAgents.current.has(agentId)) {
        // Later, because the composer clears the draft right after this.
        queueMicrotask(() => handleRejection(new Error('This agent is still starting. Send the message again in a moment.')));
        return;
      }
      startingAgents.current.add(agentId);
      void modelSaved.then(() => runtime.start({ projectId: target.data.project, agentId, provider: target.data.provider, instruction }))
        .then((session) => setNodes((current) => current.map((candidate) => candidate.id === agentId ? {
          ...candidate,
          data: applyStartedSession(candidate.data, session, instruction),
        } : candidate)))
        .catch(handleRejection)
        .finally(() => startingAgents.current.delete(agentId));
      return;
    }
    void modelSaved.then(() => runtime.send({ projectId: target.data.project, agentId, sessionId: target.data.sessionId!, commandId: crypto.randomUUID(), instruction }))
      .catch(handleRejection);
  };

  const stopAgent = (agentId: string) => {
    const target = nodes.find((node) => node.id === agentId);
    if (!target?.data.sessionId) return;
    setRuntimeError(null);
    void runtime.stop({ projectId: target.data.project, sessionId: target.data.sessionId })
      .catch((error: unknown) => setRuntimeError(runtimeErrorMessage(error)));
  };

  const closeConversation = (agentId: string) => {
    const target = nodes.find((node) => node.id === agentId);
    if (!target?.data.sessionId) return;
    setRuntimeError(null);
    void runtime.cancel({ projectId: target.data.project, agentId, sessionId: target.data.sessionId, commandId: crypto.randomUUID() })
      .catch((error: unknown) => setRuntimeError(runtimeErrorMessage(error)));
  };

  const removeAgentFromView = (agentId: string) => {
    setNodes((current) => current.filter((node) => node.id !== agentId));
    setEdges((current) => current.filter((edge) => edge.source !== agentId && edge.target !== agentId));
    setSelected((current) => current === agentId ? null : current);
    setSelectedAction(null);
    setInspectorOpen(false);
  };

  const archiveAgent = (agentId: string) => {
    const target = nodes.find((node) => node.id === agentId);
    if (!target) return;
    setRuntimeError(null);
    void api.archiveAgent(target.data.project, agentId)
      .then(() => removeAgentFromView(agentId))
      .catch((error: unknown) => setRuntimeError(runtimeErrorMessage(error)));
  };

  const deleteAgent = (agentId: string) => {
    const target = nodes.find((node) => node.id === agentId);
    if (!target || !window.confirm(`Delete ${target.data.name} and all of its history permanently? This cannot be undone.`)) return;
    setRuntimeError(null);
    void api.deleteAgent(target.data.project, agentId)
      .then(() => removeAgentFromView(agentId))
      .catch((error: unknown) => setRuntimeError(runtimeErrorMessage(error)));
  };

  const resolveQuestion = async (agentId: string, questionId: string, reply: QuestionReply): Promise<boolean> => {
    const target = nodes.find((node) => node.id === agentId);
    if (!target?.data.sessionId) return false;
    setRuntimeError(null);
    try {
      await runtime.respondToQuestion({ projectId: target.data.project, agentId, sessionId: target.data.sessionId, commandId: crypto.randomUUID(), questionId, ...reply });
      setSelectedAction(null);
      return true;
    } catch (error: unknown) {
      setRuntimeError(runtimeErrorMessage(error));
      return false;
    }
  };

  const resolveApproval = (agentId: string, approvalId: string, resolution: 'approved' | 'rejected') => {
    const target = nodes.find((node) => node.id === agentId);
    if (!target?.data.sessionId) return;
    setRuntimeError(null);
    void runtime.respondToApproval({ projectId: target.data.project, agentId, sessionId: target.data.sessionId, commandId: crypto.randomUUID(), approvalId, resolution })
      .then(() => setSelectedAction(null))
      .catch((error: unknown) => setRuntimeError(runtimeErrorMessage(error)));
  };

  return (
    <div className={`app ${agent && inspectorState.docked ? 'has-docked-inspector' : ''}`}>
      <header className="top">
        <div className="brand"><Network size={22} /> Agentango</div>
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
              {nextView === 'Inbox' && inboxItems.length > 0 && (
                <span className="nav-badge">{inboxItems.length > 99 ? '99+' : inboxItems.length}<span className="sr-only"> pending</span></span>
              )}
            </button>
          ))}
        </nav>
        <div className="right">
          {/* The first project comes with its first agent, from the onboarding. */}
          {localBootstraps.length > 0 && (
            <MenuButton className="primary" label="Create" items={creationItems(createAgentInView)}>
              <Plus size={17} aria-hidden="true" /> New <ChevronDown size={15} aria-hidden="true" />
            </MenuButton>
          )}
          <button aria-label="Settings" onClick={() => setSettings(true)}>
            <Settings size={20} />
          </button>
        </div>
      </header>
      <aside>
        <div className="aside-heading">
          <label>Projects</label>
          {localBootstraps.length > 0 && <button type="button" aria-label="New project" title="New project" onClick={() => setCreatingProject(true)}><Plus size={15} /></button>}
        </div>
        {['All projects', ...projects.map((item) => item.id)].map((projectName) => (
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
      </aside>
      <main>
        {runtimeError && <div className="canvas-notice" role="alert">{runtimeError}<button aria-label="Dismiss runtime error" onClick={() => setRuntimeError(null)}><X size={14} /></button></div>}
        {relationshipNotice && <div className="canvas-notice" role="alert">{relationshipNotice}<button aria-label="Dismiss relationship warning" onClick={() => setRelationshipNotice(null)}><X size={14} /></button></div>}
        {localLoaded && localBootstraps.length === 0 ? (
          <Onboarding api={api} onComplete={loadLocalData} />
        ) : view === 'Canvas' ? (
          <AgentCanvas
            // XYFlow reads defaultViewport only when it mounts, and the stored one arrives later.
            key={localLoaded ? 'loaded' : 'loading'}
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
          >
            {localLoaded && filteredNodes.length === 0 && (
              <div className="canvas-empty">
                <h1>{projectLabels.has(project) ? `${projectLabels.get(project)} has no agents yet` : 'No agents yet'}</h1>
                <p>Create one and give it a first task.</p>
                <button className="primary" onClick={createAgentInView}><Plus size={16} aria-hidden="true" /> New agent</button>
              </div>
            )}
          </AgentCanvas>
        ) : view === 'Focus' ? (
          <FocusView
            agent={focusAgent}
            highlightedActionId={selectedAction}
            models={focusAgent ? modelsOf(focusAgent) : []}
            session={focusAgent ? getInspectorSession(inspectorState, focusAgent.id) : undefined}
            onCreateAgent={createAgentInView}
            onAction={dispatchInspector}
            onInstruction={submitInstruction}
            onModelChange={changeModel}
            onStop={stopAgent}
            onNewConversation={closeConversation}
            onArchive={archiveAgent}
            onDelete={deleteAgent}
            onResolveApproval={resolveApproval}
            onResolveQuestion={resolveQuestion}
          />
        ) : (
          <InboxView
            agents={filteredNodes}
            projectName={project === 'All projects' ? null : projectLabels.get(project) ?? project}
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
      {menu && !creating && localBootstraps.length > 0 && (
        <CanvasContextMenu
          // A new one for each place, so it takes the focus again.
          key={`${menu.clientX}-${menu.clientY}`}
          clientX={menu.clientX}
          clientY={menu.clientY}
          onClose={closeContextMenu}
          items={creationItems(() => openCreation('canvas', { x: menu.flowX, y: menu.flowY }, menu.projectId))}
        />
      )}
      {agent && !inspectorState.docked && (
        <div className="backdrop" onClick={closeInspector} />
      )}
      {agent && inspectorSession && (
        <AgentInspector
          agent={agent}
          docked={inspectorState.docked}
          models={modelsOf(agent)}
          session={inspectorSession}
          onAction={dispatchInspector}
          onClose={closeInspector}
          onInstruction={submitInstruction}
          onModelChange={changeModel}
          onStop={stopAgent}
          onNewConversation={closeConversation}
          onArchive={archiveAgent}
          onDelete={deleteAgent}
          onResolveApproval={resolveApproval}
          onResolveQuestion={resolveQuestion}
          onOpenFocus={() => {
            setSelected(agent.id);
            setSelectedAction(null);
            setView('Focus');
            setInspectorOpen(false);
          }}
        />
      )}
      {creating && (
        <AgentCreationDialog
          draft={creationDraft}
          projects={creationProjects}
          creationMode={creationMode}
          providers={providers.map((provider) => ({ name: provider.name as AgentDraft['provider'], available: provider.available && provider.authenticated, reason: provider.reason, configuration: provider.configuration }))}
          onChange={setCreationDraft}
          onCancel={closeCreation}
          onCreate={addAgent}
        />
      )}
      {creatingProject && (
        <ProjectCreationDialog
          existingProjects={projects}
          onCreate={addProject}
          onCancel={closeProjectCreation}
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
            onCancel={cancelRelationship}
            onCreate={createPendingRelationship}
          />
        ) : null;
      })()}
      {settings && <SettingsDialog theme={theme} sound={sound} onThemeChange={setTheme} onSoundChange={changeSound} onClose={() => setSettings(false)} />}
      {edgeInfo && <RelationshipDetails edge={edgeInfo} agents={nodes} onDelete={() => deleteRelationship(edgeInfo.id)} onClose={closeRelationship} />}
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
