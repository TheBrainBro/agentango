import { GitBranch, GitCommitHorizontal } from 'lucide-react';

const environments = [
  { name: 'Work branch', status: 'Current workspace' },
  { name: 'Develop', status: 'Not connected' },
  { name: 'Staging', status: 'Not configured' },
  { name: 'Preproduction', status: 'Not configured' },
  { name: 'Production', status: 'Not connected' },
];

export function EnvironmentsTab() {
  return (
    <div className="inspector-tab-panel" role="tabpanel" aria-label="Environments">
      <div className="simulation-banner">
        <GitBranch size={15} />
        Illustrative workflow only. No Git operations are connected.
      </div>
      <ol className="environment-flow">
        {environments.map((environment, index) => (
          <li key={environment.name}>
            <span className="environment-node">
              <GitCommitHorizontal size={14} />
            </span>
            <span>
              <strong>{environment.name}</strong>
              <small>{environment.status}</small>
            </span>
            {index < environments.length - 1 && <i aria-hidden="true" />}
          </li>
        ))}
      </ol>
    </div>
  );
}

