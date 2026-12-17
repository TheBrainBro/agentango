import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { inDesktopApp, notifyDesktop } from '../notifications/desktop';
import { DesktopNotificationsSection } from './DesktopNotificationsSection';

vi.mock('../notifications/desktop', () => ({ inDesktopApp: vi.fn(), notifyDesktop: vi.fn() }));

describe('Desktop notifications setting', () => {
  beforeEach(() => {
    vi.mocked(inDesktopApp).mockReturnValue(true);
    vi.mocked(notifyDesktop).mockReset();
  });

  it('is not shown in the browser', () => {
    vi.mocked(inDesktopApp).mockReturnValue(false);
    render(<DesktopNotificationsSection />);

    expect(screen.queryByText('Desktop notifications')).toBeNull();
  });

  it('sends a test notification', async () => {
    vi.mocked(notifyDesktop).mockResolvedValue(true);
    render(<DesktopNotificationsSection />);

    fireEvent.click(screen.getByRole('button', { name: 'Send a test' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Sent.');
    expect(notifyDesktop).toHaveBeenCalledWith('Agentango', 'Notifications work.');
  });

  it('says where to allow them when macOS does not', async () => {
    vi.mocked(notifyDesktop).mockResolvedValue(false);
    render(<DesktopNotificationsSection />);

    fireEvent.click(screen.getByRole('button', { name: 'Send a test' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Allow them in System Settings, Notifications.');
  });
});
