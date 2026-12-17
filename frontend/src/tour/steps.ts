export type TourStep = {
  /** The value of the `data-tour` attribute of the element that the step points at. */
  target: string;
  title: string;
  text: string;
};

export const tourSteps: TourStep[] = [
  {
    target: 'projects',
    title: 'Projects',
    text: 'Each project is a codebase on this computer. Choose one to see only its agents, or All projects to see every agent.',
  },
  {
    target: 'canvas',
    title: 'Canvas',
    text: 'Your agents live here. Drag them around, and drag from one agent to another to send it work.',
  },
  {
    target: 'new',
    title: 'New',
    text: 'Create a project or an agent. You can also right-click the canvas to create an agent right there.',
  },
  {
    target: 'agent',
    title: 'Agents',
    text: 'Each card is one agent: its state, what it is doing and its model. Click it to open its inspector, with its activity, environments and handoffs.',
  },
  {
    target: 'inbox',
    title: 'Inbox',
    text: 'Only what needs you: approvals, questions, blockers, errors and work ready to review.',
  },
  {
    target: 'focus',
    title: 'Focus',
    text: 'Deep work with one agent: its conversation and composer, full size.',
  },
  {
    target: 'usage',
    title: 'Usage',
    text: 'Tokens and real limits by provider, session and project.',
  },
  {
    target: 'settings',
    title: 'Settings',
    text: 'Appearance, notification sounds and BrainBro. You can take this tour again from here.',
  },
];
