import { FolderPlus } from 'lucide-react';
import { useState, type FormEvent } from 'react';

import type { AgentangoApi } from '../api/client';

type Props = {
  api: AgentangoApi;
  onComplete: () => Promise<void>;
};

export function Onboarding({ api, onComplete }: Props) {
  const [projectName, setProjectName] = useState('');
  const [repositoryName, setRepositoryName] = useState('');
  const [localPath, setLocalPath] = useState('');
  const [agentName, setAgentName] = useState('');
  const [instruction, setInstruction] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (![projectName, repositoryName, localPath, agentName, instruction].every((value) => value.trim())) return;
    setSubmitting(true);
    setError(null);
    try {
      const project = await api.createProject({ name: projectName.trim(), slug: slugify(projectName) });
      const repository = await api.createRepository(project.id, { name: repositoryName.trim(), localPath: localPath.trim() });
      const agent = await api.createAgent(project.id, { repositoryId: repository.id, name: agentName.trim(), definition: instruction.trim() });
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
      <h1>Create your local workspace</h1>
      <p>Django will store the project, repository, agent and runtime history locally.</p>
      {error && <div className="canvas-notice" role="alert">{error}</div>}
      <form className="onboarding-form" onSubmit={(event) => void submit(event)}>
        <label>Project name<input value={projectName} onChange={(event) => setProjectName(event.target.value)} required /></label>
        <label>Repository name<input value={repositoryName} onChange={(event) => setRepositoryName(event.target.value)} required /></label>
        <label>Absolute repository path<input value={localPath} onChange={(event) => setLocalPath(event.target.value)} placeholder="/Users/name/Workspace/project" required /></label>
        <label>First agent name<input value={agentName} onChange={(event) => setAgentName(event.target.value)} required /></label>
        <label>Initial instruction<textarea value={instruction} onChange={(event) => setInstruction(event.target.value)} required /></label>
        <button className="primary" type="submit" disabled={submitting}>{submitting ? 'Creating...' : 'Create workspace'}</button>
      </form>
    </div>
  );
}

function slugify(value: string): string {
  return value.trim().toLowerCase().replaceAll(/[^a-z0-9]+/g, '-').replaceAll(/^-|-$/g, '');
}
