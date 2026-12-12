import { FolderPlus } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import type { AgentangoApi } from '../api/client';
import type { ApiProvider, ApprovalMode } from '../api/contracts';

type Props = {
  api: AgentangoApi;
  onComplete: () => Promise<void>;
};

export function Onboarding({ api, onComplete }: Props) {
  const [projectName, setProjectName] = useState('');
  const [localPath, setLocalPath] = useState('');
  const [agentName, setAgentName] = useState('');
  const [instruction, setInstruction] = useState('');
  const [providers, setProviders] = useState<ApiProvider[]>([]);
  const [providerName, setProviderName] = useState('');
  const [model, setModel] = useState('');
  const [reasoningEffort, setReasoningEffort] = useState('');
  const [approvalMode, setApprovalMode] = useState<ApprovalMode>('ask');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // What earlier attempts already created, so trying again does not clash with it.
  const created = useRef<{ project?: { id: string; name: string }; repositories: Array<{ id: string; name: string; path: string }>; started: boolean }>({ repositories: [], started: false });
  const selectedProvider = providers.find((provider) => provider.name === providerName);

  useEffect(() => {
    void api.providers().then((availableProviders) => {
      setProviders(availableProviders);
      setProviderName(availableProviders.find((provider) => provider.available && provider.authenticated)?.name ?? availableProviders[0]?.name ?? '');
    }).catch((caught: unknown) => setError(caught instanceof Error ? caught.message : 'Providers could not be loaded.'));
  }, [api]);

  const ensureProject = async (): Promise<string> => {
    const name = projectName.trim();
    if (created.current.project?.name !== name) {
      const project = await api.createProject({ name, slug: slugify(name) });
      created.current = { project: { id: project.id, name }, repositories: [], started: false };
    }
    return created.current.project!.id;
  };

  const ensureRepository = async (projectId: string): Promise<string> => {
    const { repositories } = created.current;
    const path = localPath.trim();
    const existing = repositories.find((repository) => repository.path === path);
    if (existing) return existing.id;
    const baseName = repositoryNameFromPath(path);
    // A corrected path often ends in the same folder name, which is unique in the project.
    const name = repositories.some((repository) => repository.name === baseName) ? `${baseName}-${repositories.length + 1}` : baseName;
    const repository = await api.createRepository(projectId, { name, localPath: path });
    repositories.push({ id: repository.id, name, path });
    return repository.id;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (![projectName, localPath, agentName, instruction].every((value) => value.trim())) return;
    setSubmitting(true);
    setError(null);
    try {
      const provider = providers.find((candidate) => candidate.name === providerName);
      if (!provider) throw new Error(providers[0]?.reason ?? 'No local agent provider is available.');
      if (!created.current.started) {
        const projectId = await ensureProject();
        const repositoryId = await ensureRepository(projectId);
        const agent = await api.createAgent(projectId, { repositoryId, name: agentName.trim(), provider: provider.name, model, reasoningEffort, approvalMode, definition: instruction.trim() });
        try {
          await api.startSession(projectId, agent.id, instruction.trim(), crypto.randomUUID());
        } catch (caught) {
          await api.deleteAgent(projectId, agent.id).catch(() => undefined);
          throw caught;
        }
        created.current.started = true;
      }
      await onComplete();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The local workspace could not be created.');
      setSubmitting(false);
    }
  };

  return (
    <div className="mode-empty onboarding">
      <FolderPlus size={32} />
      <h1>Create your first project</h1>
      <p>Add a local codebase and start your first agent.</p>
      {error && <div className="canvas-notice" role="alert">{error}</div>}
      <form className="onboarding-form" onSubmit={(event) => void submit(event)}>
        <div className="onboarding-field">
          <label htmlFor="onboarding-project-name">Project name</label>
          <input id="onboarding-project-name" value={projectName} onChange={(event) => setProjectName(event.target.value)} placeholder="My Project" aria-describedby="onboarding-project-name-help" required />
          <small id="onboarding-project-name-help">How this project will appear</small>
        </div>
        <div className="onboarding-field">
          <label htmlFor="onboarding-project-location">Project location</label>
          <input id="onboarding-project-location" value={localPath} onChange={(event) => setLocalPath(event.target.value)} placeholder="/Users/name/my-project" aria-describedby="onboarding-project-location-help" required />
          <small id="onboarding-project-location-help">The folder on this computer that contains your code.</small>
        </div>
        <div className="onboarding-field">
          <label htmlFor="onboarding-provider">Agent provider</label>
          <select id="onboarding-provider" value={providerName} onChange={(event) => { setProviderName(event.target.value); setModel(''); setReasoningEffort(''); }} required>
            {providers.map((provider) => <option key={provider.id} value={provider.name} disabled={!provider.available || !provider.authenticated}>{provider.name}{provider.available && provider.authenticated ? '' : ' (unavailable)'}</option>)}
          </select>
          <small>{selectedProvider?.reason ?? 'The runtime that will power the first agent.'}</small>
        </div>
        <div className="runtime-preferences">
          <div className="onboarding-field"><label htmlFor="onboarding-model">Model</label><select id="onboarding-model" value={model} onChange={(event) => setModel(event.target.value)}>{selectedProvider?.configuration.models.map((option) => <option key={option.id || 'default'} value={option.id}>{option.name}</option>)}</select></div>
          <div className="onboarding-field"><label htmlFor="onboarding-effort">Reasoning effort</label><select id="onboarding-effort" value={reasoningEffort} onChange={(event) => setReasoningEffort(event.target.value)}>{selectedProvider?.configuration.reasoningEfforts.map((option) => <option key={option || 'default'} value={option}>{option || 'Provider default'}</option>)}</select></div>
          <div className="onboarding-field"><label htmlFor="onboarding-approvals">Approvals</label><select id="onboarding-approvals" value={approvalMode} onChange={(event) => setApprovalMode(event.target.value as ApprovalMode)}><option value="ask">Ask every time</option><option value="auto_review">Auto review safe actions</option></select></div>
        </div>
        <div className="onboarding-field">
          <label htmlFor="onboarding-agent-name">Agent name</label>
          <input id="onboarding-agent-name" value={agentName} onChange={(event) => setAgentName(event.target.value)} placeholder="Backend developer" aria-describedby="onboarding-agent-name-help" required />
          <small id="onboarding-agent-name-help">A short name to identify this agent</small>
        </div>
        <div className="onboarding-field">
          <label htmlFor="onboarding-instruction">What should this agent do first?</label>
          <textarea id="onboarding-instruction" value={instruction} onChange={(event) => setInstruction(event.target.value)} placeholder="Review the project and propose the next implementation steps." aria-describedby="onboarding-instruction-help" required />
          <small id="onboarding-instruction-help">This becomes the agent's first task.</small>
        </div>
        <button className="primary" type="submit" disabled={submitting}>{submitting ? 'Creating project...' : 'Create project'}</button>
      </form>
    </div>
  );
}

function slugify(value: string): string {
  return value.trim().toLowerCase().replaceAll(/[^a-z0-9]+/g, '-').replaceAll(/^-|-$/g, '');
}

export function repositoryNameFromPath(value: string): string {
  const normalized = value.trim().replaceAll('\\', '/').replace(/\/+$/, '');
  return normalized.split('/').pop() || 'repository';
}
