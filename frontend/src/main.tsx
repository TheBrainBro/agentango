import {
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type EdgeChangeset,
  type XYPosition,
} from '@xyflow/react';
import {
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  Bot,
  ChevronDown,
  BookmarkPlus,
  FolderPlus,
  LayoutTemplate,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

import '@fontsource-variable/inter';
import '@xyflow/react/dist/style.css';
import './style.css';

import { AboutDialog } from './about/AboutDialog';
import { AgentCanvas, type CanvasContextMenu as ContextMenu } from './canvas/AgentCanvas';
import { alignAgents, distributeAgents } from './canvas/arrange';
import { LastingRelationshipDetails } from './canvas/LastingRelationshipDetails';
import { RelationshipDetails } from './canvas/RelationshipDetails';
import { SaveTemplateDialog } from './templates/SaveTemplateDialog';
import { TemplateDialog } from './templates/TemplateDialog';
import { cameraOn, freePlace, groupBounds } from './templates/group';
import { loadLocalCanvas, saveLocalCanvas, type CanvasViewports } from './canvas/localStorage';
import { RelationshipDialog } from './canvas/RelationshipDialog';
import { useSnapToGrid } from './canvas/useSnapToGrid';
import {
  afterRelationshipCreated,
  canCycle,
  canRepeat,
  createRelationshipEdge,
  emptyRelationshipDraft,
  validateRelationship,
  type RelationshipDraft,
} from './canvas/relationship';
import { CoordinationDialog } from './coordination/CoordinationDialog';
import { keepBackspaceFromGoingBack } from './keyboard/backspace';
import { openLinksInBrowser } from './desktop/links';
import { useIsland } from './desktop/island';
import { useMenuBar } from './desktop/menuBar';
import { inDesktopApp } from './notifications/desktop';
import { applyItemEvent, involves, cycleState, itemEdges, itemsOfRelationship, mergeItem, parseArtifacts, relationshipEdges, showItemAction, takeBackItemAction } from './coordination/items';
import { useWaiting, waitingFor } from './coordination/waiting';
import type { CoordinationItem, ItemAction, Relationship } from './types/coordination';
import { Dancer } from './brand/Dancer';
import { Logo } from './brand/Logo';
import { AgentCreationDialog } from './agents/AgentCreationDialog';
import { CanvasContextMenu } from './agents/CanvasContextMenu';
import {
  emptyAgentDraft,
  startFirstTask,
  type AgentDraft,
} from './agents/creation';
import type { QueuedMessageAction } from './conversation/AgentConversation';
import type { QuestionReply } from './conversation/PendingQuestion';
import { sentFiles } from './conversation/attachments';
import { FocusView } from './focus/FocusView';
import { selectFocusAgent } from './focus/selection';
import { getInboxItems } from './inbox/actions';
import { InboxView } from './inbox/InboxView';
import { applyPromotionEvent, mergePromotion, promotionActionId } from './promotions/state';
import { UsageView } from './usage/UsageView';
import { Onboarding } from './onboarding/Onboarding';
import { isClearCommand } from './conversation/commands';
import { AgentInspector } from './inspector/AgentInspector';
import {
  getInspectorSession,
  initialInspectorState,
  inspectorReducer,
} from './inspector/state';
import { loadPreferences, savePreferences } from './notifications/preferences';
import { useAttentionSound } from './notifications/useAttentionSound';
import { useDesktopNotifications } from './notifications/useDesktopNotifications';
import { loadStoredValue } from './storage';
import { loadNavigationState, saveNavigationState } from './navigation/storage';
import { MenuButton, type MenuItem } from './menu/Menu';
import { KnowledgeDialog } from './knowledge/KnowledgeDialog';
import { ProjectDialog, ProjectEditDialog, type ProjectDraft } from './projects/ProjectDialog';
import { summarizeActivity } from './projects/activity';
import { ALL_PROJECTS, ProjectList } from './projects/ProjectList';
import { loadProjectOrder, saveProjectOrder, sortProjects } from './projects/order';
import { normalizeTheme, type Theme } from './theme';
import type { AgentAction, AgentEdge, AgentNode, AgentWorkspace, TimelineEntry } from './types/canvas';
import { nodeFromApi, nodesFromBootstrap } from './runtime/bootstrap';
import { addSendingMessage, applyReopenedSession, applyRuntimeEvent, applyStartedSession, dropSendingMessage, markApplying, markMessageUnconfirmed, removeAction, settleAction, showSessionStatus, UNCONFIRMED_AFTER_MS } from './runtime/projection';
import { askAgain, isRefusal, sendWasRefused, settle, UNCERTAIN_ANSWER_MESSAGE, UNCERTAIN_CHANGE_MESSAGE, UNCERTAIN_SEND_MESSAGE } from './runtime/sending';
import { agentRemains, putBack, removedAgent, type RemovedAgent } from './agents/removal';
import { useMissingHistory } from './runtime/useMissingHistory';
import { PreferenceChanges } from './runtime/PreferenceChanges';
import { SessionClosings } from './runtime/closings';
import { isReady, selectedAfterCheck } from './agents/providers';
import { useProviders } from './agents/useProviders';
import { findModel, newAgentPreferences, preferencesOf, withModel, type AgentPreferences } from './preferences/preferences';
import { loadDefaultApprovals, useDefaultApprovals } from './preferences/useDefaultApprovals';
import type { RuntimeStatus } from './runtime/contract';
import { RemoteRuntimeAdapter } from './runtime/RemoteRuntimeAdapter';
import { messageSummary } from './runtime/presentation';
import { isBusy, isSessionEnded, needsNewSession } from './runtime/session';
import { AgentangoApi } from './api/client';
import type { AgentGroup, ApiProvider, ProjectBootstrap, Promotion, RelationshipChange, TaskSettings } from './api/contracts';
import { createTimingReporter } from './api/timing';
import { useAgentWorkspace } from './workspace/useAgentWorkspace';
import { useRepositoryWorktrees } from './workspace/useRepositoryWorktrees';
import { keptWorktree } from './workspace/text';
import { DeleteAgentDialog } from './agents/DeleteAgentDialog';
import { ConfirmDialog } from './dialogs/ConfirmDialog';
import { AppMenu } from './settings/AppMenu';
import { SettingsDialog, type SettingsPage } from './settings/SettingsDialog';
import { Tour } from './tour/Tour';
import { tourSteps } from './tour/steps';
import { useTour } from './tour/useTour';

const views = ['Inbox', 'Canvas', 'Focus', 'Usage'] as const;
type View = (typeof views)[number];
function App() {
  const initialNavigation = useMemo(() => loadNavigationState(), []);
  const [nodes, setNodes] = useState<AgentNode[]>([]);
  const [edges, setEdges] = useState<AgentEdge[]>([]);
  const [items, setItems] = useState<CoordinationItem[]>([]);
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [relationships, setRelationships] = useState<Relationship[]>([]);
  const [viewports, setViewports] = useState<CanvasViewports>({});
  const [selected, setSelected] = useState<string | null>(initialNavigation.selectedAgentId);
  const [selectedAction, setSelectedAction] = useState<string | null>(initialNavigation.selectedActionId);
  const [view, setView] = useState<View>(initialNavigation.view);
  // Grows when a project reports usage or a limit, so the Usage view reads it again.
  const [usageRevision, setUsageRevision] = useState(0);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorState, dispatchInspector] = useReducer(
    inspectorReducer,
    initialInspectorState,
  );
  const [project, setProject] = useState(initialNavigation.project);
  const [menu, setMenu] = useState<ContextMenu | null>(null);
  const [creating, setCreating] = useState(false);
  const [creatingProject, setCreatingProject] = useState(false);
  const [editingProject, setEditingProject] = useState<string | null>(null);
  const [knowledgeProject, setKnowledgeProject] = useState<string | null>(null);
  const [knowledgeRevision, setKnowledgeRevision] = useState(0);
  const [projectOrder, setProjectOrder] = useState(loadProjectOrder);
  const [creationDraft, setCreationDraft] = useState<AgentDraft>(emptyAgentDraft);
  const [creationPosition, setCreationPosition] = useState<XYPosition | null>(null);
  const [creationMode, setCreationMode] = useState<'toolbar' | 'canvas' | 'connection'>('toolbar');
  /** The agent whose connection was dropped on empty canvas, to connect it to the one being created. */
  const [connectingFrom, setConnectingFrom] = useState<string | null>(null);
  /** Where the group of a template goes. Without a position, where there is place. */
  const [templating, setTemplating] = useState<{ projectId: string; position: XYPosition | null } | null>(null);
  const [submittingTemplate, setSubmittingTemplate] = useState(false);
  const [templateError, setTemplateError] = useState<string | null>(null);
  /** The agents that are being saved as a template. */
  const [savingTemplate, setSavingTemplate] = useState<string[] | null>(null);
  const [settings, setSettings] = useState<SettingsPage | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [notifications, setNotifications] = useState(() => loadPreferences());
  const [theme, setTheme] = useState<Theme>(() =>
    normalizeTheme(loadStoredValue<unknown>('agentango.theme', 'dark')),
  );
  const [snap, setSnap] = useSnapToGrid();
  const [defaultApprovals, setDefaultApprovals] = useDefaultApprovals();
  const [edgeInfo, setEdgeInfo] = useState<AgentEdge | null>(null);
  const [pendingConnection, setPendingConnection] = useState<Connection | null>(null);
  const [relationshipDraft, setRelationshipDraft] = useState<RelationshipDraft>(emptyRelationshipDraft);
  const [relationshipError, setRelationshipError] = useState<string | null>(null);
  const [relationshipNotice, setRelationshipNotice] = useState<string | null>(null);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [deletingAgent, setDeletingAgent] = useState<string | null>(null);
  const [deletingProject, setDeletingProject] = useState<{ id: string; kept: string[] } | null>(null);
  const [creationError, setCreationError] = useState<string | null>(null);
  const [submittingAgent, setSubmittingAgent] = useState(false);
  const [providersError, setProvidersError] = useState<string | null>(null);
  const [localBootstraps, setLocalBootstraps] = useState<ProjectBootstrap[]>([]);
  const [localLoaded, setLocalLoaded] = useState(false);
  const api = useMemo(() => new AgentangoApi(), []);
  const runtime = useMemo(() => new RemoteRuntimeAdapter(api, setRuntimeError), [api]);
  const flow = useReactFlow();
  const preferenceChanges = useMemo(() => new PreferenceChanges<AgentPreferences>(), []);
  const closings = useMemo(() => new SessionClosings(UNCONFIRMED_AFTER_MS), []);
  // Agents whose new session is still being created: the node does not have it yet.
  const startingAgents = useRef(new Set<string>());
  // The connection whose dialog is open now, for a send that the backend refuses later.
  const openConnection = useRef<Connection | null>(null);
  useEffect(() => { openConnection.current = pendingConnection; }, [pendingConnection]);
  const creatingAgent = useRef(false);

  // New agent can be open since before the providers were known.
  const updateDraftProvider = useCallback((usable: string[], after: ApiProvider[]) => {
    setProvidersError(null);
    setCreationDraft((current) => {
      const provider = selectedAfterCheck(current.provider, usable, after) as AgentDraft['provider'];
      const models = after.find((item) => item.name === provider)?.configuration.models ?? [];
      if (provider !== current.provider) return { ...current, provider, ...newAgentPreferences(models, loadDefaultApprovals()) };
      // The default was chosen before knowing whether the model has it.
      return { ...current, approvalMode: withModel(current, models, current.model).approvalMode };
    });
  }, []);
  const showHistoryError = useCallback((error: unknown) => setRuntimeError(runtimeErrorMessage(error)), []);
  const showProvidersError = useCallback((error: unknown) => setProvidersError(runtimeErrorMessage(error)), []);
  // On its own, because asking the providers for their models takes longer than the projects.
  const { providers, checkProviders } = useProviders(api, { choosing: creating, onChecked: updateDraftProvider, onError: showProvidersError });

  const onboarding = localLoaded && localBootstraps.length === 0;
  // The onboarding checks the providers itself, and shows its own error.
  const notice = runtimeError ?? (onboarding ? null : providersError);
  // After the setup of new users, and on the first visit of everyone else.
  const tour = useTour(localLoaded && !onboarding);

  const agentToDelete = nodes.find((node) => node.id === deletingAgent);
  const selectedAgent = nodes.find((node) => node.id === selected);
  const agent = inspectorOpen ? selectedAgent : undefined;
  const inspectorSession = agent
    ? getInspectorSession(inspectorState, agent.id)
    : null;
  const projects = useMemo(() => sortProjects(localBootstraps.map((item) => item.project), projectOrder), [localBootstraps, projectOrder]);
  const busyProjects = new Set(nodes.filter((node) => isBusy(node.data)).map((node) => node.data.project));
  const projectActivity = summarizeActivity(nodes.map((node) => node.data));
  const editedProject = localBootstraps.find((item) => item.project.id === editingProject);
  const projectLabels = new Map(projects.map((item) => [item.id, item.name]));
  const projectIcons = useMemo(() => new Map(projects.map((item) => [item.id, item.iconUpdatedAt])), [projects]);
  // One stream for all of them, opened again when a project is created or deleted.
  const streamedProjects = localBootstraps.map((item) => item.project.id).sort();
  const projectSubscriptionKey = streamedProjects.join('\u0000');
  const creationProjects = projects.map((item) => ({
    name: item.name,
    repositories: localBootstraps.find((bootstrap) => bootstrap.project.id === item.id)?.repositories.map((repository) => repository.name) ?? [],
  }));
  const creationRepository = creating
    ? localBootstraps.find((item) => item.project.name === creationDraft.project)?.repositories.find((item) => item.name === creationDraft.repository)
    : undefined;
  const worktrees = useRepositoryWorktrees(api, creationRepository);
  const sharedWith = nodes.filter((node) => node.data.repositoryId === creationRepository?.id && node.data.workspace?.mode === 'folder').map((node) => node.data.name);
  const modelsOf = useCallback((node: AgentNode) => providers.find((provider) => provider.name === node.data.provider)?.configuration.models ?? [], [providers]);
  const filteredNodes = useMemo(
    () =>
      project === ALL_PROJECTS
        ? nodes
        : nodes.filter((node) => node.data.project === project),
    [nodes, project],
  );
  const waiting = useWaiting(api, nodes, items, relationships);
  const canvasNodes = useMemo(() => {
    const names = new Map(nodes.map((node) => [node.id, { name: node.data.name }]));
    return filteredNodes.map((node) => {
      const modelName = node.data.model ? findModel(modelsOf(node), node.data.model).name : undefined;
      const waits = waitingFor(waiting, node.id, names);
      if (!modelName && waits.length === 0) return node;
      return { ...node, data: { ...node.data, ...(modelName && { modelName }), ...(waits.length > 0 && { waitingFor: waits }) } };
    });
  }, [filteredNodes, modelsOf, nodes, waiting]);
  const filteredEdges = useMemo(() => {
    const visibleIds = new Set(filteredNodes.map((node) => node.id));
    return [...edges, ...relationshipEdges(relationships, items), ...itemEdges(items)].filter(
      (edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target),
    );
  }, [edges, filteredNodes, items, relationships]);
  const agentSummaries = useMemo(() => new Map(nodes.map((node) => [node.id, { name: node.data.name, busy: isBusy(node.data) }])), [nodes]);
  // From every project, so nothing is missed while another project is selected.
  const inboxItems = useMemo(() => getInboxItems(nodes, items, promotions), [items, nodes, promotions]);
  useAttentionSound(inboxItems, { preferences: notifications, loaded: localLoaded });
  useDesktopNotifications(inboxItems, { preferences: notifications, loaded: localLoaded });
  const focusAgent = selectFocusAgent(filteredNodes, selected);

  const showWorkspace = useCallback((agentId: string, workspace: AgentWorkspace) => {
    setNodes((current) => current.map((node) => node.id === agentId ? { ...node, data: { ...node.data, workspace } } : node));
  }, []);
  // Git moved the worktree of an agent: whatever agent is open asks again.
  const [workspaceRevision, setWorkspaceRevision] = useState(0);
  useAgentWorkspace(api, agent ?? (view === 'Focus' ? focusAgent : undefined), showWorkspace, workspaceRevision);

  useMissingHistory(api, nodes, setNodes, showHistoryError);

  const loadLocalData = useCallback(async () => {
      const availableProjects = await api.projects();
      const bootstraps = await Promise.all(availableProjects.map((item) => api.bootstrap(item.id)));
      const loaded = bootstraps.flatMap(nodesFromBootstrap);
      const localCanvas = loadLocalCanvas(loaded);
      setLocalBootstraps(bootstraps);
      setNodes(localCanvas.nodes);
      setEdges(localCanvas.edges);
      setItems(bootstraps.flatMap((bootstrap) => bootstrap.coordination));
      setPromotions(bootstraps.flatMap((bootstrap) => bootstrap.promotions ?? []));
      setRelationships(bootstraps.flatMap((bootstrap) => bootstrap.relationships ?? []));
      setViewports(localCanvas.viewports);
      setLocalLoaded(true);
      setProject((current) => current === ALL_PROJECTS || availableProjects.some((item) => item.id === current) ? current : ALL_PROJECTS);
      for (const bootstrap of bootstraps) {
        runtime.setCursor(bootstrap.project.id, bootstrap.cursor);
      }
  }, [api, runtime]);

  useEffect(() => {
    let active = true;
    void loadLocalData().catch((error: unknown) => {
      if (active) setRuntimeError(runtimeErrorMessage(error));
    });
    return () => { active = false; };
  }, [loadLocalData]);

  // The tour walks over the canvas, so it starts there, with nothing open on top.
  useEffect(() => {
    if (!tour.open) return;
    setView('Canvas');
    setInspectorOpen(false);
    setSettings(null);
    setAboutOpen(false);
    setMenu(null);
  }, [tour.open]);

  const completeOnboarding = async () => {
    setRuntimeError(null);
    void checkProviders();
    await loadLocalData();
  };

  useEffect(() => {
    if (!localLoaded || streamedProjects.length === 0) return;
    const measure = createTimingReporter((samples) => api.reportTiming(samples));
    return runtime.subscribe(streamedProjects, (event) => {
      measure(event);
      closings.follow(event);
      setNodes((current) => applyRuntimeEvent(current, event));
      setItems((current) => applyItemEvent(current, event));
      setPromotions((current) => applyPromotionEvent(current, event));
      if (event.type === 'usage.reported' || event.type === 'rate_limit.reported') setUsageRevision((value) => value + 1);
      if (event.type === 'workspace.changed') setWorkspaceRevision((value) => value + 1);
      if (event.type.startsWith('knowledge.')) setKnowledgeRevision((value) => value + 1);
    });
  }, [closings, projectSubscriptionKey, runtime]);

  useEffect(() => {
    if (localLoaded) saveLocalCanvas(nodes, edges, viewports);
  }, [edges, localLoaded, nodes, viewports]);

  useEffect(() => {
    savePreferences(notifications);
  }, [notifications]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('agentango.theme', JSON.stringify(theme));
  }, [theme]);

  useEffect(() => {
    saveNavigationState({
      version: 1,
      view,
      project: projects.some((item) => item.id === project) ? project : ALL_PROJECTS,
      selectedAgentId: selected,
      selectedActionId: selectedAction,
    });
  }, [project, projects, selected, selectedAction, view]);

  useEffect(() => {
    if (view === 'Focus' && focusAgent && focusAgent.id !== selected) {
      setSelected(focusAgent.id);
    }
  }, [focusAgent, selected, view]);

  // Deleting a project takes a while, and the user can open another agent in the meantime.
  useEffect(() => {
    if (inspectorOpen && !selectedAgent) setInspectorOpen(false);
  }, [inspectorOpen, selectedAgent]);

  const showPromotion = useCallback((promotion: Promotion) => setPromotions((current) => mergePromotion(current, promotion)), []);

  const openAgent = (id: string) => {
    setSelected(id);
    setSelectedAction(null);
    setInspectorOpen(true);
  };

  const openInboxItem = (agentId: string, actionId: string) => {
    setSelected(agentId);
    if (items.some((item) => item.id === actionId)) {
      setSelectedAction(null);
      dispatchInspector({ type: 'set-tab', agentId, tab: 'Handoff' });
      setInspectorOpen(true);
      return;
    }
    if (promotions.some((promotion) => promotionActionId(promotion) === actionId)) {
      setSelectedAction(null);
      dispatchInspector({ type: 'set-tab', agentId, tab: 'Promotions' });
      setInspectorOpen(true);
      return;
    }
    setSelectedAction(actionId);
    setView('Focus');
    setInspectorOpen(false);
  };
  useMenuBar(inboxItems, projects, {
    loaded: localLoaded,
    onOpen: ({ agentId, actionId }) => {
      // The agent may belong to a project that the list does not show now.
      const agentProject = nodes.find((node) => node.id === agentId)?.data.project;
      if (agentProject) setProject((current) => current === ALL_PROJECTS || current === agentProject ? current : agentProject);
      if (actionId) {
        openInboxItem(agentId, actionId);
        return;
      }
      // From the island, an agent that works: its conversation.
      setSelected(agentId);
      setSelectedAction(null);
      setView('Focus');
      setInspectorOpen(false);
    },
  });
  useIsland(notifications.island, nodes, inboxItems, projects, localLoaded);

  const addAgent = (draft: AgentDraft) => {
    const bootstrap = localBootstraps.find((item) => item.project.name === draft.project);
    const repository = bootstrap?.repositories.find((item) => item.name === draft.repository);
    if (!bootstrap || !repository) {
      setCreationError('Choose an existing local project and codebase.');
      return;
    }
    // Holding the keys that submit the dialog, or a second click, must not create it twice.
    if (creatingAgent.current) return;
    creatingAgent.current = true;
    setCreationError(null);
    setSubmittingAgent(true);
    // Without an answer yet, the backend says if there cannot be a worktree.
    const ownWorktree = draft.ownWorktree && worktrees?.available !== false;
    const position = creationPosition ?? flow.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    void api.createAgent(bootstrap.project.id, { repositoryId: repository.id, name: draft.name.trim(), provider: draft.provider, model: draft.model, reasoningEffort: draft.reasoningEffort, approvalMode: draft.approvalMode, workspaceMode: ownWorktree ? 'worktree' : 'folder', baseBranch: ownWorktree ? draft.baseBranch || (worktrees?.currentBranch ?? '') : '', definition: draft.instruction.trim(), newConversationPerTask: draft.newConversationPerTask })
      .finally(() => {
        creatingAgent.current = false;
        setSubmittingAgent(false);
      })
      .then(async (created) => {
        const node = nodeFromApi(created, bootstrap, position);
        setNodes((current) => [...current, node]);
        setCreating(false);
        setMenu(null);
        setCreationDraft(emptyAgentDraft);
        setCreationPosition(null);
        setConnectingFrom(null);
        if (connectingFrom && nodes.some((node) => node.id === connectingFrom)) {
          setRelationshipNotice(null);
          setRelationshipError(null);
          setRelationshipDraft(emptyRelationshipDraft);
          setPendingConnection({ source: connectingFrom, target: created.id, sourceHandle: null, targetHandle: null });
        }
        // Stay in the project on screen when the agent belongs to it.
        setProject((current) => current === bootstrap.project.id ? current : ALL_PROJECTS);
        openAgent(created.id);
        startingAgents.current.add(created.id);
        const started = await startFirstTask(
          draft,
          (message) => runtime.start({ projectId: bootstrap.project.id, agentId: created.id, provider: created.provider, ...message }),
          (message) => dispatchInspector({ type: 'restore-instruction', agentId: created.id, value: message.instruction, attachments: message.attachments }),
        ).finally(() => startingAgents.current.delete(created.id));
        if (!started) return;
        const { session, message } = started;
        setNodes((current) => current.map((candidate) => candidate.id === created.id ? { ...candidate, data: applyStartedSession(candidate.data, session, messageSummary(message.instruction, message.attachments)) } : candidate));
      }, (error: unknown) => setCreationError(runtimeErrorMessage(error)))
      .catch((error: unknown) => setRuntimeError(runtimeErrorMessage(error)));
  };

  const openCreation = (mode: 'toolbar' | 'canvas' | 'connection', position: XYPosition, projectId = project, sourceId: string | null = null) => {
    const initialProject = localBootstraps.find((item) => item.project.id === projectId) ?? localBootstraps.find((item) => item.project.id === projects[0]?.id);
    const provider = providers.find(isReady);
    setCreationDraft({
      ...emptyAgentDraft,
      ...newAgentPreferences(provider?.configuration.models ?? [], defaultApprovals),
      project: initialProject?.project.name ?? '',
      repository: initialProject?.repositories[0]?.name ?? '',
      provider: (provider?.name ?? 'Claude Code') as AgentDraft['provider'],
    });
    setCreationError(null);
    setCreationMode(mode);
    setCreationPosition(position);
    setConnectingFrom(sourceId);
    setMenu(null);
    setCreating(true);
  };

  const createConnectedAgent = (sourceId: string, position: XYPosition) => {
    const source = nodes.find((node) => node.id === sourceId);
    if (source) openCreation('connection', position, source.data.project, sourceId);
  };

  const createAgentInView = () => openCreation('toolbar', flow.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 }));

  const closeAgentDeletion = useCallback(() => setDeletingAgent(null), []);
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
    setItems((current) => [...current, ...bootstrap.coordination]);
    setPromotions((current) => [...current, ...(bootstrap.promotions ?? [])]);
    setProject(created.id);
    setSelectedAction(null);
    setInspectorOpen(false);
    setView('Canvas');
    setCreatingProject(false);
    // A backend that was started before it knew about folders ignores the folder.
    if (bootstrap.repositories.length === 0) setRuntimeError('The project was created without its folder. Restart the backend, and then add the folder from Edit.');
  };

  const closeProjectEdition = useCallback(() => setEditingProject(null), []);
  const closeKnowledge = useCallback(() => setKnowledgeProject(null), []);
  const knowledgeOf = projects.find((item) => item.id === knowledgeProject);

  const saveProject = async (projectId: string, draft: ProjectDraft) => {
    const { localPath, ...names } = draft;
    const currentPath = localBootstraps.find((item) => item.project.id === projectId)?.repositories[0]?.localPath;
    // The folder is checked when it changes, and a project whose folder is gone can still get another name.
    await api.updateProject(projectId, localPath === currentPath ? names : draft);
    let bootstrap: ProjectBootstrap;
    try {
      bootstrap = await api.bootstrap(projectId);
    } catch {
      // It is already saved, so the dialog must not say that it failed.
      setEditingProject(null);
      setRuntimeError('The project was saved, but it could not be loaded. Reload the page to see the changes.');
      return;
    }
    const repositories = new Map(bootstrap.repositories.map((repository) => [repository.id, repository.name]));
    setLocalBootstraps((current) => current.map((item) => item.project.id === projectId
      ? { ...item, project: bootstrap.project, repositories: bootstrap.repositories }
      : item));
    setNodes((current) => current.map((node) => node.data.project === projectId
      ? { ...node, data: { ...node.data, projectName: bootstrap.project.name, repository: repositories.get(node.data.repositoryId ?? '') ?? node.data.repository } }
      : node));
    // New agent waits behind this dialog when it was opened to add the folder.
    if (creating) setCreationDraft((current) => ({ ...current, project: bootstrap.project.name, repository: bootstrap.repositories[0]?.name ?? '', baseBranch: '' }));
    setEditingProject(null);
  };

  const folderLockedReason = (projectId: string): string | undefined => {
    const repositories = localBootstraps.find((item) => item.project.id === projectId)?.repositories ?? [];
    if (repositories.length > 1) return 'This project has more than one codebase, so its folder cannot be changed here.';
    const isolated = nodes.filter((node) => node.data.project === projectId && node.data.workspace?.mode === 'worktree' && node.data.workspace.path);
    if (isolated.length > 0) return `To change the folder, archive or delete the agents that have a worktree of it first: ${isolated.map((node) => node.data.name).join(', ')}.`;
    const talking = nodes.some((node) => node.data.project === projectId && !needsNewSession(node.data));
    return talking && repositories.length > 0 ? 'To change the folder, close the conversations of its agents first, with New conversation.' : undefined;
  };

  const askProjectDeletion = async (projectId: string) => {
    const agents = nodes.filter((node) => node.data.project === projectId);
    const kept = (await Promise.all(agents.map(currentWorkspace))).map(keptWorktree).filter((text) => text !== null);
    setDeletingProject({ id: projectId, kept });
  };

  const projectDeletionSummary = (projectId: string) => {
    const agents = nodes.filter((node) => node.data.project === projectId).length;
    const loss = agents === 0 ? '' : agents === 1 ? 'Its agent and all of its history go too. ' : `Its ${agents} agents and all of their history go too. `;
    return `${loss}Your folder and your code are not touched. This cannot be undone.`;
  };

  const closeProjectDeletion = useCallback(() => setDeletingProject(null), []);

  const deleteProject = (projectId: string) => {
    setDeletingProject(null);
    const agents = nodes.filter((node) => node.data.project === projectId);
    setRuntimeError(null);
    // The project leaves at once. A refusal brings it back; a lost answer asks the backend.
    const removed = new Set(agents.map((node) => node.id));
    const bootstrap = localBootstraps.find((item) => item.project.id === projectId);
    const taken = {
      edges: edges.filter((edge) => removed.has(edge.source) || removed.has(edge.target)),
      items: items.filter((item) => item.projectId === projectId),
      relationships: relationships.filter((relationship) => relationship.projectId === projectId),
    };
    const putProjectBack = () => {
      if (bootstrap) setLocalBootstraps((current) => current.some((item) => item.project.id === projectId) ? current : [...current, bootstrap]);
      setNodes((current) => putBack(current, agents));
      setEdges((current) => putBack(current, taken.edges));
      setItems((current) => putBack(current, taken.items));
      setRelationships((current) => putBack(current, taken.relationships));
    };
    setLocalBootstraps((current) => current.filter((item) => item.project.id !== projectId));
    setNodes((current) => current.filter((node) => node.data.project !== projectId));
    setEdges((current) => current.filter((edge) => !removed.has(edge.source) && !removed.has(edge.target)));
    setItems((current) => current.filter((item) => item.projectId !== projectId));
    setRelationships((current) => current.filter((relationship) => relationship.projectId !== projectId));
    setProject((current) => current === projectId ? ALL_PROJECTS : current);
    setSelected((current) => current && removed.has(current) ? null : current);
    void settle(() => api.deleteProject(projectId), {
      refused: (error) => {
        putProjectBack();
        setRuntimeError(runtimeErrorMessage(error));
      },
      uncertain: () => {
        setRuntimeError(UNCERTAIN_CHANGE_MESSAGE);
        void askAgain(() => api.projects()).then((projects) => {
          if (projects?.some((item) => item.id === projectId)) putProjectBack();
        });
      },
    });
  };

  const reorderProjects = (order: string[]) => {
    setProjectOrder(order);
    saveProjectOrder(order);
  };

  const openTemplates = (projectId: string, position: XYPosition | null) => {
    setTemplateError(null);
    setMenu(null);
    setTemplating({ projectId: projects.some((item) => item.id === projectId) ? projectId : projects[0]?.id ?? '', position });
  };

  const createFromTemplate = (projectId: string, repositoryId: string, group: AgentGroup) => {
    const bootstrap = localBootstraps.find((item) => item.project.id === projectId);
    if (!bootstrap || !templating) return;
    const existing = nodes.filter((node) => node.data.project === projectId).map((node) => node.position);
    const start = templating.position ?? freePlace(existing, flow.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 }), group.agents);
    const { x, y } = groupBounds(group.agents);
    setTemplateError(null);
    setSubmittingTemplate(true);
    void api.createAgentGroup(projectId, { ...group, repositoryId }).then((created) => {
      const added = created.agents.map((agent, index) => nodeFromApi(agent, bootstrap, { x: start.x + group.agents[index].x - x, y: start.y + group.agents[index].y - y }));
      setNodes((current) => [...current, ...added]);
      setRelationships((current) => putBack(current, created.relationships));
      setProject((current) => current === projectId ? current : ALL_PROJECTS);
      setView('Canvas');
      setTemplating(null);
      void flow.setCenter(...cameraOn(groupBounds(added.map((node) => node.position)), window.innerWidth, window.innerHeight));
    }, (error: unknown) => setTemplateError(runtimeErrorMessage(error))).finally(() => setSubmittingTemplate(false));
  };

  const creationItems = (onCreateAgent: () => void, projectId: string = project, position: XYPosition | null = null): MenuItem[] => [
    { label: 'New agent', icon: Bot, onSelect: onCreateAgent },
    { label: 'New from template', icon: LayoutTemplate, onSelect: () => openTemplates(projectId, position) },
    { label: 'New project', icon: FolderPlus, onSelect: () => setCreatingProject(true) },
  ];

  const moveAgents = (positions: Record<string, XYPosition>) => {
    setNodes((current) => current.map((node) => (positions[node.id] ? { ...node, position: positions[node.id] } : node)));
  };

  /** What can be done with several agents that are selected. */
  const selectionItems = (agentIds: string[]): MenuItem[] => {
    if (agentIds.length < 2) return [];
    const selectedNodes = nodes.filter((node) => agentIds.includes(node.id));
    const projectIds = new Set(selectedNodes.map((node) => node.data.project));
    const positions = Object.fromEntries(selectedNodes.map((node) => [node.id, node.position]));
    const tooFew = agentIds.length < 3 ? 'Select at least three agents.' : undefined;
    return [
      { label: 'Align in a row', icon: AlignStartHorizontal, onSelect: () => moveAgents(alignAgents(positions, 'horizontal', snap)) },
      { label: 'Align in a column', icon: AlignStartVertical, onSelect: () => moveAgents(alignAgents(positions, 'vertical', snap)) },
      { label: 'Distribute horizontally', icon: AlignHorizontalDistributeCenter, disabledReason: tooFew, onSelect: () => moveAgents(distributeAgents(positions, 'horizontal', snap)) },
      { label: 'Distribute vertically', icon: AlignVerticalDistributeCenter, disabledReason: tooFew, onSelect: () => moveAgents(distributeAgents(positions, 'vertical', snap)) },
      {
        label: 'Save as template',
        icon: BookmarkPlus,
        disabledReason: projectIds.size > 1 ? 'Select agents of only one project.' : undefined,
        onSelect: () => setSavingTemplate(agentIds),
      },
    ];
  };

  const closeCreation = useCallback(() => {
    setCreating(false);
    setCreationPosition(null);
    setConnectingFrom(null);
  }, []);

  const closeContextMenu = useCallback(() => setMenu(null), []);
  const closeTemplates = useCallback(() => setTemplating(null), []);
  const closeSaveTemplate = useCallback(() => setSavingTemplate(null), []);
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

  /** Asks the backend what a project has now, after a request whose answer was lost. */
  const reconcileProject = async (projectId: string): Promise<ProjectBootstrap | null> => {
    const bootstrap = await askAgain(() => api.bootstrap(projectId));
    if (!bootstrap) return null;
    setItems((current) => [...current.filter((item) => item.projectId !== projectId), ...bootstrap.coordination]);
    setRelationships((current) => [...current.filter((relationship) => relationship.projectId !== projectId), ...(bootstrap.relationships ?? [])]);
    return bootstrap;
  };

  /** Shows the status that the backend has for a session, after a request whose answer was lost. */
  const reconcileSession = (agentId: string, projectId: string, sessionId: string, shown: RuntimeStatus) => {
    setRuntimeError(UNCERTAIN_CHANGE_MESSAGE);
    void reconcileProject(projectId).then((bootstrap) => {
      const saved = bootstrap?.sessions.find((session) => session.id === sessionId);
      if (saved) changeAgentData(agentId, (data) => showSessionStatus(data, sessionId, saved.status, shown));
    });
  };

  const showUncertainChange = (projectId: string) => {
    setRuntimeError(UNCERTAIN_CHANGE_MESSAGE);
    void reconcileProject(projectId);
  };

  /** The dialog closes at once. If the backend refuses, it opens again with what was written,
   * unless the user already opened another one. */
  const sendFromDialog = <T,>(connection: Connection, projectId: string, request: () => Promise<T>, done: (value: T) => void) => {
    const draft = relationshipDraft;
    setPendingConnection(null);
    setRelationshipDraft(emptyRelationshipDraft);
    setRelationshipError(null);
    void settle(request, {
      done,
      refused: (error) => {
        if (openConnection.current) {
          setRuntimeError(runtimeErrorMessage(error));
          return;
        }
        setPendingConnection(connection);
        setRelationshipDraft(draft);
        setRelationshipError(runtimeErrorMessage(error));
      },
      uncertain: () => showUncertainChange(projectId),
    });
  };

  const sendRelationship = (connection: Connection, kind: 'message' | 'handoff' | 'review') => {
    const { source, target } = connection;
    const sender = nodes.find((node) => node.id === source);
    if (!sender || !target) return;
    const item = { commandId: crypto.randomUUID(), kind, senderId: source, recipientId: target, content: relationshipDraft.summary.trim(), artifacts: parseArtifacts(relationshipDraft.artifacts) };
    sendFromDialog(connection, sender.data.project, () => api.sendItem(sender.data.project, item), ({ item: sent, problem }) => {
      setItems((current) => mergeItem(current, sent));
      if (problem) setRuntimeError(`It was sent, but the agent could not start. ${problem}`);
    });
  };

  const createLastingRelationship = (connection: Connection, kind: Relationship['kind']) => {
    const { source, target } = connection;
    const sender = nodes.find((node) => node.id === source);
    if (!sender || !target) return;
    const relationship = { kind, sourceId: sender.id, targetId: target, instructions: relationshipDraft.summary.trim(), maxRounds: canCycle(kind) ? relationshipDraft.maxRounds : null };
    sendFromDialog(connection, sender.data.project, () => api.createRelationship(sender.data.project, relationship), (created) => {
      setRelationships((current) => putBack(current, [created]));
      setNodes((current) => afterRelationshipCreated(current, created));
    });
  };

  const pauseRelationship = (relationship: Relationship, paused: boolean) => {
    setRuntimeError(null);
    const show = (value: boolean) => setRelationships((current) => current.map((candidate) => candidate.id === relationship.id ? { ...candidate, paused: value } : candidate));
    show(paused);
    void settle(() => api.changeRelationship(relationship.projectId, relationship.id, { paused }), {
      done: (changed) => setRelationships((current) => current.map((candidate) => candidate.id === changed.id ? changed : candidate)),
      refused: (error) => {
        // Only if nothing changed it again since.
        setRelationships((current) => current.map((candidate) => candidate.id === relationship.id && candidate.paused === paused ? { ...candidate, paused: !paused } : candidate));
        setRuntimeError(runtimeErrorMessage(error));
      },
      uncertain: () => showUncertainChange(relationship.projectId),
    });
  };

  /** The dialog stays open, so what the user wrote is there if the backend refuses it. */
  const editRelationship = (relationship: Relationship, change: RelationshipChange) => {
    setRuntimeError(null);
    void settle(() => api.changeRelationship(relationship.projectId, relationship.id, change), {
      done: (changed) => setRelationships((current) => current.map((candidate) => candidate.id === changed.id ? changed : candidate)),
      refused: (error) => setRuntimeError(runtimeErrorMessage(error)),
      uncertain: () => showUncertainChange(relationship.projectId),
    });
  };

  const deleteLastingRelationship = (relationship: Relationship) => {
    setRuntimeError(null);
    setRelationships((current) => current.filter((candidate) => candidate.id !== relationship.id));
    setEdgeInfo(null);
    void settle(() => api.deleteRelationship(relationship.projectId, relationship.id), {
      // What it sent stays, without it.
      done: () => setItems((current) => current.map((item) => item.relationshipId === relationship.id ? { ...item, relationshipId: null } : item)),
      refused: (error) => {
        setRelationships((current) => putBack(current, [relationship]));
        setRuntimeError(runtimeErrorMessage(error));
      },
      uncertain: () => showUncertainChange(relationship.projectId),
    });
  };

  const changeItem = (itemId: string, action: ItemAction) => {
    const target = items.find((item) => item.id === itemId);
    if (!target) return;
    setRuntimeError(null);
    setItems((current) => showItemAction(current, itemId, action));
    void settle(() => api.changeItem(target.projectId, itemId, action), {
      done: ({ item, problem }) => {
        setItems((current) => mergeItem(current, item));
        if (problem) setRuntimeError(`It still waits, because the agent could not start. ${problem}`);
      },
      refused: (error) => {
        setItems((current) => takeBackItemAction(current, target, action));
        setRuntimeError(runtimeErrorMessage(error));
      },
      uncertain: () => showUncertainChange(target.projectId),
    });
  };

  const createPendingRelationship = () => {
    if (!pendingConnection) return;
    if (canRepeat(relationshipDraft.kind)) {
      if (relationshipDraft.repeat) createLastingRelationship(pendingConnection, relationshipDraft.kind);
      else sendRelationship(pendingConnection, relationshipDraft.kind);
      return;
    }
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

  const changePreferences = (agentId: string, preferences: AgentPreferences) => {
    const target = nodes.find((node) => node.id === agentId);
    if (!target) return;
    const show = (value: AgentPreferences) => setNodes((current) => current.map((node) => node.id === agentId
      ? { ...node, data: { ...node.data, ...value } }
      : node));
    setRuntimeError(null);
    show(preferences);
    void preferenceChanges.save({
      agentId,
      current: preferencesOf(target.data),
      next: preferences,
      request: () => api.changeAgentPreferences(target.data.project, agentId, preferences),
      onRevert: show,
      revertsOn: isRefusal,
      readSaved: async () => {
        const bootstrap = await reconcileProject(target.data.project);
        const saved = bootstrap && nodesFromBootstrap(bootstrap).find((node) => node.id === agentId);
        return saved ? preferencesOf(saved.data) : null;
      },
    }).catch((error: unknown) => setRuntimeError(isRefusal(error) ? runtimeErrorMessage(error) : UNCERTAIN_CHANGE_MESSAGE));
  };

  /** Shows what the backend has for an agent, after a request whose answer was lost. `apply`
   * decides what to take, so it does not undo a later change. */
  const reconcileAgent = (projectId: string, agentId: string, apply: (data: AgentNode['data'], saved: AgentNode['data']) => AgentNode['data']) => {
    setRuntimeError(UNCERTAIN_CHANGE_MESSAGE);
    void reconcileProject(projectId).then((bootstrap) => {
      const saved = bootstrap && nodesFromBootstrap(bootstrap).find((node) => node.id === agentId);
      if (saved) changeAgentData(agentId, (data) => apply(data, saved.data));
    });
  };

  const changeTaskSetting = (agentId: string, setting: keyof TaskSettings, value: boolean) => {
    const target = nodes.find((node) => node.id === agentId);
    if (!target) return;
    // Only if nothing changed it again since.
    const replace = (from: boolean, to: boolean) => changeAgentData(agentId, (data) => (data[setting] ?? false) === from ? { ...data, [setting]: to } : data);
    setRuntimeError(null);
    changeAgentData(agentId, (data) => ({ ...data, [setting]: value }));
    void settle(() => api.changeTaskSetting(target.data.project, agentId, { [setting]: value }), {
      refused: (error) => {
        replace(value, !value);
        setRuntimeError(runtimeErrorMessage(error));
      },
      uncertain: () => reconcileAgent(target.data.project, agentId, (data, saved) => (data[setting] ?? false) === value ? { ...data, [setting]: saved[setting] ?? false } : data),
    });
  };

  /** The new name shows at once, and goes back only if the backend refuses it. */
  const renameAgent = async (agentId: string, name: string) => {
    const target = nodes.find((node) => node.id === agentId);
    if (!target) return;
    const previous = target.data.name;
    setRuntimeError(null);
    changeAgentData(agentId, (data) => ({ ...data, name }));
    // Only if nothing renamed it again since.
    const replace = (from: string, to: string) => changeAgentData(agentId, (data) => data.name === from ? { ...data, name: to } : data);
    void settle(() => api.renameAgent(target.data.project, agentId, name), {
      done: (renamed) => replace(name, renamed.name),
      refused: (error) => {
        replace(name, previous);
        setRuntimeError(runtimeErrorMessage(error));
      },
      uncertain: () => reconcileAgent(target.data.project, agentId, (data, saved) => data.name === name ? { ...data, name: saved.name } : data),
    });
  };

  const changeAgentData = (agentId: string, change: (data: AgentNode['data']) => AgentNode['data']) => {
    setNodes((current) => current.map((node) => node.id === agentId ? { ...node, data: change(node.data) } : node));
  };

  const submitInstruction = (agentId: string, instruction: string, attachments?: File[]) => {
    const target = nodes.find((node) => node.id === agentId);
    if (!target || (!instruction && !attachments?.length)) return;
    setRuntimeError(null);
    const handleRejection = (error: unknown) => {
      setRuntimeError(runtimeErrorMessage(error));
      dispatchInspector({ type: 'restore-instruction', agentId, value: instruction, attachments });
    };
    if (target.data.provider === 'Claude Code' && isClearCommand(instruction)) {
      if (isBusy(target.data)) {
        // Later, because the composer clears the draft right after this.
        queueMicrotask(() => handleRejection(new Error('Stop the agent before you start a new conversation.')));
      } else if (!needsNewSession(target.data)) closeConversation(agentId);
      return;
    }
    const preferencesSaved = preferenceChanges.settled(agentId);
    const starting = needsNewSession(target.data);
    if (starting && startingAgents.current.has(agentId)) {
      // Later, because the composer clears the draft right after this.
      queueMicrotask(() => handleRejection(new Error('This agent is still starting. Send the message again in a moment.')));
      return;
    }
    // The message shows at once as sent, also the first one of a conversation, and the one that the
    // backend writes replaces it.
    const commandId = crypto.randomUUID();
    changeAgentData(agentId, (data) => addSendingMessage(data, commandId, instruction, attachments));
    const unconfirmed = setTimeout(() => changeAgentData(agentId, (data) => markMessageUnconfirmed(data, commandId)), UNCONFIRMED_AFTER_MS);
    if (starting) startingAgents.current.add(agentId);
    let requested = false;
    void preferencesSaved.then(async () => {
      requested = true;
      if (!starting) return runtime.send({ projectId: target.data.project, agentId, sessionId: target.data.sessionId!, commandId, instruction, attachments });
      await closings.closed(agentId, async (closingId) => {
        const bootstrap = await askAgain(() => api.bootstrap(target.data.project));
        if (!bootstrap) return null;
        const session = bootstrap.sessions.find((candidate) => candidate.id === closingId);
        return session ? !isSessionEnded(session.status) : false;
      });
      const session = await runtime.start({ projectId: target.data.project, agentId, provider: target.data.provider, instruction, attachments, commandId });
      setNodes((current) => current.map((candidate) => candidate.id === agentId ? {
        ...candidate,
        data: applyStartedSession(candidate.data, session, messageSummary(instruction, attachments)),
      } : candidate));
    })
      // A message stays unconfirmed until its event arrives, also after the backend accepted it.
      .catch((error: unknown) => {
        clearTimeout(unconfirmed);
        if (sendWasRefused(error, requested)) {
          changeAgentData(agentId, (data) => dropSendingMessage(data, commandId));
          handleRejection(error);
          return;
        }
        // Its event can still replace it, or it can already have.
        changeAgentData(agentId, (data) => markMessageUnconfirmed(data, commandId));
        setRuntimeError(UNCERTAIN_SEND_MESSAGE);
      })
      .finally(() => { if (starting) startingAgents.current.delete(agentId); });
  };

  /** Shows a session status at once, as its event would. A refusal puts back the one before, only
   * while nothing changed it; a lost answer shows what the backend has. */
  const changeSession = (agentId: string, to: RuntimeStatus, request: (projectId: string, sessionId: string) => Promise<void>) => {
    const target = nodes.find((node) => node.id === agentId);
    if (!target?.data.sessionId) return;
    const { project: projectId, sessionId, sessionStatus: before } = target.data;
    setRuntimeError(null);
    changeAgentData(agentId, (data) => showSessionStatus(data, sessionId, to));
    void settle(() => request(projectId, sessionId), {
      refused: (error) => {
        if (before) changeAgentData(agentId, (data) => showSessionStatus(data, sessionId, before, to));
        setRuntimeError(runtimeErrorMessage(error));
      },
      uncertain: () => reconcileSession(agentId, projectId, sessionId, to),
    });
  };

  const stopAgent = (agentId: string) => {
    changeSession(agentId, 'cancelling', (projectId, sessionId) => runtime.stop({ projectId, sessionId }));
  };

  /** Shows the conversation closed at once. The provider takes a moment to close it, and the first
   * message of the next one waits for that (`closings`). */
  const closeConversation = (agentId: string) => {
    changeSession(agentId, 'cancelled', (projectId, sessionId) => {
      closings.begin(agentId, sessionId);
      return runtime.cancel({ projectId, agentId, sessionId, commandId: crypto.randomUUID() })
        .catch((error: unknown) => {
          // Refused, nothing closes. Otherwise the backend may close it, and its event says when.
          if (isRefusal(error)) closings.end(sessionId);
          throw error;
        });
    });
  };

  const continueConversation = async (agentId: string, sessionId: string) => {
    const target = nodes.find((node) => node.id === agentId);
    if (!target) return;
    const session = await api.reopenSession(target.data.project, sessionId);
    setNodes((current) => current.map((node) => node.id === agentId ? { ...node, data: applyReopenedSession(node.data, session) } : node));
  };

  const removeAgentFromView = (agentId: string) => {
    setNodes((current) => current.filter((node) => node.id !== agentId));
    setEdges((current) => current.filter((edge) => edge.source !== agentId && edge.target !== agentId));
    setItems((current) => current.filter((item) => !involves(item, agentId)));
    setRelationships((current) => current.filter((relationship) => relationship.sourceId !== agentId && relationship.targetId !== agentId));
    setSelected((current) => current === agentId ? null : current);
    setSelectedAction(null);
    setInspectorOpen(false);
  };

  /** The agent with what Git says now, or with what is known if it does not answer. */
  const currentWorkspace = async (node: AgentNode): Promise<AgentNode['data']> => {
    if (node.data.workspace?.mode !== 'worktree') return node.data;
    const workspace = await api.agentWorkspace(node.data.project, node.id).catch(() => node.data.workspace);
    return { ...node.data, workspace };
  };

  const putAgentBack = ({ node, edges: agentEdges, items: agentItems, relationships: agentRelationships }: RemovedAgent) => {
    setNodes((current) => putBack(current, [node]));
    setEdges((current) => putBack(current, agentEdges));
    setItems((current) => putBack(current, agentItems));
    setRelationships((current) => putBack(current, agentRelationships));
  };

  /** The agent leaves the canvas at once. A refusal brings it back; a lost answer asks the backend,
   * and brings it back only if the backend still has it. */
  const removeAgent = (agentId: string, request: (projectId: string) => Promise<unknown>, done: () => void) => {
    const removed = removedAgent(agentId, { nodes, edges, items, relationships });
    if (!removed) return;
    const { project: projectId } = removed.node.data;
    setRuntimeError(null);
    removeAgentFromView(agentId);
    void settle(() => request(projectId), {
      done,
      refused: (error) => {
        putAgentBack(removed);
        setRuntimeError(runtimeErrorMessage(error));
      },
      uncertain: () => {
        setRuntimeError(UNCERTAIN_CHANGE_MESSAGE);
        void reconcileProject(projectId).then((bootstrap) => {
          if (bootstrap && agentRemains(bootstrap, agentId)) putAgentBack(removed);
          else if (bootstrap) { setRuntimeError(null); done(); }
        });
      },
    });
  };

  const archiveAgent = (agentId: string) => {
    const target = nodes.find((node) => node.id === agentId);
    if (!target) return;
    // Asked now, while the agent is still there.
    const kept = currentWorkspace(target).then(keptWorktree);
    removeAgent(agentId, (projectId) => api.archiveAgent(projectId, agentId), () => void kept.then(setMessage));
  };

  const deleteAgent = (agentId: string, deleteWorktree: boolean) => {
    setDeletingAgent(null);
    removeAgent(agentId, (projectId) => api.deleteAgent(projectId, agentId, deleteWorktree), () => undefined);
  };

  const restoreWorkspace = async (agentId: string) => {
    const target = nodes.find((node) => node.id === agentId);
    if (!target) return;
    try {
      showWorkspace(agentId, await api.restoreWorkspace(target.data.project, agentId));
    } catch (error) {
      // The folder can be back even when its ignored files could not be copied.
      setWorkspaceRevision((current) => current + 1);
      throw new Error(runtimeErrorMessage(error));
    }
  };

  /** An approval or question goes away as soon as it is answered. A refusal shows it again. A lost
   * answer leaves it hidden while its event can still come, and shows it again if none did. */
  const answerAction = (agentId: string, actionId: string, applying: NonNullable<AgentAction['applying']>, request: (projectId: string, sessionId: string) => Promise<void>) => {
    const target = nodes.find((node) => node.id === agentId);
    const action = target?.data.actions?.find((candidate) => candidate.id === actionId);
    if (!target?.data.sessionId || !action || action.applying) return;
    const { project: projectId, sessionId } = target.data;
    setRuntimeError(null);
    changeAgentData(agentId, (data) => markApplying(data, actionId, applying));
    setSelectedAction((current) => current === actionId ? null : current);
    const showAgain = () => changeAgentData(agentId, (data) => markApplying(data, actionId, undefined));
    void settle(() => request(projectId, sessionId), {
      // The backend wrote the answer before it replied: its event only confirms it.
      done: () => changeAgentData(agentId, (data) => removeAction(data, actionId)),
      refused: (error) => {
        showAgain();
        setRuntimeError(runtimeErrorMessage(error));
      },
      // Shown again only if the backend says that it still waits. If the backend does not answer,
      // it stays hidden: the stream, or the next load, says how it ended.
      uncertain: () => {
        setRuntimeError(UNCERTAIN_ANSWER_MESSAGE);
        void reconcileProject(projectId).then((bootstrap) => {
          if (!bootstrap) return;
          const waiting = [...bootstrap.approvals, ...bootstrap.questions].some((pending) => pending.id === actionId && pending.status === 'pending');
          changeAgentData(agentId, (data) => settleAction(data, actionId, waiting));
        });
      },
    });
  };

  const resolveQuestion = (agentId: string, questionId: string, reply: QuestionReply) => {
    answerAction(agentId, questionId, reply.resolution, (projectId, sessionId) => runtime.respondToQuestion({ projectId, agentId, sessionId, commandId: crypto.randomUUID(), questionId, ...reply }));
  };

  /** Takes back a message that waits for its turn, and with `edit` puts it in the composer again.
   * A message that the agent will never receive can only go back to the composer. */
  const changeQueuedMessage = async (agentId: string, entry: TimelineEntry, action: QueuedMessageAction) => {
    const target = nodes.find((node) => node.id === agentId);
    if (!target?.data.sessionId) return;
    setRuntimeError(null);
    const editing = getInspectorSession(inspectorState, agentId);
    if (action === 'edit' && (editing.instructionDraft || editing.attachmentDraft.length > 0)) {
      setRuntimeError('Send or clear the message that you are writing before you edit this one.');
      return;
    }
    try {
      // Before it is withdrawn, so a message whose images cannot be read stays as it is.
      const attachments = action === 'edit' ? await sentFiles(entry.attachments ?? []) : [];
      if (entry.queue?.status === 'queued') {
        await runtime.withdrawMessage({ projectId: target.data.project, agentId, sessionId: target.data.sessionId, commandId: crypto.randomUUID(), messageEventId: entry.id });
      }
      if (action === 'edit') dispatchInspector({ type: 'restore-instruction', agentId, value: entry.content, attachments });
    } catch (error: unknown) {
      setRuntimeError(runtimeErrorMessage(error));
    }
  };

  const resolveApproval = (agentId: string, approvalId: string, resolution: 'approved' | 'rejected') => {
    answerAction(agentId, approvalId, resolution, (projectId, sessionId) => runtime.respondToApproval({ projectId, agentId, sessionId, commandId: crypto.randomUUID(), approvalId, resolution }));
  };

  return (
    <div className={`app ${agent && inspectorState.docked ? 'has-docked-inspector' : ''}`}>
      <header className="top">
        <div className="brand"><Logo /></div>
        <nav>
          {views.map((nextView) => (
            <button
              className={view === nextView ? 'active' : ''}
              key={nextView}
              data-tour={nextView.toLowerCase()}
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
            <div className="tour-target" data-tour="new">
              <MenuButton className="primary" label="Create" items={creationItems(createAgentInView)}>
                <Plus size={17} aria-hidden="true" /> New <ChevronDown size={15} aria-hidden="true" />
              </MenuButton>
            </div>
          )}
          <div className="tour-target" data-tour="settings">
            <AppMenu onSettings={() => setSettings('general')} onTour={tour.start} onAbout={() => setAboutOpen(true)} />
          </div>
        </div>
      </header>
      <ProjectList
        projects={projects}
        selected={project}
        busyProjects={busyProjects}
        activity={projectActivity}
        onSelect={(projectId) => {
          setProject(projectId);
          setSelectedAction(null);
          setInspectorOpen(false);
        }}
        onCreate={() => setCreatingProject(true)}
        onEdit={setEditingProject}
        onKnowledge={setKnowledgeProject}
        onDelete={(projectId) => void askProjectDeletion(projectId)}
        onReorder={reorderProjects}
      />
      <main>
        {notice && <div className="canvas-notice" role="alert">{notice}<button aria-label="Dismiss runtime error" onClick={() => { setRuntimeError(null); setProvidersError(null); }}><X size={14} /></button></div>}
        {message && <div className="canvas-notice" role="status">{message}<button aria-label="Dismiss message" onClick={() => setMessage(null)}><X size={14} /></button></div>}
        {relationshipNotice && <div className="canvas-notice" role="alert">{relationshipNotice}<button aria-label="Dismiss relationship warning" onClick={() => setRelationshipNotice(null)}><X size={14} /></button></div>}
        {onboarding ? (
          <Onboarding api={api} onComplete={completeOnboarding} />
        ) : view === 'Canvas' ? (
          <AgentCanvas
            // XYFlow reads the viewport only when it mounts: the stored one arrives later, and each project has its own.
            key={localLoaded ? `loaded:${project}` : 'loading'}
            agents={canvasNodes}
            projectIcons={projectIcons}
            edges={filteredEdges}
            theme={theme}
            initialViewport={viewports[project]}
            snap={snap}
            onSnapChange={setSnap}
            onAgentPositionsChange={moveAgents}
            onEdgesChange={handleEdgesChange}
            onConnect={handleConnect}
            onConnectToNewAgent={createConnectedAgent}
            onAgentClick={openAgent}
            onEdgeClick={setEdgeInfo}
            onPaneClick={() => setMenu(null)}
            onPaneContextMenu={(contextMenu) => setMenu(contextMenu)}
            onViewportChange={(viewport) => setViewports((current) => ({ ...current, [project]: viewport }))}
          >
            {localLoaded && filteredNodes.length === 0 && (
              <div className="canvas-empty">
                <Dancer />
                <h1>{projectLabels.has(project) ? `${projectLabels.get(project)} has no agents yet` : 'No agents yet'}</h1>
                <p>Create one and give it a first task.</p>
                <button className="primary" onClick={createAgentInView}><Plus size={16} aria-hidden="true" /> New agent</button>
              </div>
            )}
          </AgentCanvas>
        ) : view === 'Focus' ? (
          <FocusView
            api={api}
            agent={focusAgent}
            highlightedActionId={selectedAction}
            models={focusAgent ? modelsOf(focusAgent) : []}
            session={focusAgent ? getInspectorSession(inspectorState, focusAgent.id) : undefined}
            onCreateAgent={createAgentInView}
            onAction={dispatchInspector}
            onInstruction={submitInstruction}
            onPreferencesChange={changePreferences}
            onRename={renameAgent}
            onStop={stopAgent}
            onNewConversation={closeConversation}
            onContinueConversation={continueConversation}
            onArchive={archiveAgent}
            onDelete={setDeletingAgent}
            onRestoreWorkspace={restoreWorkspace}
            onResolveApproval={resolveApproval}
            onQueuedMessage={changeQueuedMessage}
            onResolveQuestion={resolveQuestion}
          />
        ) : view === 'Usage' ? (
          <UsageView
            api={api}
            project={project === ALL_PROJECTS ? null : { id: project, name: projectLabels.get(project) ?? project }}
            projects={projects.map((item) => ({ id: item.id, name: item.name }))}
            revision={usageRevision}
            onChooseProject={setProject}
          />
        ) : (
          <InboxView
            agents={filteredNodes}
            coordination={items}
            promotions={promotions}
            projectName={project === ALL_PROJECTS ? null : projectLabels.get(project) ?? project}
            onOpenItem={openInboxItem}
            onOpenCanvas={() => setView('Canvas')}
            onShowAllProjects={() => setProject(ALL_PROJECTS)}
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
          items={[
            ...selectionItems(menu.selectedIds),
            ...(menu.onSelection ? [] : creationItems(() => openCreation('canvas', { x: menu.flowX, y: menu.flowY }, menu.projectId), menu.projectId, { x: menu.flowX, y: menu.flowY })),
          ]}
        />
      )}
      {agent && !inspectorState.docked && (
        <div className="backdrop" onClick={closeInspector} />
      )}
      {agent && inspectorSession && (
        <AgentInspector
          api={api}
          agent={agent}
          coordination={{ items, relationships, agents: agentSummaries, onItemAction: changeItem }}
          promotions={promotions}
          onPromotionChange={showPromotion}
          docked={inspectorState.docked}
          models={modelsOf(agent)}
          session={inspectorSession}
          onAction={dispatchInspector}
          onClose={closeInspector}
          onInstruction={submitInstruction}
          onPreferencesChange={changePreferences}
          onTaskSettingChange={changeTaskSetting}
          onRename={renameAgent}
          onStop={stopAgent}
          onNewConversation={closeConversation}
          onContinueConversation={continueConversation}
          onArchive={archiveAgent}
          onDelete={setDeletingAgent}
          onRestoreWorkspace={restoreWorkspace}
          onResolveApproval={resolveApproval}
          onQueuedMessage={changeQueuedMessage}
          onResolveQuestion={resolveQuestion}
          onOpenFocus={() => {
            setSelected(agent.id);
            setSelectedAction(null);
            setView('Focus');
            setInspectorOpen(false);
          }}
        />
      )}
      {creating && !editedProject && (
        <AgentCreationDialog
          draft={creationDraft}
          projects={creationProjects}
          creationMode={creationMode}
          connectedFrom={nodes.find((node) => node.id === connectingFrom)?.data.name}
          providers={providers}
          defaultApprovals={defaultApprovals}
          worktrees={worktrees}
          sharedWith={sharedWith}
          error={creationError}
          submitting={submittingAgent}
          onChange={setCreationDraft}
          onCancel={closeCreation}
          onCreate={addAgent}
          onAddFolder={() => setEditingProject(projects.find((item) => item.name === creationDraft.project)?.id ?? null)}
        />
      )}
      {templating && (
        <TemplateDialog
          api={api}
          projects={projects.map(({ id, name }) => ({
            id,
            name,
            repositories: localBootstraps.find((item) => item.project.id === id)?.repositories ?? [],
            agentNames: nodes.filter((node) => node.data.project === id).map((node) => node.data.name),
          }))}
          initialProject={templating.projectId}
          providers={providers}
          defaultApprovals={defaultApprovals}
          submitting={submittingTemplate}
          error={templateError}
          onCreate={createFromTemplate}
          onCancel={closeTemplates}
        />
      )}
      {savingTemplate && (
        <SaveTemplateDialog
          api={api}
          agents={nodes.filter((node) => savingTemplate.includes(node.id))}
          relationships={relationships}
          onSaved={(name) => { setSavingTemplate(null); setMessage(`Saved. ${name} is now in New from template.`); }}
          onCancel={closeSaveTemplate}
        />
      )}
      {deletingProject && (
        <ConfirmDialog
          title={`Delete ${projectLabels.get(deletingProject.id) ?? 'this project'}?`}
          summary={projectDeletionSummary(deletingProject.id)}
          confirmLabel="Delete project"
          icon={Trash2}
          tone="danger"
          onCancel={closeProjectDeletion}
          onConfirm={() => deleteProject(deletingProject.id)}
        >
          {deletingProject.kept.map((text) => <p key={text} className="confirm-detail">{text}</p>)}
        </ConfirmDialog>
      )}
      {agentToDelete && <DeleteAgentDialog key={agentToDelete.id} agent={agentToDelete} api={api} onCancel={closeAgentDeletion} onDelete={(deleteWorktree) => deleteAgent(agentToDelete.id, deleteWorktree)} />}
      {creatingProject && (
        <ProjectDialog
          existingProjects={projects}
          onSave={addProject}
          onCancel={closeProjectCreation}
        />
      )}
      {editedProject && (
        <ProjectEditDialog
          key={editedProject.project.id}
          api={api}
          projectId={editedProject.project.id}
          project={{ ...editedProject.project, localPath: editedProject.repositories[0]?.localPath ?? '' }}
          iconUpdatedAt={editedProject.project.iconUpdatedAt}
          onIconChange={(changed) => setLocalBootstraps((current) => current.map((item) => item.project.id === changed.id ? { ...item, project: changed } : item))}
          folderLockedReason={folderLockedReason(editedProject.project.id)}
          existingProjects={projects.filter((item) => item.id !== editedProject.project.id)}
          onSave={(draft) => saveProject(editedProject.project.id, draft)}
          onCancel={closeProjectEdition}
          onOpenSettings={() => {
            closeProjectEdition();
            setSettings('brainbro');
          }}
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
            submitting={false}
            onChange={(draft) => { setRelationshipDraft(draft); setRelationshipError(null); }}
            onCancel={cancelRelationship}
            onCreate={createPendingRelationship}
          />
        ) : null;
      })()}
      {aboutOpen && <AboutDialog onClose={() => setAboutOpen(false)} />}
      {knowledgeOf && <KnowledgeDialog api={api} projectId={knowledgeOf.id} projectName={knowledgeOf.name} revision={knowledgeRevision} onClose={closeKnowledge} />}
      {settings && <SettingsDialog api={api} page={settings} theme={theme} notifications={notifications} defaultApprovals={defaultApprovals} onThemeChange={setTheme} onNotificationsChange={setNotifications} onDefaultApprovalsChange={setDefaultApprovals} onClose={() => setSettings(null)} />}
      {edgeInfo?.data?.itemId && <CoordinationDialog item={items.find((item) => item.id === edgeInfo.data?.itemId)} agents={agentSummaries} onAction={(itemId, action) => { closeRelationship(); changeItem(itemId, action); }} onClose={closeRelationship} />}
      {edgeInfo?.data?.relationshipId && (() => {
        const relationship = relationships.find((candidate) => candidate.id === edgeInfo.data?.relationshipId);
        return relationship ? (
          <LastingRelationshipDetails
            key={relationship.id}
            relationship={relationship}
            cycle={cycleState(relationship, items)}
            onChange={(change) => editRelationship(relationship, change)}
            runs={itemsOfRelationship(items, relationship.id)}
            agents={agentSummaries}
            busy={false}
            onPause={(paused) => pauseRelationship(relationship, paused)}
            onDelete={() => deleteLastingRelationship(relationship)}
            onAction={changeItem}
            onClose={closeRelationship}
          />
        ) : null;
      })()}
      {edgeInfo && !edgeInfo.data?.itemId && !edgeInfo.data?.relationshipId && <RelationshipDetails edge={edgeInfo} agents={nodes} onDelete={() => deleteRelationship(edgeInfo.id)} onClose={closeRelationship} />}
      {/* It mounts once the canvas is showing, so the steps are measured on the real view. */}
      {tour.open && view === 'Canvas' && <Tour steps={tourSteps} onClose={tour.close} />}
    </div>
  );
}

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Agentango root element was not found.');

keepBackspaceFromGoingBack();
if (inDesktopApp()) openLinksInBrowser();

createRoot(rootElement).render(
  <ReactFlowProvider>
    <App />
  </ReactFlowProvider>,
);

function runtimeErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'The runtime could not complete the command.';
}
