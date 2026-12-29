import { CircleAlert, CircleCheck, ExternalLink, RefreshCw } from 'lucide-react';
import { Fragment, useCallback, useEffect, useState, type ReactNode } from 'react';

import type { AgentangoApi } from '../api/client';
import type { ApiProvider, GitHubAccount } from '../api/contracts';
import { isReady } from '../agents/providers';

export type IntegrationsApi = Pick<AgentangoApi, 'providers' | 'githubAccount'>;

type Loaded<T> = { data: T; error: null } | { data: null; error: string } | null;

/** Loads when the page opens, and again with Check again: signing in happens in the terminal. */
function useCheck<T>(load: () => Promise<T>) {
  const [state, setState] = useState<Loaded<T>>(null);
  const [checking, setChecking] = useState(false);
  const check = useCallback(() => {
    setChecking(true);
    return load()
      .then((data) => setState({ data, error: null }))
      .catch((error: unknown) => setState({ data: null, error: error instanceof Error ? error.message : 'Agentango could not check it.' }))
      .finally(() => setChecking(false));
  }, [load]);
  useEffect(() => { void check(); }, [check]);
  return { state, checking, check };
}

/** Text with `commands` in it, shown as code. */
function withCode(text: string): ReactNode {
  return text.split('`').map((part, index) => index % 2 ? <code key={index}>{part}</code> : <Fragment key={index}>{part}</Fragment>);
}

function Status({ ready, children }: { ready: boolean; children: ReactNode }) {
  return (
    <div className={`environments-notice ${ready ? '' : 'is-error'}`} role="status">
      {ready ? <CircleCheck size={15} aria-hidden="true" /> : <CircleAlert size={15} aria-hidden="true" />}
      <span>{children}</span>
    </div>
  );
}

function CheckAgain({ checking, onClick }: { checking: boolean; onClick: () => void }) {
  return (
    <div className="integration-actions">
      <button type="button" className="settings-action" disabled={checking} onClick={onClick}>
        <RefreshCw size={14} className={checking ? 'is-spinning' : ''} aria-hidden="true" /> Check again
      </button>
    </div>
  );
}

const providerIntros: Record<string, string> = {
  'claude-code': 'Agents with Claude Code run the claude command of this computer, with its own sign-in. Agentango never sees your credentials.',
  codex: 'Agents with Codex run the codex command of this computer, with its own sign-in. Agentango never sees your credentials.',
};

/** Whether a provider is installed and signed in, and what to do when it is not. */
export function ProviderPage({ api, providerId, name }: { api: IntegrationsApi; providerId: string; name: string }) {
  const load = useCallback(() => api.providers(), [api]);
  const { state, checking, check } = useCheck(load);
  const provider: ApiProvider | undefined = state?.data?.find((item) => item.id === providerId);

  return (
    <div className="settings-group integration-settings">
      <p className="settings-intro">{providerIntros[providerId]}</p>
      {state === null && <small role="status">Checking {name}…</small>}
      {state?.error && <Status ready={false}>{state.error}</Status>}
      {state?.data && !provider && <Status ready={false}>This version of Agentango does not include {name}.</Status>}
      {provider && (
        <>
          <Status ready={isReady(provider)}>{isReady(provider) ? `${name} is ready for your agents.` : withCode(provider.reason ?? `${name} cannot be used.`)}</Status>
          <dl className="about-facts">
            <div><dt>Installed</dt><dd>{provider.available ? 'Yes' : 'No'}</dd></div>
            {provider.version && <div><dt>Version</dt><dd>{provider.version.match(/\d+(\.\d+)+/)?.[0] ?? provider.version}</dd></div>}
            <div><dt>Signed in</dt><dd>{provider.authenticated ? 'Yes' : 'No'}</dd></div>
            {isReady(provider) && <div><dt>Models</dt><dd>{provider.configuration.models.length}</dd></div>}
          </dl>
        </>
      )}
      {state !== null && <CheckAgain checking={checking} onClick={() => void check()} />}
    </div>
  );
}

/** The account of the GitHub CLI, which Agentango uses for pull requests, checks, issues and promotions. */
export function GitHubPage({ api }: { api: IntegrationsApi }) {
  const load = useCallback(() => api.githubAccount(), [api]);
  const { state, checking, check } = useCheck<GitHubAccount>(load);
  const account = state?.data;

  return (
    <div className="settings-group integration-settings">
      <p className="settings-intro">
        Agentango uses the GitHub CLI (<code>gh</code>) of this computer, with its sign-in, to show pull requests,
        checks and issues, and to open the pull requests of the promotions that you approve.
      </p>
      {state === null && <small role="status">Checking GitHub…</small>}
      {state?.error && <Status ready={false}>{state.error}</Status>}
      {account?.problem && <Status ready={false}>{withCode(account.problem.code === 'signed_out' ? 'Run `gh auth login` in your terminal.' : account.problem.message)}</Status>}
      {account?.login && (
        <>
          <Status ready>Signed in to GitHub.</Status>
          <dl className="about-facts">
            <div>
              <dt>Account</dt>
              <dd>{account.url ? <a href={account.url} target="_blank" rel="noreferrer">{account.login} <ExternalLink size={12} aria-hidden="true" /></a> : account.login}</dd>
            </div>
          </dl>
        </>
      )}
      {state !== null && <CheckAgain checking={checking} onClick={() => void check()} />}
    </div>
  );
}
