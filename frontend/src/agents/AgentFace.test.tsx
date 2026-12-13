import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { AgentFace, faceTraits } from './AgentFace';

describe('agent face', () => {
  it('is always the same for an agent and different between agents', () => {
    expect(faceTraits('agent-1')).toEqual(faceTraits('agent-1'));
    const faces = new Set(Array.from({ length: 40 }, (_, index) => JSON.stringify(faceTraits(`agent-${index}`))));
    expect(faces.size).toBeGreaterThan(35);
  });

  it('sleeps when idle and has its eyes open otherwise', () => {
    const eyes = (status: 'Idle' | 'Working' | 'Blocked') => {
      const { container } = render(<AgentFace seed="agent-1" status={status} />);
      return { open: container.querySelector('.face-eyes') !== null, closed: container.querySelector('.face-closed-eyes') !== null };
    };
    expect(eyes('Idle')).toEqual({ open: false, closed: true });
    expect(eyes('Working')).toEqual({ open: true, closed: false });
    expect(eyes('Blocked')).toEqual({ open: true, closed: false });
  });
});
