import { CircleAlert, CircleCheck, ExternalLink, KeyRound, LoaderCircle, LogIn } from 'lucide-react';

import { MEMORY_DOCS_URL } from '../memory/MemoryPanel';
import { useBrainBroSettings, type BrainBroApi } from './useBrainBroSettings';

/** The BrainBro of Agentango: optional memory that the agents of every project can use. */
export function BrainBroSection({ api }: { api: BrainBroApi }) {
  const { saved, mode, setMode, url, token, setUrl, setToken, dirty, save, signIn, waiting, check, runCheck, disconnect, busy, loadError, error, notice } = useBrainBroSettings(api);
  const signedIn = saved?.auth === 'oauth';
  const canTest = mode === 'oauth' ? Boolean(saved?.connected) && !saved?.signedOut && url.trim() === saved?.url : Boolean(url.trim()) && (Boolean(token.trim()) || Boolean(saved?.hasToken && saved.auth === 'token'));

  return (
    <section className="settings-section brainbro-settings" aria-labelledby="brainbro-title">
      <div>
        <strong id="brainbro-title">BrainBro memory</strong>
        <small>
          Optional. Agents search and save notes in your BrainBro. Each project chooses whether it uses it, and in which
          collection, in Edit project, Memory.{' '}
          <a href={MEMORY_DOCS_URL} target="_blank" rel="noreferrer">How it works <ExternalLink size={12} aria-hidden="true" /></a>
        </small>
      </div>
      {loadError && <p className="field-error" role="alert">{loadError}</p>}
      {!loadError && !saved && <small>Loading…</small>}
      {saved && (
        <>
          {saved.signedOut && (
            <div className="environments-notice is-error" role="alert">
              <CircleAlert size={15} aria-hidden="true" />
              <span>The BrainBro sign-in expired or was disconnected in BrainBro. Your agents do not use it until you connect again.</span>
            </div>
          )}
          <div className="theme-options" role="group" aria-label="How Agentango connects">
            <button type="button" className={mode === 'oauth' ? 'active' : ''} aria-pressed={mode === 'oauth'} onClick={() => setMode('oauth')}><LogIn size={16} /> Sign in</button>
            <button type="button" className={mode === 'token' ? 'active' : ''} aria-pressed={mode === 'token'} onClick={() => setMode('token')}><KeyRound size={16} /> Personal token</button>
          </div>
          <div className="form-field">
            <label htmlFor="brainbro-url">MCP address</label>
            <input id="brainbro-url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://brainbro.example.com/api/mcp" spellCheck={false} autoComplete="off" />
          </div>
          {mode === 'oauth' ? (
            <>
              <small>
                {signedIn && !saved.signedOut
                  ? 'Signed in with BrainBro. Agentango renews the access by itself.'
                  : 'BrainBro opens in a new tab, where you choose what Agentango may do and which collections it reaches.'}
              </small>
              <div className="brainbro-actions">
                {canTest && <TestButton checking={check?.kind === 'checking'} onClick={() => void runCheck()} />}
                {saved.connected && <button type="button" disabled={busy} onClick={() => void disconnect()}>Disconnect</button>}
                <button type="button" className="primary" disabled={!url.trim() || busy} onClick={() => void signIn()}>
                  {busy && <LoaderCircle size={14} className="spin" aria-hidden="true" />} {signedIn ? 'Connect again' : 'Connect'}
                </button>
              </div>
              {waiting && <small role="status">Waiting for BrainBro. Allow Agentango in the tab that opened, then come back here.</small>}
            </>
          ) : (
            <>
              <div className="form-field">
                <label htmlFor="brainbro-token">Personal token</label>
                <input
                  id="brainbro-token"
                  type="password"
                  value={token}
                  onChange={(event) => setToken(event.target.value)}
                  placeholder={saved.auth === 'token' && saved.hasToken ? 'Saved. Enter a new one to replace it.' : 'brainbro_…'}
                  aria-describedby="brainbro-token-help"
                  spellCheck={false}
                  autoComplete="off"
                />
                <small id="brainbro-token-help">Create it in BrainBro under Settings, AI assistants. It stays on this computer.</small>
              </div>
              <div className="brainbro-actions">
                <TestButton checking={check?.kind === 'checking'} disabled={!canTest} onClick={() => void runCheck()} />
                {saved.connected && <button type="button" disabled={busy} onClick={() => void disconnect()}>Disconnect</button>}
                <button type="button" className="primary" disabled={!dirty || busy} onClick={() => void save()}>{saved.connected && saved.auth === 'token' ? 'Save' : 'Connect'}</button>
              </div>
            </>
          )}
          {check?.kind === 'ok' && (
            <div className="environments-notice" role="status">
              <CircleCheck size={15} aria-hidden="true" />
              <span>Connected. {check.result.tools.length} tools, {check.result.readOnlyTools.length} of them only read and run without asking.</span>
            </div>
          )}
          {check?.kind === 'failed' && (
            <div className="environments-notice is-error" role="alert">
              <CircleAlert size={15} aria-hidden="true" />
              <span>{check.message}</span>
            </div>
          )}
          {notice && (
            <div className="environments-notice is-neutral" role="status">
              <span>{notice}</span>
            </div>
          )}
          {error && <span className="field-error" role="alert">{error}</span>}
        </>
      )}
    </section>
  );
}

function TestButton({ checking, disabled = false, onClick }: { checking: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={disabled || checking} onClick={onClick}>
      {checking && <LoaderCircle size={14} className="spin" aria-hidden="true" />} Test connection
    </button>
  );
}
