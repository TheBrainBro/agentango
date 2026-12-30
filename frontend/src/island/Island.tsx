import { LayoutGrid } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { AgentFace } from '../agents/AgentFace';
import { ProviderLogo } from '../agents/ProviderLogo';
import head from '../brand/head.webp';
import type { IslandState } from '../desktop/island';
import type { IslandBridge } from './bridge';

const empty: IslandState = { working: 0, needYou: 0, projects: [] };

/** Agentango Island: a pill with how many agents work and need the user, which opens into the list of
 * those agents. Choosing one opens it in the main window. */
export function Island({ bridge }: { bridge: IslandBridge }) {
  const [state, setState] = useState<IslandState>(empty);
  const [expanded, setExpanded] = useState(false);
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    const stopState = bridge.onState((next) => setState(next));
    const stopCollapse = bridge.onCollapse(() => setExpanded(false));
    void bridge.ready().then((first) => { if (active && first) setState(first); }).catch(() => undefined);
    return () => {
      active = false;
      stopState();
      stopCollapse();
    };
  }, [bridge]);

  // The window takes the size of what it shows, also when the list changes while open.
  useLayoutEffect(() => {
    const element = content.current;
    if (!element) return;
    const report = () => bridge.resize(expanded, Math.ceil(element.scrollHeight));
    report();
    if (!expanded || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => observer.disconnect();
  }, [bridge, expanded]);

  const agents = state.projects.reduce((total, project) => total + project.agents.length, 0);
  const open = (choice: Parameters<IslandBridge['open']>[0]) => {
    setExpanded(false);
    bridge.open(choice);
  };

  return (
    <div ref={content} className={`island ${expanded ? 'is-expanded' : 'is-collapsed'}${state.needYou > 0 ? ' needs-you' : ''}`}>
      <button type="button" className="island-pill" aria-expanded={expanded} aria-label={expanded ? 'Close Agentango Island' : 'Open Agentango Island'} onClick={() => setExpanded((current) => !current)}>
        <img src={head} width={21} height={16} alt="" />
        <span className="island-count is-working"><i />{state.working} working</span>
        <span className="island-count is-waiting"><i />{state.needYou} {state.needYou === 1 ? 'needs' : 'need'} you</span>
      </button>
      {expanded && (
        <div className="island-panel">
          {agents === 0 && <p className="island-empty">No agent works or needs you now.</p>}
          {state.projects.map((project) => (
            <section key={project.name} aria-label={project.name}>
              <h2>{project.name}</h2>
              <ul>
                {project.agents.map((agent) => (
                  <li key={agent.agentId}>
                    <button type="button" className="island-agent" onClick={() => open({ agentId: agent.agentId, actionId: agent.actionId })}>
                      <AgentFace seed={agent.agentId} status={agent.status} />
                      <span className="island-agent-text">
                        <strong>{agent.name}</strong>
                        <small><ProviderLogo provider={agent.provider} />{agent.detail}</small>
                      </span>
                      <i className={agent.needsYou ? 'is-waiting' : 'is-working'} aria-label={agent.needsYou ? 'Needs you' : 'Working'} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <button type="button" className="island-open" onClick={() => open(null)}><LayoutGrid size={15} />Open Agentango</button>
        </div>
      )}
    </div>
  );
}
