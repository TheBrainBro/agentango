import {
  ReactFlowProvider,
  addEdge,
  useReactFlow,
  type Connection,
  type EdgeChangeset,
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
  X,
} from 'lucide-react';
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';

import '@xyflow/react/dist/style.css';
import './style.css';

import { AgentCanvas } from './canvas/AgentCanvas';
import { defaultViewport, loadCanvasState, saveCanvasState } from './canvas/storage';
import { demoAgents, demoEdges } from './data/demo';
import { loadStoredValue } from './storage';
import type { AgentData, AgentEdge, AgentNode } from './types/canvas';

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
  const [settings, setSettings] = useState(false);
  const [sound, setSound] = useState(loadStoredValue('agentango.sound', false));
  const [name, setName] = useState('');
  const [provider, setProvider] = useState<AgentData['provider']>('Claude');
  const [newProject, setNewProject] = useState('Project Alpha');
  const [repository, setRepository] = useState('campaign-service');
  const [definition, setDefinition] = useState('');
  const [message, setMessage] = useState('');
  const [edgeInfo, setEdgeInfo] = useState<AgentEdge | null>(null);
  const [handoffTarget, setHandoffTarget] = useState('');
  const [handoffText, setHandoffText] = useState('');
  const flow = useReactFlow();

  const agent = nodes.find((node) => node.id === selected);
  const projects = Array.from(new Set(nodes.map((node) => node.data.project))).sort();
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

  const openAgent = (id: string) => {
    setSelected(id);
    setTab('Activity');
    setMessage('');
    setHandoffTarget('');
    setHandoffText('');
  };

  const addAgent = () => {
    if (!name.trim() || !newProject.trim() || !repository.trim()) return;

    const id = crypto.randomUUID();
    const center = flow.screenToFlowPosition({
      x: window.innerWidth / 2,
      y: window.innerHeight / 2,
    });
    const position = menu ? { x: menu.flowX, y: menu.flowY } : center;
    const newAgent: AgentNode = {
      id,
      type: 'agent',
      position,
      ariaRole: 'button',
      data: {
        name: name.trim(),
        provider,
        project: newProject.trim(),
        repository: repository.trim(),
        definition: definition.trim(),
        status: 'Idle',
        task: 'Awaiting instruction',
        events: ['Demo agent created'],
      },
    };

    setNodes((current) => [...current, newAgent]);
    setCreating(false);
    setMenu(null);
    setName('');
    setDefinition('');
    setProject('All projects');
    openAgent(id);
  };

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
              setMenu(null);
              setCreating(true);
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
        <button
          className="context"
          style={{
            left: Math.min(menu.clientX, window.innerWidth - 180),
            top: Math.min(menu.clientY, window.innerHeight - 45),
          }}
          onClick={() => setCreating(true)}
        >
          <Plus size={16} /> Create agent here
        </button>
      )}
      {agent && !dock && <div className="backdrop" onClick={() => setSelected(null)} />}
      {inspector}
      {creating && (
        <div className="overlay">
          <section className="dialog" role="dialog" aria-label="Create demo agent">
            <header>
              <strong>New agent</strong>
              <button
                aria-label="Close"
                onClick={() => {
                  setCreating(false);
                  setMenu(null);
                }}
              >
                <X size={18} />
              </button>
            </header>
            <div className="body">
              <label htmlFor="agent-name">Name</label>
              <input
                id="agent-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                autoFocus
              />
              <label htmlFor="agent-provider">Provider</label>
              <select
                id="agent-provider"
                value={provider}
                onChange={(event) => setProvider(event.target.value as AgentData['provider'])}
              >
                <option>Claude</option>
                <option>Codex</option>
              </select>
              <label htmlFor="agent-project">Project</label>
              <input
                id="agent-project"
                value={newProject}
                onChange={(event) => setNewProject(event.target.value)}
              />
              <label htmlFor="agent-repository">Repository</label>
              <input
                id="agent-repository"
                value={repository}
                onChange={(event) => setRepository(event.target.value)}
              />
              <label htmlFor="agent-definition">Definition</label>
              <textarea
                id="agent-definition"
                value={definition}
                onChange={(event) => setDefinition(event.target.value)}
              />
              <button className="primary" onClick={addAgent}>
                Create demo agent
              </button>
            </div>
          </section>
        </div>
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
              <label>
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
