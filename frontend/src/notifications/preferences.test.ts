import { beforeEach, describe, expect, it } from 'vitest';

import { alerts, defaultPreferences, isQuiet, loadPreferences, PREFERENCES_KEY, savePreferences } from './preferences';

const NOW = Date.parse('2026-12-17T10:00:00Z');

describe('Notification preferences', () => {
  beforeEach(() => localStorage.clear());

  it('alerts for decisions, blockers, handoffs and errors, never for work ready for review', () => {
    for (const kind of ['approval', 'question', 'blocker', 'handoff', 'error'] as const) expect(alerts(kind, defaultPreferences, NOW)).toBe(true);
    expect(alerts('review', defaultPreferences, NOW)).toBe(false);
  });

  it('turns approvals and questions off together', () => {
    const preferences = { ...defaultPreferences, events: { ...defaultPreferences.events, decisions: false } };
    expect(alerts('approval', preferences, NOW)).toBe(false);
    expect(alerts('question', preferences, NOW)).toBe(false);
    expect(alerts('error', preferences, NOW)).toBe(true);
  });

  it('is quiet until the chosen time, or until turned off', () => {
    expect(isQuiet({ ...defaultPreferences, quiet: { until: NOW + 1 } }, NOW)).toBe(true);
    expect(isQuiet({ ...defaultPreferences, quiet: { until: NOW } }, NOW)).toBe(false);
    expect(isQuiet({ ...defaultPreferences, quiet: { until: null } }, NOW)).toBe(true);
    expect(alerts('error', { ...defaultPreferences, quiet: { until: null } }, NOW)).toBe(false);
  });

  it('keeps the sound switch of earlier versions, and then forgets its old key', () => {
    localStorage.setItem('agentango.sound', 'true');
    const preferences = loadPreferences(NOW);
    expect(preferences).toEqual({ ...defaultPreferences, sound: true });

    savePreferences(preferences);
    expect(localStorage.getItem('agentango.sound')).toBeNull();
    expect(loadPreferences(NOW)).toEqual(preferences);
  });

  it('starts with the defaults', () => {
    expect(loadPreferences(NOW)).toEqual(defaultPreferences);
  });

  it('drops a do not disturb that is over', () => {
    savePreferences({ ...defaultPreferences, quiet: { until: NOW - 1 } });
    expect(loadPreferences(NOW).quiet).toBeNull();
  });

  it('fills in what is missing or wrong in what is stored', () => {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ sound: true, tone: 'siren', events: { errors: false, blockers: 'no' }, quiet: { until: 'later' } }));
    expect(loadPreferences(NOW)).toEqual({ ...defaultPreferences, sound: true, events: { ...defaultPreferences.events, errors: false } });

    localStorage.setItem(PREFERENCES_KEY, '[1]');
    expect(loadPreferences(NOW)).toEqual(defaultPreferences);
    localStorage.setItem(PREFERENCES_KEY, '{not json');
    expect(loadPreferences(NOW)).toEqual(defaultPreferences);
  });
});
