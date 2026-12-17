import { ImageUp, ScanSearch, Trash2 } from 'lucide-react';
import { useRef } from 'react';

import { projectInitials } from '../canvas/ProjectGroupNode';
import { ProjectIcon } from './ProjectIcon';
import type { ProjectIconEditor } from './useProjectIconEditor';

const ACCEPTED = 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml,image/x-icon,.ico,.svg';

/** The icon of a project: the one found in its folder, one that the user uploads, or its initials. */
export function ProjectIconField({ editor, name }: { editor: ProjectIconEditor; name: string }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const { busy, iconUpdatedAt } = editor;

  return (
    <div className="form-field">
      <label htmlFor="project-icon-file">Icon</label>
      <div className="project-icon-field">
        <span className="project-icon project-icon-preview" aria-hidden="true">
          <ProjectIcon projectId={editor.projectId} iconUpdatedAt={iconUpdatedAt} fallback={projectInitials(name) || '?'} />
        </span>
        <input
          ref={fileInput}
          id="project-icon-file"
          type="file"
          accept={ACCEPTED}
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void editor.upload(file);
          }}
        />
        <button type="button" disabled={busy !== null} onClick={() => fileInput.current?.click()}><ImageUp size={14} aria-hidden="true" /> {busy === 'upload' ? 'Uploading...' : 'Upload'}</button>
        <button type="button" disabled={busy !== null} onClick={() => void editor.detect()}><ScanSearch size={14} aria-hidden="true" /> {busy === 'detect' ? 'Looking...' : 'Detect again'}</button>
        {iconUpdatedAt && <button type="button" disabled={busy !== null} onClick={() => void editor.remove()}><Trash2 size={14} aria-hidden="true" /> Remove</button>}
      </div>
      {editor.error
        ? <span className="field-error" role="alert">{editor.error}</span>
        : <small>Found in the project folder, or uploaded. PNG, JPEG, WebP, ICO or SVG, up to 1 MB. Saved at once.</small>}
    </div>
  );
}
