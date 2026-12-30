import { createRoot } from 'react-dom/client';

import '@fontsource-variable/inter';
import './island.css';

import { Island } from './Island';
import { desktopBridge } from './bridge';

createRoot(document.getElementById('root')!).render(<Island bridge={desktopBridge} />);
