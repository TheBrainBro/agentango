import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { fixtureItem } from '../test/fixtures';
import { CoordinationDialog } from './CoordinationDialog';

const agents = new Map([['agent-campaign', { name: 'Campaign engineer', busy: false }], ['agent-review', { name: 'Independent reviewer', busy: false }]]);
const props = { agents, onAction: vi.fn(), onClose: vi.fn() };

describe('CoordinationDialog', () => {
  it('says that what was sent once does not repeat, and when its arrow goes away', () => {
    const { rerender } = render(<CoordinationDialog {...props} item={{ ...fixtureItem, kind: 'review' }} />);
    expect(screen.getByText('Sent once, not after each turn. Its arrow goes away when Independent reviewer completes it, or when it is declined, rejected or cancelled.')).toBeInTheDocument();

    rerender(<CoordinationDialog {...props} item={{ ...fixtureItem, kind: 'message' }} />);
    expect(screen.getByText('Sent once, not after each turn. Its arrow goes away when Independent reviewer receives it.')).toBeInTheDocument();
  });

  it('does not say it for what a relationship that lasts sent', () => {
    render(<CoordinationDialog {...props} item={{ ...fixtureItem, kind: 'review', requestedBy: 'relationship', relationshipId: 'relationship-1' }} />);
    expect(screen.queryByText(/Sent once/)).not.toBeInTheDocument();
  });
});
