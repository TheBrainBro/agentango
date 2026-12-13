import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ProjectCreationDialog } from './ProjectCreationDialog';
import { projectSlug } from './slug';

function fill(name: string, location: string) {
  fireEvent.change(screen.getByLabelText('Project name'), { target: { value: name } });
  fireEvent.change(screen.getByLabelText('Project location'), { target: { value: location } });
  fireEvent.click(screen.getByRole('button', { name: 'Create project' }));
}

describe('project creation', () => {
  it('keeps what was typed when the folder is wrong, so it can be corrected', async () => {
    const onCreate = vi.fn().mockRejectedValueOnce(new Error('This folder does not exist: /wrong')).mockResolvedValue(undefined);
    render(<ProjectCreationDialog existingProjects={[]} onCreate={onCreate} onCancel={vi.fn()} />);

    fill(' My Shop ', '/wrong');
    expect(await screen.findByRole('alert')).toHaveTextContent('This folder does not exist');
    expect(screen.getByLabelText('Project name')).toHaveValue(' My Shop ');

    fill(' My Shop ', '/right');
    await waitFor(() => expect(onCreate).toHaveBeenLastCalledWith({ name: 'My Shop', slug: 'my-shop', localPath: '/right' }));
  });

  it('rejects an empty form and a name that is taken', () => {
    const onCreate = vi.fn();
    render(<ProjectCreationDialog existingProjects={[{ name: 'My Shop', slug: 'my-shop' }, { name: '项目', slug: 'project-1a2b3c4d' }]} onCreate={onCreate} onCancel={vi.fn()} />);

    fill('', '');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a name and a folder.');
    fill('My shop', '/code');
    expect(screen.getByRole('alert')).toHaveTextContent('already a project');
    fill('', '');
    fill('项目', '/code');
    expect(screen.getByRole('alert')).toHaveTextContent('already a project');
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('only closes itself with Escape, and gives the focus back', () => {
    const behind = vi.fn();
    const onCancel = vi.fn();
    window.addEventListener('keydown', behind);
    const opener = document.body.appendChild(document.createElement('button'));
    opener.focus();
    const { unmount } = render(<ProjectCreationDialog existingProjects={[]} onCreate={vi.fn()} onCancel={onCancel} />);
    expect(screen.getByLabelText('Project name')).toHaveFocus();

    fireEvent.keyDown(screen.getByLabelText('Project name'), { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledOnce();
    expect(behind).not.toHaveBeenCalled();
    unmount();
    expect(opener).toHaveFocus();

    window.removeEventListener('keydown', behind);
    opener.remove();
  });

  it('always has a slug', () => {
    expect(projectSlug('¡Café & Co!')).toBe('caf-co');
    expect(projectSlug('项目')).toMatch(/^project-[0-9a-f]{8}$/);
  });
});
