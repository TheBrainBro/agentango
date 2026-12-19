import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ProviderLogo } from './ProviderLogo';

describe('provider icon', () => {
  it('uses a generic icon instead of the logos of the providers', () => {
    for (const provider of ['Claude Code', 'Codex', 'Another']) {
      const { container, unmount } = render(<ProviderLogo provider={provider} />);
      expect(container.querySelector('svg')).toHaveClass('lucide-square-terminal');
      unmount();
    }
    const { container } = render(<ProviderLogo provider="Simulator" />);
    expect(container.querySelector('svg')).toHaveClass('lucide-flask-conical');
  });
});
