import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { fixtureProvider } from '../test/fixtures';
import { GitHubPage, ProviderPage, type IntegrationsApi } from './IntegrationPages';

function fakeApi(fields: Partial<IntegrationsApi> = {}): IntegrationsApi {
  return {
    providers: vi.fn(async () => [fixtureProvider(), fixtureProvider({ id: 'codex', name: 'Codex', authenticated: false, version: 'codex-cli 0.80.0', reason: 'Run `codex login` in your terminal.', configuration: { models: [] } })]),
    githubAccount: vi.fn(async () => ({ login: 'octocat', url: 'https://github.com/octocat', problem: null })),
    ...fields,
  };
}

describe('integration pages', () => {
  it('shows a provider that is ready, with its version and models', async () => {
    render(<ProviderPage api={fakeApi()} providerId="claude-code" name="Claude Code" />);
    expect(await screen.findByText('Claude Code is ready for your agents.')).toBeInTheDocument();
    expect(screen.getByText('2.1.346')).toBeInTheDocument();
    expect(screen.getByText('Models').nextSibling).toHaveTextContent('1');
  });

  it('says how to sign in to a provider, and checks again', async () => {
    const api = fakeApi();
    render(<ProviderPage api={api} providerId="codex" name="Codex" />);
    const status = await screen.findByText(/in your terminal/);
    expect(within(status).getByText('codex login').tagName).toBe('CODE');
    expect(screen.getByText('Signed in').nextSibling).toHaveTextContent('No');

    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(api.providers).toHaveBeenCalledTimes(2);
  });

  it('shows the GitHub account, or how to sign in', async () => {
    const { unmount } = render(<GitHubPage api={fakeApi()} />);
    expect(await screen.findByRole('link', { name: 'octocat' })).toHaveAttribute('href', 'https://github.com/octocat');
    unmount();

    render(<GitHubPage api={fakeApi({ githubAccount: vi.fn(async () => ({ login: null, url: null, problem: { code: 'signed_out', message: 'Sign in with gh auth login to see GitHub here.' } })) })} />);
    expect(within(await screen.findByText(/in your terminal/)).getByText('gh auth login').tagName).toBe('CODE');
  });

  it('says when the check fails', async () => {
    render(<GitHubPage api={fakeApi({ githubAccount: vi.fn(async () => { throw new Error('The local API is not running.'); }) })} />);
    expect(await screen.findByText('The local API is not running.')).toBeInTheDocument();
  });
});
