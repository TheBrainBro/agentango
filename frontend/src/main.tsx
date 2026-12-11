import {
  ReactFlowProvider,
  addEdge,
  useReactFlow,
  type Connection,
  type EdgeChangeset,
  type XYPosition,
} from '@xyflow/react';
import {
  Activity,
  ArrowUpRight,
  Folder,
  Maximize2,
  Network,
  PanelRight,
  Plus,
  Send,
  Settings,
  Moon,
  Sun,
  X,
} from 'lucide-react';
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';

import '@xyflow/react/dist/style.css';
import './style.css';

import { AgentCanvas } from './canvas/AgentCanvas';
import { defaultViewport, loadCanvasState, saveCanvasState } from './canvas/storage';
import { AgentCreationDialog } from './agents/AgentCreationDialog';
import { CanvasContextMenu } from './agents/CanvasContextMenu';
import {
  createAgentNode,
  emptyAgentDraft,
  type AgentDraft,
} from './agents/creation';
import { demoAgents, demoEdges } from './data/demo';
import { loadStoredValue } from './storage';
import { normalizeTheme, type Theme } from './theme';
import type { AgentEdge, AgentNode } from './types/canvas';

type ContextMenu = {
  clientX: number;
  clientY: number;
  flowX: number;
  flowY: number;
};

const views = ['Canvas', 'Focus', 'Inbox'] as const;
const inspectorTabs = ['Activity', 'Environments', 'Handoff'] as const;
type View = (typeof views)[number];
type InspectorTab = (typeof inspectorTabs)[number];

function App() {
  const initialCanvas = useMemo(() => loadCanvasState(demoAgents, demoEdges), []);
  const [nodes, setNodes] = useState<AgentNode[]>(initialCanvas.nodes);
  const [edges, setEdges] = useState<AgentEdge[]>(initialCanvas.edges);
  const [viewport, setViewport] = useState(initialCanvas.viewport);
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<View>('Canvas');
  const [tab, setTab] = useState<InspectorTab>('Activity');
  const [dock, setDock] = useState(false);
  const [project, setProject] = useState('All projects');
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
  const [message, setMessage] = useState('');
  const [edgeInfo, setEdgeInfo] = useState<AgentEdge | null>(null);
  const [handoffTarget, setHandoffTarget] = useState('');
  const [handoffText, setHandoffText] = useState('');
  const flow = useReactFlow();

  const agent = nodes.find((node) => node.id === selected);
  const projects = Array.from(new Set(nodes.map((node) => node.data.project))).sort();
  const repositories = Array.from(
    new Set(
      nodes
        .filter(
          (node) =>
            !creationDraft.project || node.data.project === creationDraft.project.trim(),
        )
        .map((node) => node.data.repository),
    ),
  ).sort();
  const filteredNodes =
    project === 'All projects'
      ? nodes
      : nodes.filter((node) => node.data.project === project);
  const visibleIds = new Set(filteredNodes.map((node) => node.id));
  const filteredEdges = edges.filter(
    (edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target),
  );

  useEffect(() => {
    saveCanvasState(nodes, edges, viewport);
    localStorage.setItem('agentango.sound', JSON.stringify(sound));
  }, [nodes, edges, viewport, sound]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('agentango.theme', JSON.stringify(theme));
  }, [theme]);

  const openAgent = (id: string) => {
    setSelected(id);
    setTab('Activity');
    setMessage('');
    setHandoffTarget('');
    setHandoffText('');
  };

  const addAgent = (draft: AgentDraft) => {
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

  const addEvent = (id: string, text: string) => {
    setNodes((current) =>
      current.map((node) =>
        node.id === id
          ? { ...node, data: { ...node.data, events: [...node.data.events, text] } }
          : node,
      ),
    );
  };

  const handleConnect = useCallback(
    (connection: Connection) => {
      const source = nodes.find((node) => node.id === connection.source);
      const target = nodes.find((node) => node.id === connection.target);
      if (!source || !target || source.data.project !== target.data.project) return;

      setEdges((current) =>
        addEdge({ ...connection, animated: true, label: 'Connection' }, current),
      );
    },
    [nodes],
  );

  const handleEdgesChange = (changes: EdgeChangeset<AgentEdge>) => {
    setEdges((current) => changes.applyTo(current));
  };

  const submitInstruction = (event: FormEvent) => {
    event.preventDefault();
    if (agent && message.trim()) {
      addEvent(agent.id, `Demo instruction: ${message.trim()}`);
      setMessage('');
    }
  };

  const sendHandoff = () => {
    if (!agent || !handoffTarget || !handoffText.trim()) return;

    addEvent(agent.id, `Sent demo handoff: ${handoffText.trim()}`);
    addEvent(handoffTarget, `Received demo handoff: ${handoffText.trim()}`);
    setEdges((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        source: agent.id,
        target: handoffTarget,
        label: 'Handoff',
        animated: true,
      },
    ]);
    setHandoffText('');
  };

  const inspector =
    agent && (
      <section
        className={`inspector ${dock ? 'docked' : 'floating'}`}
        role="dialog"
        aria-label="Agent details"
      >
        <header>
          <div className={`mark small ${agent.data.provider.toLowerCase()}`}>
            {agent.data.provider === 'Claude' ? 'CL' : 'CX'}
          </div>
          <div className="grow">
            <strong>{agent.data.name}</strong>
            <small>
              {agent.data.provider} · {agent.data.project}
            </small>
          </div>
          <button
            title={dock ? 'Float inspector' : 'Dock inspector'}
            onClick={() => setDock(!dock)}
          >
            {dock ? <Maximize2 size={18} /> : <PanelRight size={18} />}
          </button>
          <button aria-label="Close" onClick={() => setSelected(null)}>
            <X size={18} />
          </button>
        </header>
        <nav className="tabs">
          {inspectorTabs.map((inspectorTab) => (
            <button
              key={inspectorTab}
              className={tab === inspectorTab ? 'active' : ''}
              onClick={() => setTab(inspectorTab)}
            >
              {inspectorTab}
            </button>
          ))}
        </nav>
        <div className="body">
          {tab === 'Activity' && (
            <>
              <label>Agent definition</label>
              <p>{agent.data.definition || 'No definition yet.'}</p>
              <label>Activity</label>
              {agent.data.events.map((event, index) => (
                <div className="event" key={`${event}-${index}`}>
                  <Activity size={14} />
                  {event}
                </div>
              ))}
              <form onSubmit={submitInstruction}>
                <textarea
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                  placeholder="Send an instruction..."
                />
                <button className="primary" type="submit">
                  <Send size={15} /> Send
                </button>
              </form>
            </>
          )}
          {tab === 'Environments' && (
            <>
              <p className="muted">Illustrative workflow only. No Git operations are connected.</p>
              {['Work branch', 'Develop', 'Staging', 'Preproduction', 'Production'].map(
                (environment) => (
                  <div className="event" key={environment}>
                    {environment}
                    <span className="muted">Not connected</span>
                  </div>
                ),
              )}
            </>
          )}
          {tab === 'Handoff' && (
            <>
              <label>Send a demo handoff</label>
              <select
                value={handoffTarget}
                onChange={(event) => setHandoffTarget(event.target.value)}
              >
                <option value="">Select an agent</option>
                {nodes
                  .filter(
                    (node) =>
                      node.id !== agent.id && node.data.project === agent.data.project,
                  )
                  .map((node) => (
                    <option key={node.id} value={node.id}>
                      {node.data.name}
                    </option>
                  ))}
              </select>
              <textarea
                placeholder="Handoff summary"
                value={handoffText}
                onChange={(event) => setHandoffText(event.target.value)}
              />
              <button
                className="primary"
                disabled={!handoffTarget || !handoffText.trim()}
                onClick={sendHandoff}
              >
                Send handoff
              </button>
            </>
          )}
        </div>
      </section>
    );

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <Network size={22} /> Agentango <small>DEMO</small>
        </div>
        <nav>
          {views.map((nextView) => (
            <button
              className={view === nextView ? 'active' : ''}
              key={nextView}
              onClick={() => {
                setView(nextView);
                if (nextView === 'Focus' && !selected && nodes[0]) openAgent(nodes[0].id);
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
              setView('Canvas');
            }}
          >
            <Folder size={16} />
            {projectName}
          </button>
        ))}
        <label>Provider usage</label>
        <small>Not connected in demo</small>
      </aside>
      <main>
        {view === 'Canvas' ? (
          <AgentCanvas
            agents={filteredNodes}
            edges={filteredEdges}
            theme={theme}
            defaultViewport={viewport ?? defaultViewport}
            onAgentsChange={(changedAgents) => {
              const changedById = new Map(changedAgents.map((changed) => [changed.id, changed]));
              setNodes((current) =>
                current.map((node) => changedById.get(node.id) ?? node),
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
        ) : (
          <div className="view">
            <h1>{view}</h1>
            {(view === 'Inbox'
              ? nodes.filter((node) => node.data.status === 'Needs attention')
              : nodes
            ).map((node) => (
              <button className="list-item" key={node.id} onClick={() => openAgent(node.id)}>
                {node.data.name}
                <small>
                  {node.data.provider} · {node.data.status}
                </small>
                <ArrowUpRight size={16} />
              </button>
            ))}
          </div>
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
      {agent && !dock && <div className="backdrop" onClick={() => setSelected(null)} />}
      {inspector}
      {creating && (
        <AgentCreationDialog
          draft={creationDraft}
          projects={projects}
          repositories={repositories}
          creationMode={creationMode}
          onChange={setCreationDraft}
          onCancel={closeCreation}
          onCreate={addAgent}
        />
      )}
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
      {edgeInfo && (
        <div className="overlay">
          <section className="dialog" role="dialog" aria-label="Connection details">
            <header>
              <strong>{edgeInfo.label || 'Connection'}</strong>
              <button aria-label="Close" onClick={() => setEdgeInfo(null)}>
                <X size={18} />
              </button>
            </header>
            <div className="body">
              {nodes.find((node) => node.id === edgeInfo.source)?.data.name} to{' '}
              {nodes.find((node) => node.id === edgeInfo.target)?.data.name}
              <p className="muted">Demo relationship. No live messages.</p>
            </div>
          </section>
        </div>
      )}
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
