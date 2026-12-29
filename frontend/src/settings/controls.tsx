import { useId, type ReactNode } from 'react';

/** One block of a settings page: a title, an optional line about it and its rows. Blocks are
 * separated by a line. */
export function SettingsGroup({ title, description, children }: { title?: string; description?: ReactNode; children: ReactNode }) {
  const titleId = useId();
  return (
    <section className="settings-group" aria-labelledby={title ? titleId : undefined}>
      {(title || description) && (
        <div className="settings-group-heading">
          {title && <h4 id={titleId}>{title}</h4>}
          {description && <p>{description}</p>}
        </div>
      )}
      {children}
    </section>
  );
}

/** A setting: what it is on the left, its control on the right. */
export function SettingRow({ label, description, htmlFor, children }: { label: string; description?: ReactNode; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="setting-row">
      <div className="setting-row-text">
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span className="setting-row-label">{label}</span>}
        {description && <small>{description}</small>}
      </div>
      <div className="setting-row-control">{children}</div>
    </div>
  );
}

export function Switch({ id, checked, onChange }: { id: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <button id={id} type="button" role="switch" aria-checked={checked} className={`switch ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}
