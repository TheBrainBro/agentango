import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { AgentFace, faceTraits } from './AgentFace';

describe('agent face', () => {
  it('is always the same for an agent and different between agents', () => {
    expect(faceTraits('agent-1')).toEqual(faceTraits('agent-1'));
    const faces = new Set(Array.from({ length: 40 }, (_, index) => JSON.stringify(faceTraits(`agent-${index}`))));
    expect(faces.size).toBeGreaterThan(35);
  });

  it('has the same open eyes while idle and working, and stares when blocked', () => {
    const eyes = (status: 'Idle' | 'Working' | 'Blocked') => {
      const { container } = render(<AgentFace seed="agent-1" status={status} />);
      return { eyes: container.querySelector('.face-eyes')?.innerHTML, stares: container.querySelector('.face-pupil') !== null };
    };
    expect(eyes('Idle').eyes).toBeTruthy();
    expect(eyes('Idle')).toEqual(eyes('Working'));
    expect(eyes('Idle').stares).toBe(false);
    expect(eyes('Blocked').stares).toBe(true);
  });
});
