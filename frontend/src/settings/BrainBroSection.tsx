import { CircleAlert, CircleCheck, ExternalLink, LoaderCircle } from 'lucide-react';

import { MEMORY_DOCS_URL } from '../memory/MemoryPanel';
import { useBrainBroSettings, type BrainBroApi } from './useBrainBroSettings';

/** The BrainBro of Agentango: optional memory that the agents of every project can use. */
export function BrainBroSection({ api }: { api: BrainBroApi }) {
  const { saved, url, token, setUrl, setToken, dirty, save, check, runCheck, disconnect, busy, loadError, error } = useBrainBroSettings(api);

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
          <div className="form-field">
            <label htmlFor="brainbro-url">MCP address</label>
            <input id="brainbro-url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://brainbro.example.com/api/mcp" spellCheck={false} autoComplete="off" />
          </div>
          <div className="form-field">
            <label htmlFor="brainbro-token">Personal token</label>
            <input
              id="brainbro-token"
              type="password"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder={saved.hasToken ? 'Saved. Enter a new one to replace it.' : 'brainbro_…'}
              aria-describedby="brainbro-token-help"
              spellCheck={false}
              autoComplete="off"
            />
            <small id="brainbro-token-help">Create it in BrainBro under Settings, AI assistants. It stays on this computer.</small>
          </div>
          <div className="brainbro-actions">
            <button type="button" disabled={!url.trim() || (!token.trim() && !saved.hasToken) || check?.kind === 'checking'} onClick={() => void runCheck()}>
              {check?.kind === 'checking' && <LoaderCircle size={14} className="spin" aria-hidden="true" />} Test connection
            </button>
            {saved.connected && <button type="button" disabled={busy} onClick={() => void disconnect()}>Disconnect</button>}
            <button type="button" className="primary" disabled={!dirty || busy} onClick={() => void save()}>{saved.connected ? 'Save' : 'Connect'}</button>
          </div>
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
          {error && <span className="field-error" role="alert">{error}</span>}
        </>
      )}
    </section>
  );
}
