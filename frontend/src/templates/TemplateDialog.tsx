import { AlertCircle, Trash2, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';

import { isReady } from '../agents/providers';
import type { AgentangoApi } from '../api/client';
import type { AgentGroup, ApiProvider, ApprovalMode, Template } from '../api/contracts';
import { useEscape } from '../menu/useEscape';
import { newAgentPreferences } from '../preferences/preferences';
import { freeName } from './group';
import { GroupPreview } from './GroupPreview';

export type TemplateProject = {
  id: string;
  name: string;
  repositories: { id: string; name: string }[];
  /** The names of its agents, which a new one cannot repeat. */
  agentNames: string[];
};

type TemplateDialogProps = {
  api: AgentangoApi;
  projects: TemplateProject[];
  initialProject: string;
  providers: ApiProvider[];
  /** The approvals of the agents that were saved without them. */
  defaultApprovals: ApprovalMode;
  submitting: boolean;
  error: string | null;
  onCreate: (projectId: string, repositoryId: string, group: AgentGroup) => void;
  onCancel: () => void;
};

/** What the user changed of an agent of the template, by its key. */
type Changes = Record<string, { name?: string; provider?: string }>;

export function TemplateDialog({ api, projects, initialProject, providers, defaultApprovals, submitting, error, onCreate, onCancel }: TemplateDialogProps) {
  useEscape(onCancel);

  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [projectId, setProjectId] = useState(initialProject);
  const [repositoryId, setRepositoryId] = useState<string | null>(null);
  const [changes, setChanges] = useState<Changes>({});

  useEffect(() => {
    let active = true;
    api.templates().then((loaded) => {
      if (!active) return;
      setTemplates(loaded);
      setSelected((current) => current ?? loaded[0]?.id ?? null);
    }, (reason: unknown) => { if (active) setProblem(messageOf(reason)); });
    return () => { active = false; };
  }, [api]);

  const template = templates?.find((item) => item.id === selected);
  const project = projects.find((item) => item.id === projectId) ?? projects[0];
  const repository = project?.repositories.find((item) => item.id === repositoryId) ?? project?.repositories[0];
  const ready = providers.filter(isReady);

  const taken = [...(project?.agentNames ?? [])];
  const agents = (template?.agents ?? []).map((agent) => {
    const suggested = freeName(agent.name, taken);
    taken.push(suggested);
    const change = changes[agent.key] ?? {};
    const provider = change.provider ?? (ready.some((item) => item.name === agent.provider) ? agent.provider! : ready[0]?.name ?? '');
    // The model and the effort are the ones of the provider that it was saved with.
    const defaults = newAgentPreferences(providers.find((item) => item.name === provider)?.configuration.models ?? [], defaultApprovals);
    const preferences = provider !== agent.provider ? defaults : agent.approvalMode ? {} : { approvalMode: defaults.approvalMode };
    return { ...agent, ...preferences, name: change.name ?? suggested, provider };
  });
  const complete = Boolean(template && repository) && agents.every((agent) => agent.name.trim() && agent.provider);

  const change = (key: string, fields: Changes[string]) => setChanges((current) => ({ ...current, [key]: { ...current[key], ...fields } }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!complete || submitting || !template || !project || !repository) return;
    onCreate(project.id, repository.id, { agents: agents.map((agent) => ({ ...agent, name: agent.name.trim() })), relationships: template.relationships });
  };

  const remove = async (id: string) => {
    setProblem(null);
    try {
      await api.deleteTemplate(id);
      const left = (templates ?? []).filter((item) => item.id !== id);
      setTemplates(left);
      setDeleting(null);
      setSelected((current) => current === id ? left[0]?.id ?? null : current);
    } catch (reason) {
      setProblem(messageOf(reason));
    }
  };

  const shownError = error ?? problem;
  return (
    <div className="overlay">
      <section className="dialog template-dialog" role="dialog" aria-modal="true" aria-labelledby="template-title">
        <header>
          <div><strong id="template-title">New from template</strong><small>Creates the agents and the arrows between them. You can change everything later.</small></div>
          <button type="button" aria-label="Close" onClick={onCancel}><X size={18} /></button>
        </header>
        <form className="body" onSubmit={submit}>
          <fieldset className="template-list">
            <legend className="sr-only">Template</legend>
            {!templates && !problem && <p className="empty-state">Loading…</p>}
            {templates?.map((item) => (
              <div key={item.id} className="template-option">
                <label>
                  <input className="sr-only" type="radio" name="template" checked={item.id === selected} onChange={() => { setSelected(item.id); setChanges({}); }} />
                  <GroupPreview agents={item.agents} relationships={item.relationships} />
                  <strong>{item.name}</strong>
                  {item.description && <small>{item.description}</small>}
                </label>
                {!item.builtIn && (deleting === item.id
                  ? <button type="button" className="template-delete is-sure" onClick={() => void remove(item.id)}>Delete?</button>
                  : <button type="button" className="template-delete" aria-label={`Delete the template ${item.name}`} onClick={() => setDeleting(item.id)}><Trash2 size={14} /></button>)}
              </div>
            ))}
          </fieldset>
          {templates && <p className="template-hint">To save your own, hold Shift and drag over several agents of the canvas, and then right-click them.</p>}
          {template && (
            <>
              <div className="form-pair">
                {projects.length > 1 && (
                  <div className="form-field">
                    <label htmlFor="template-project">Project</label>
                    <select id="template-project" value={project?.id ?? ''} onChange={(event) => { setProjectId(event.target.value); setRepositoryId(null); }}>
                      {projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                  </div>
                )}
                {project && project.repositories.length > 1 && (
                  <div className="form-field">
                    <label htmlFor="template-repository">Codebase</label>
                    <select id="template-repository" value={repository?.id ?? ''} onChange={(event) => setRepositoryId(event.target.value)}>
                      {project.repositories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                  </div>
                )}
              </div>
              <div className="template-agents" role="group" aria-label="Agents">
                {agents.map((agent, index) => (
                  <div key={agent.key} className="template-agent">
                    <input aria-label={`Name of agent ${index + 1}`} value={agent.name} maxLength={200} onChange={(event) => change(agent.key, { name: event.target.value })} />
                    <select aria-label={`Provider of ${agent.name}`} value={agent.provider} onChange={(event) => change(agent.key, { provider: event.target.value })}>
                      {!agent.provider && <option value="">No provider is ready</option>}
                      {ready.map((provider) => <option key={provider.name} value={provider.name}>{provider.name}</option>)}
                    </select>
                  </div>
                ))}
              </div>
              <p className="simulation-note">
                {project && !repository ? 'This project has no folder. Add it from Edit project first.' : 'Each agent gets its own branch and folder. They stay idle until you write to the first one.'}
              </p>
            </>
          )}
          {shownError && <p className="relationship-error" role="alert"><AlertCircle size={15} />{shownError}</p>}
          <div className="dialog-actions">
            <button type="button" onClick={onCancel}>Cancel</button>
            <button className="primary" type="submit" disabled={!complete || submitting}>{submitting ? 'Creating…' : agents.length === 1 ? 'Create agent' : `Create ${agents.length || ''} agents`}</button>
          </div>
        </form>
      </section>
    </div>
  );
}

function messageOf(reason: unknown): string {
  return reason instanceof Error ? reason.message : 'The templates could not be loaded.';
}
