import { BellRing } from 'lucide-react';
import { useState } from 'react';

import { inDesktopApp, notifyDesktop } from '../notifications/desktop';

type TestResult = 'sent' | 'blocked' | null;

/** Only in the desktop app: the browser has no notifications of its own here. */
export function DesktopNotificationsSection() {
  const [result, setResult] = useState<TestResult>(null);
  if (!inDesktopApp()) return null;

  const sendTest = async () => {
    setResult((await notifyDesktop('Agentango', 'Notifications work.')) ? 'sent' : 'blocked');
  };

  return (
    <section className="settings-section settings-row">
      <span className="settings-icon"><BellRing size={17} /></span>
      <div>
        <strong>Desktop notifications</strong>
        <small>macOS shows a notification when an agent needs your approval, is blocked or stops with an error, and the Agentango window is not in front.</small>
        {result === 'sent' && <small role="status">Sent. If nothing appeared, check Agentango in System Settings, Notifications.</small>}
        {result === 'blocked' && <small role="status">macOS does not allow notifications from Agentango. Allow them in System Settings, Notifications.</small>}
      </div>
      <button type="button" onClick={() => void sendTest()}>Send a test</button>
    </section>
  );
}
