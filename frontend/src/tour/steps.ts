export type TourStep = {
  /** The value of the `data-tour` attribute of the element that the step points at. */
  target: string;
  title: string;
  text: string;
};

/** In the order that the interface reads, from left to right. */
export const tourSteps: TourStep[] = [
  { target: 'projects', title: 'Projects', text: 'Each project is a codebase on this computer.' },
  { target: 'inbox', title: 'Inbox', text: 'Anything that needs your attention will be here.' },
  { target: 'canvas', title: 'Canvas', text: 'Your agents live here. Drag them around, or connect them to collaborate with each other.' },
  { target: 'focus', title: 'Focus', text: 'Focus on one agent.' },
  { target: 'usage', title: 'Usage', text: 'Tokens and real limits by provider, session and project.' },
  { target: 'new', title: 'New', text: 'Create a project or an agent.' },
  { target: 'settings', title: 'Settings', text: 'Your preferences, this tour again, and the version of Agentango.' },
];
