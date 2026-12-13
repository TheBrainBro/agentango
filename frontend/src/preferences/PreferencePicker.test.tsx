import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { fixtureModel } from '../test/fixtures';
import { PreferencePicker } from './PreferencePicker';
import { preferencesOf, type AgentPreferences } from './preferences';

const models = [
  fixtureModel({ name: 'Default (Opus 5.5)' }),
  fixtureModel({ id: 'sonnet', name: 'Sonnet 5.5', reasoningEfforts: [{ id: 'high', description: '' }, { id: 'xhigh', description: '' }] }),
  fixtureModel({ id: 'haiku-4', name: 'Haiku 4.5', reasoningEfforts: [], approvalModes: ['ask'], older: true }),
];

function renderPicker(preferences: Partial<AgentPreferences> = {}) {
  const onChange = vi.fn();
  render(<PreferencePicker preferences={preferencesOf(preferences)} models={models} onChange={onChange} />);
  return onChange;
}

const open = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));

describe('preference picker', () => {
  it('keeps the older models behind another step', async () => {
    const onChange = renderPicker();
    open(/^Model/);
    expect(screen.queryByRole('menuitemradio', { name: 'Haiku 4.5' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'More models' }));
    const haiku = screen.getByRole('menuitemradio', { name: 'Haiku 4.5' });
    await waitFor(() => expect(haiku).toHaveFocus());
    fireEvent.click(haiku);
    expect(onChange).toHaveBeenCalledOnce();
  });

  it('leaves what the new model does not have', () => {
    const onChange = renderPicker({ model: 'sonnet', reasoningEffort: 'xhigh', approvalMode: 'auto_review' });
    open(/^Model/);
    fireEvent.click(screen.getByRole('menuitem', { name: 'More models' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Haiku 4.5' }));
    expect(onChange).toHaveBeenCalledWith({ model: 'haiku-4', reasoningEffort: '', approvalMode: 'ask' });
  });

  it('only offers what the model has', () => {
    const onChange = renderPicker({ model: 'haiku-4' });
    expect(screen.queryByRole('button', { name: /^Reasoning effort/ })).not.toBeInTheDocument();
    open(/^Approvals/);
    const review = screen.getByRole('menuitemradio', { name: /Auto review/ });
    expect(review).toHaveTextContent('Haiku 4.5 does not have it');
    fireEvent.click(review);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('changes the effort and starts on the current one', () => {
    const onChange = renderPicker({ model: 'sonnet', reasoningEffort: 'high' });
    open(/^Reasoning effort/);
    expect(screen.getByRole('menuitemradio', { name: 'High' })).toHaveFocus();
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Extra high' }));
    expect(onChange).toHaveBeenCalledWith({ model: 'sonnet', reasoningEffort: 'xhigh', approvalMode: 'ask' });
  });

  it('gives the focus back when scrolling closes the menu', () => {
    renderPicker();
    open(/^Model/);
    fireEvent.wheel(document.body);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Model/ })).toHaveFocus();
  });

  it('keeps a model that is no longer in the list', () => {
    renderPicker({ model: 'retired', reasoningEffort: 'high' });
    expect(screen.getByRole('button', { name: 'Model: retired' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reasoning effort: High' })).toBeInTheDocument();
  });
});
