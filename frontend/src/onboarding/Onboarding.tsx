import { useCallback, useRef, useState, type FormEvent } from 'react';

import type { AgentangoApi } from '../api/client';
import { ProviderPicker } from '../agents/ProviderPicker';
import { isReady, selectedAfterCheck } from '../agents/providers';
import { useProviders } from '../agents/useProviders';
import type { ApiProvider } from '../api/contracts';
import { Dancer } from '../brand/Dancer';
import { PreferencePicker } from '../preferences/PreferencePicker';
import { preferencesOf } from '../preferences/preferences';
import { projectSlug } from '../projects/slug';

type Props = {
  api: AgentangoApi;
  onComplete: () => Promise<void>;
};

export function Onboarding({ api, onComplete }: Props) {
  const [projectName, setProjectName] = useState('');
  const [localPath, setLocalPath] = useState('');
  const [agentName, setAgentName] = useState('');
  const [instruction, setInstruction] = useState('');
  // Together, because the preferences are of that provider.
  const [{ providerName, preferences }, setChoice] = useState({ providerName: '', preferences: preferencesOf({}) });
  const [error, setError] = useState<string | null>(null);
  const [providersError, setProvidersError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // What earlier attempts already created, so trying again does not clash with it.
  const created = useRef<{ project?: { id: string; name: string }; repositories: Array<{ id: string; name: string; path: string }>; started: boolean }>({ repositories: [], started: false });

  const updateProvider = useCallback((usable: string[], after: ApiProvider[]) => {
    setProvidersError(null);
    setChoice((current) => {
      const name = selectedAfterCheck(current.providerName, usable, after) || (after[0]?.name ?? '');
      return name === current.providerName ? current : { providerName: name, preferences: preferencesOf({}) };
    });
  }, []);
  const showProvidersError = useCallback((caught: unknown) => setProvidersError(caught instanceof Error ? caught.message : 'Providers could not be loaded.'), []);
  const { providers } = useProviders(api, { choosing: true, onChecked: updateProvider, onError: showProvidersError });
  const selectedProvider = providers.find((provider) => provider.name === providerName);

  const ensureProject = async (): Promise<string> => {
    const name = projectName.trim();
    if (created.current.project?.name !== name) {
      const project = await api.createProject({ name, slug: projectSlug(name) });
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
    setError(null);
    // Before anything is created, because the first task could not start. The next check clears it.
    if (!selectedProvider || !isReady(selectedProvider)) {
      setProvidersError(providers.length === 0 ? 'The providers on this computer are not loaded yet. Try again in a moment.' : selectedProvider?.reason ?? 'Choose a provider that is ready.');
      return;
    }
    setSubmitting(true);
    try {
      if (!created.current.started) {
        const projectId = await ensureProject();
        const repositoryId = await ensureRepository(projectId);
        const { available } = await api.repositoryWorktrees(projectId, repositoryId);
        const agent = await api.createAgent(projectId, { repositoryId, name: agentName.trim(), provider: selectedProvider.name, ...preferences, workspaceMode: available ? 'worktree' : 'folder', definition: instruction.trim() });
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
      <Dancer />
      <h1>Create your first project</h1>
      <p>Add a local codebase and start your first agent.</p>
      {(error ?? providersError) && <div className="canvas-notice" role="alert">{error ?? providersError}</div>}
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
        <ProviderPicker providers={providers} value={providerName} onChange={(provider) => setChoice({ providerName: provider, preferences: preferencesOf({}) })} />
        <div className="onboarding-field">
          <label htmlFor="onboarding-agent-name">Agent name</label>
          <input id="onboarding-agent-name" value={agentName} onChange={(event) => setAgentName(event.target.value)} placeholder="Backend developer" aria-describedby="onboarding-agent-name-help" required />
          <small id="onboarding-agent-name-help">A short name to identify this agent</small>
        </div>
        <div className="onboarding-field">
          <label htmlFor="onboarding-instruction">What should this agent do first?</label>
          <div className="task-box">
            <textarea id="onboarding-instruction" value={instruction} onChange={(event) => setInstruction(event.target.value)} placeholder="Review the project and propose the next implementation steps." aria-describedby="onboarding-instruction-help" required />
            <PreferencePicker preferences={preferences} models={selectedProvider?.configuration.models ?? []} onChange={(next) => setChoice((current) => ({ ...current, preferences: next }))} />
          </div>
          <small id="onboarding-instruction-help">This becomes the agent's first task.</small>
        </div>
        <button className="primary" type="submit" disabled={submitting}>{submitting ? 'Creating project...' : 'Create project'}</button>
      </form>
    </div>
  );
}

export function repositoryNameFromPath(value: string): string {
  const normalized = value.trim().replaceAll('\\', '/').replace(/\/+$/, '');
  return normalized.split('/').pop() || 'repository';
}
