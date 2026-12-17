import { Compass, Info, Settings } from 'lucide-react';

import { MenuButton } from '../menu/Menu';

type AppMenuProps = {
  onSettings: () => void;
  onTour: () => void;
  onAbout: () => void;
};

/** The button at the top right: settings, the guided tour and what Agentango is. */
export function AppMenu({ onSettings, onTour, onAbout }: AppMenuProps) {
  return (
    <MenuButton
      label="Settings and help"
      iconOnly
      items={[
        { label: 'Settings', icon: Settings, onSelect: onSettings },
        { label: 'Getting started', icon: Compass, onSelect: onTour },
        { label: 'About', icon: Info, onSelect: onAbout },
      ]}
    >
      <Settings size={20} aria-hidden="true" />
    </MenuButton>
  );
}
