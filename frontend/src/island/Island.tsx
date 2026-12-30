import { LayoutGrid } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';

import { AgentFace } from '../agents/AgentFace';
import { ProviderLogo } from '../agents/ProviderLogo';
import head from '../brand/head.webp';
import type { IslandState } from '../desktop/island';
import type { IslandBridge, IslandShape } from './bridge';

const empty: IslandState = { working: 0, needYou: 0, projects: [] };
/** Until the app says where the notch is. */
const noShape: IslandShape = { mode: 'rest', bar: 32, gap: 185, width: 185, height: 32, radius: 10, openWidth: 380 };

/** Agentango Island, around the notch. The app decides its mode and size: at rest it shows nothing,
 * with wings it says how many agents need the user, and open it lists the agents that work or need
 * the user. Choosing one opens it in the main window. */
export function Island({ bridge }: { bridge: IslandBridge }) {
  const [state, setState] = useState<IslandState>(empty);
  const [shape, setShape] = useState<IslandShape>(noShape);
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    const stopState = bridge.onState(setState);
    const stopShape = bridge.onShape(setShape);
    void bridge.ready().then((first) => {
      if (!active) return;
      if (first.state) setState(first.state);
      if (first.shape) setShape(first.shape);
    }).catch(() => undefined);
    return () => {
      active = false;
      stopState();
      stopShape();
    };
  }, [bridge]);

  const { bar } = shape;
  // The app opens the island to the height of everything it shows, also when the list changes.
  useLayoutEffect(() => {
    const element = content.current;
    if (!element) return;
    const report = () => bridge.resize(Math.ceil(bar + element.getBoundingClientRect().height));
    report();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => observer.disconnect();
  }, [bridge, bar]);

  const summary = [
    state.working > 0 && `${state.working} working`,
    state.needYou > 0 && `${state.needYou} ${state.needYou === 1 ? 'needs' : 'need'} you`,
  ].filter(Boolean).join(' · ');
  const style = {
    '--bar': `${shape.bar}px`,
    '--gap': `${shape.gap}px`,
    '--width': `${shape.width}px`,
    '--height': `${shape.height}px`,
    '--radius': `${shape.radius}px`,
    '--open-width': `${shape.openWidth}px`,
  } as CSSProperties;
  const open = shape.mode === 'open';

  return (
    <div className={`island is-${shape.mode}`} style={style}>
      <div className="island-shape">
        <div className="island-bar" aria-hidden={shape.mode === 'rest'}>
          <span className="island-wing is-left"><img src={head} width={21} height={16} alt="Agentango" /></span>
          <span className="island-notch" />
          <span className="island-wing is-right">
            {state.needYou > 0 && <span className="island-count is-waiting" aria-label={`${state.needYou} ${state.needYou === 1 ? 'needs' : 'need'} you`}><i />{state.needYou}</span>}
            {state.needYou === 0 && state.working > 0 && <span className="island-count is-working" aria-label={`${state.working} working`}><i />{state.working}</span>}
          </span>
        </div>
        <div ref={content} className="island-panel" aria-hidden={!open} inert={!open}>
          {summary ? <p className="island-summary">{summary}</p> : <p className="island-empty">No agent works or needs you now.</p>}
          {state.projects.map((project) => (
            <section key={project.name} aria-label={project.name}>
              <h2>{project.name}</h2>
              <ul>
                {project.agents.map((agent) => (
                  <li key={agent.agentId}>
                    <button type="button" className="island-agent" onClick={() => bridge.open({ agentId: agent.agentId, actionId: agent.actionId })}>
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
          <button type="button" className="island-open" onClick={() => bridge.open(null)}><LayoutGrid size={15} />Open Agentango</button>
        </div>
      </div>
    </div>
  );
}
