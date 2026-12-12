import { FolderPlus } from 'lucide-react';
import { useState, type FormEvent } from 'react';

import type { AgentangoApi } from '../api/client';

type Props = {
  api: AgentangoApi;
  onComplete: () => Promise<void>;
};

export function Onboarding({ api, onComplete }: Props) {
  const [projectName, setProjectName] = useState('');
  const [localPath, setLocalPath] = useState('');
  const [agentName, setAgentName] = useState('');
  const [instruction, setInstruction] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (![projectName, localPath, agentName, instruction].every((value) => value.trim())) return;
    setSubmitting(true);
    setError(null);
    try {
      const providers = await api.providers();
      const provider = providers.find((candidate) => candidate.available && candidate.authenticated);
      if (!provider) throw new Error(providers[0]?.reason ?? 'No local agent provider is available.');
      const project = await api.createProject({ name: projectName.trim(), slug: slugify(projectName) });
      const repository = await api.createRepository(project.id, {
        name: repositoryNameFromPath(localPath),
        localPath: localPath.trim(),
      });
      const agent = await api.createAgent(project.id, { repositoryId: repository.id, name: agentName.trim(), provider: provider.name, definition: instruction.trim() });
      await api.startSession(project.id, agent.id, instruction.trim(), crypto.randomUUID());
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
