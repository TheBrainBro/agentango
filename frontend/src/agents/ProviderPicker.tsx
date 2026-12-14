import { useId } from 'react';

import type { ApiProvider } from '../api/contracts';
import type { AgentProvider } from '../types/canvas';
import { ProviderLogo } from './ProviderLogo';
import { isReady } from './providers';

type ProviderPickerProps = {
  providers: ApiProvider[];
  value: string;
  onChange: (provider: AgentProvider) => void;
};

/** One card for each provider. The ones that cannot be used say why. */
export function ProviderPicker({ providers, value, onChange }: ProviderPickerProps) {
  const name = useId();
  return (
    <fieldset className="provider-picker">
      <legend>Provider</legend>
      {providers.length === 0 && <p className="provider-checking" role="status">Looking for the providers on this computer…</p>}
      {providers.map((provider) => {
        const usable = isReady(provider);
        return (
          <label key={provider.id} className="provider-card">
            <input type="radio" name={name} value={provider.name} checked={usable && provider.name === value} disabled={!usable} onChange={() => onChange(provider.name as AgentProvider)} />
            <ProviderLogo provider={provider.name as AgentProvider} />
            <span>
              <strong>{provider.name}</strong>
              <small>{provider.reason ?? provider.version?.match(/\d+(\.\d+)+/)?.[0] ?? 'Ready'}</small>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}
