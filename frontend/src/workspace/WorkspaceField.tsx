import type { RepositoryWorktrees } from '../api/contracts';

type WorkspaceFieldProps = {
  ownWorktree: boolean;
  baseBranch: string;
  /** Null while it is not known. */
  worktrees: RepositoryWorktrees | null;
  /** The agents that already work in the folder of the project. */
  sharedWith: string[];
  onChange: (change: { ownWorktree?: boolean; baseBranch?: string }) => void;
};

/** Where a new agent works: its own branch and folder, or the folder of the project. */
export function WorkspaceField({ ownWorktree, baseBranch, worktrees, sharedWith, onChange }: WorkspaceFieldProps) {
  const unavailable = worktrees !== null && !worktrees.available;
  const own = ownWorktree && !unavailable;
  const changes = worktrees?.uncommittedChanges ?? 0;
  return (
    <div className="workspace-field">
      <label className="workspace-toggle">
        <input type="checkbox" checked={own} disabled={unavailable} aria-describedby="agent-workspace-help" onChange={(event) => onChange({ ownWorktree: event.target.checked })} />
        <span>
          <strong>Own branch and folder</strong>
          <small id="agent-workspace-help">
            {unavailable
              ? `${worktrees.reason} The agent will work directly in the project folder.`
              : own
                ? 'It works in a separate copy, a Git worktree. Ignored .env files are copied, and dependencies have to be installed there.'
                : 'It works directly in the project folder, with your uncommitted changes.'}
          </small>
        </span>
      </label>
      {own && worktrees && (
        <div className="form-field">
          <label htmlFor="agent-base-branch">Start from</label>
          <select id="agent-base-branch" value={baseBranch || (worktrees.currentBranch ?? '')} onChange={(event) => onChange({ baseBranch: event.target.value })}>
            {worktrees.currentBranch === null && <option value="">The commit in your folder</option>}
            {worktrees.branches.map((branch) => (
              <option key={branch} value={branch}>{branch === worktrees.currentBranch ? `${branch} (current)` : branch}</option>
            ))}
          </select>
          {changes > 0 && <small>Your folder has {changes} uncommitted {changes === 1 ? 'change' : 'changes'}, which the agent will not see.</small>}
        </div>
      )}
      {!own && sharedWith.length > 0 && (
        <p className="workspace-warning">{sharedWith.join(', ')} already {sharedWith.length === 1 ? 'works' : 'work'} in this folder. Only one agent can work there, so they do not overwrite each other: give this one its own branch and folder, or archive the other.</p>
      )}
    </div>
  );
}
