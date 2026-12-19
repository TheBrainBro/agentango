import { FlaskConical, SquareTerminal } from 'lucide-react';

import type { AgentProvider } from '../types/canvas';

/* A generic icon for every provider, next to its name. The brand guidelines of Anthropic and OpenAI
 * do not allow their logos in another app without their permission (docs/branding.md). */
export function ProviderLogo({ provider }: { provider: AgentProvider }) {
  const className = `provider-logo provider-${provider.toLowerCase().replaceAll(' ', '-')}`;
  const Icon = provider === 'Simulator' ? FlaskConical : SquareTerminal;
  return <Icon className={className} aria-hidden="true" />;
}
