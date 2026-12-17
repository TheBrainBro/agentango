import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { placeCard, visiblePart } from './placement';
import { tourSteps, type TourStep } from './steps';
import { Tour } from './Tour';
import { TOUR_SEEN_KEY, useTour } from './useTour';

const steps: TourStep[] = [
  { target: 'projects', title: 'Projects', text: 'Your projects.' },
  { target: 'agent', title: 'Agents', text: 'One agent.' },
  { target: 'settings', title: 'Settings', text: 'Your settings.' },
];

const boxes: Record<string, DOMRect> = {
  projects: new DOMRect(0, 64, 210, 700),
  agent: new DOMRect(400, 200, 280, 140),
  settings: new DOMRect(980, 12, 40, 40),
  offscreen: new DOMRect(5000, 5000, 280, 140),
};

function Interface({ targets }: { targets: string[] }) {
  return <>{targets.map((target) => <div key={target} data-tour={target === 'offscreen' ? 'agent' : target} data-box={target} />)}</>;
}

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return boxes[this.getAttribute('data-box') ?? ''] ?? new DOMRect(0, 0, 0, 0);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('interface tour', () => {
  it('moves through the steps with Next and Back and closes with Done', () => {
    const onClose = vi.fn();
    render(<><Interface targets={['projects', 'agent', 'settings']} /><Tour steps={steps} onClose={onClose} /></>);

    expect(screen.getByRole('dialog', { name: 'Projects' })).toBeInTheDocument();
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next' })).toHaveFocus();
    expect(screen.getByTestId('tour-spotlight')).toHaveStyle({ left: '0px', width: '216px' });

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('dialog', { name: 'Agents' })).toBeInTheDocument();
    expect(screen.getByTestId('tour-spotlight')).toHaveStyle({ top: '194px', left: '394px' });

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('dialog', { name: 'Projects' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('3 of 3')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('works with the keyboard and keeps the focus in the card', () => {
    const onClose = vi.fn();
    const behind = vi.fn();
    window.addEventListener('keydown', behind);
    render(<><Interface targets={['projects', 'agent', 'settings']} /><Tour steps={steps} onClose={onClose} /></>);

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByRole('dialog', { name: 'Agents' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(screen.getByRole('dialog', { name: 'Projects' })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Tab' });
    expect(screen.getByRole('button', { name: 'Skip' })).toHaveFocus();
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(screen.getByRole('button', { name: 'Next' })).toHaveFocus();

    fireEvent.keyDown(screen.getByRole('button', { name: 'Next' }), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
    // A dialog or the inspector behind the tour does not close with it.
    expect(behind).not.toHaveBeenCalledWith(expect.objectContaining({ key: 'Escape' }));
    window.removeEventListener('keydown', behind);
  });

  it('closes with Skip', () => {
    const onClose = vi.fn();
    render(<><Interface targets={['projects']} /><Tour steps={steps} onClose={onClose} /></>);
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('skips the steps whose element is missing or off screen', () => {
    render(<><Interface targets={['projects', 'offscreen', 'settings']} /><Tour steps={steps} onClose={vi.fn()} /></>);
    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
  });

  it('shows every step without a spotlight when no element is on screen', () => {
    render(<Tour steps={steps} onClose={vi.fn()} />);
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
    expect(screen.queryByTestId('tour-spotlight')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('dialog', { name: 'Agents' })).toBeInTheDocument();
  });
});

describe('tour steps', () => {
  it('go through the interface from left to right', () => {
    expect(tourSteps.map((step) => step.target)).toEqual(['projects', 'inbox', 'canvas', 'focus', 'usage', 'new', 'settings']);
  });
});

describe('tour storage', () => {
  it('opens once when the interface is ready and remembers that it was seen', () => {
    const { result, rerender } = renderHook(({ ready }) => useTour(ready), { initialProps: { ready: false } });
    expect(result.current.open).toBe(false);

    rerender({ ready: true });
    expect(result.current.open).toBe(true);

    act(() => result.current.close());
    expect(result.current.open).toBe(false);
    expect(localStorage.getItem(TOUR_SEEN_KEY)).toBe('true');
  });

  it('does not open again once seen, but can be started by hand', () => {
    localStorage.setItem(TOUR_SEEN_KEY, 'true');
    const { result } = renderHook(() => useTour(true));
    expect(result.current.open).toBe(false);

    act(() => result.current.start());
    expect(result.current.open).toBe(true);
  });

  it('still closes when the browser cannot store it', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage is full.'); });
    const { result } = renderHook(() => useTour(true));
    act(() => result.current.close());
    expect(result.current.open).toBe(false);
  });
});

describe('tour card placement', () => {
  const viewport = { width: 1000, height: 800 };
  const card = { width: 320, height: 160 };

  it('puts the card below the element when it fits', () => {
    expect(placeCard({ top: 10, left: 900, width: 40, height: 40 }, card, viewport)).toEqual({ top: 62, left: 664 });
  });

  it('puts the card above, to the side or inside when it does not fit below', () => {
    expect(placeCard({ top: 700, left: 400, width: 100, height: 60 }, card, viewport)).toEqual({ top: 528, left: 290 });
    expect(placeCard({ top: 64, left: 0, width: 210, height: 736 }, card, viewport)).toEqual({ top: 352, left: 222 });
    expect(placeCard({ top: 64, left: 0, width: 1000, height: 736 }, card, viewport)).toEqual({ top: 608, left: 340 });
  });

  it('centers the card at the bottom without an element and keeps it in small windows', () => {
    expect(placeCard(null, card, viewport)).toEqual({ top: 608, left: 340 });
    expect(placeCard(null, card, { width: 300, height: 120 })).toEqual({ top: 16, left: 16 });
  });

  it('knows which part of an element is on screen', () => {
    expect(visiblePart({ top: -10, left: 990, width: 40, height: 40 }, viewport)).toEqual({ top: 0, left: 990, width: 10, height: 30 });
    expect(visiblePart({ top: 900, left: 0, width: 40, height: 40 }, viewport)).toBeNull();
  });
});
