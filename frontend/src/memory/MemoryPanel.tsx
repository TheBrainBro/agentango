import { CircleAlert, CircleCheck, ExternalLink, LoaderCircle } from 'lucide-react';

import type { MemoryEditor } from './useMemoryEditor';

export const MEMORY_DOCS_URL = 'https://github.com/TheBrainBro/agentango/blob/develop/docs/memory.md';

/** The BrainBro of a project: optional memory that its agents read and write through MCP. */
export function MemoryPanel({ editor }: { editor: MemoryEditor }) {
  const { saved, url, token, setUrl, setToken, check, runCheck, disconnect, disconnecting, loadError, error } = editor;

  if (loadError) return <p className="field-error" role="alert">{loadError}</p>;
  if (!saved) return <p className="environments-hint">Loading the memory settings…</p>;

  const canCheck = Boolean(url.trim()) && (Boolean(token.trim()) || saved.hasToken);

  return (
    <div className="environments-panel memory-panel">
      <p className="environments-hint">
        Connect a BrainBro to let the agents of this project search and save notes there. It is optional: without it,
        nothing changes. Agents read without asking, and anything that writes waits for your approval.{' '}
        <a href={MEMORY_DOCS_URL} target="_blank" rel="noreferrer">How it works <ExternalLink size={12} aria-hidden="true" /></a>
      </p>

      <section className="environments-section" aria-labelledby="memory-connection">
        <h3 id="memory-connection" className="section-eyebrow">BrainBro</h3>
        <div className="form-field">
          <label htmlFor="memory-url">MCP address</label>
          <input id="memory-url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://brainbro.example.com/api/mcp" spellCheck={false} autoComplete="off" />
        </div>
        <div className="form-field">
          <label htmlFor="memory-token">Personal token</label>
          <input
            id="memory-token"
            type="password"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            placeholder={saved.hasToken ? 'Saved. Enter a new one to replace it.' : 'brainbro_…'}
            aria-describedby="memory-token-help"
            spellCheck={false}
            autoComplete="off"
          />
          <small id="memory-token-help">
            Create it in BrainBro under Settings, AI assistants, and limit it to the collections of this project. It stays on
            this computer.
          </small>
        </div>
        <div className="environments-yaml-actions">
          <button type="button" disabled={!canCheck || check?.kind === 'checking'} onClick={() => void runCheck()}>
            {check?.kind === 'checking' && <LoaderCircle size={14} className="spin" aria-hidden="true" />} Test connection
          </button>
          {saved.connected && <button type="button" disabled={disconnecting} onClick={() => void disconnect()}>Disconnect</button>}
        </div>
        {check?.kind === 'ok' && (
          <div className="environments-notice" role="status">
            <CircleCheck size={15} aria-hidden="true" />
            <span>
              Connected. {check.result.tools.length} tools, {check.result.readOnlyTools.length} of them only read and run without
              asking.
            </span>
          </div>
        )}
        {check?.kind === 'failed' && (
          <div className="environments-notice is-error" role="alert">
            <CircleAlert size={15} aria-hidden="true" />
            <span>{check.message}</span>
          </div>
        )}
      </section>

      {error && <span className="field-error" role="alert">{error}</span>}
    </div>
  );
}
