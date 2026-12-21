import { ArrowDown, ArrowUp, BookOpen, Ellipsis, Folder, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState, type DragEvent, type KeyboardEvent } from 'react';

import type { ApiProject } from '../api/contracts';
import { MenuButton } from '../menu/Menu';
import { describeActivity, type ProjectActivity } from './activity';
import { moveProject } from './order';
import { ProjectIcon } from './ProjectIcon';

export const ALL_PROJECTS = 'All projects';

type ProjectListProps = {
  projects: ApiProject[];
  selected: string;
  /** The projects with an agent that works or waits for an answer. */
  busyProjects: ReadonlySet<string>;
  /** What the agents of each project do. The projects where nothing happens are not in it. */
  activity: ReadonlyMap<string, ProjectActivity>;
  onSelect: (projectId: string) => void;
  onCreate: () => void;
  onEdit: (projectId: string) => void;
  /** Opens what the agents of the project share. */
  onKnowledge: (projectId: string) => void;
  onDelete: (projectId: string) => void;
  onReorder: (projectIds: string[]) => void;
};

function projectTitle({ name }: ApiProject, activity?: ProjectActivity): string {
  return activity ? `${name}: ${describeActivity(activity)}` : name;
}

/** Red when an agent needs the user, even if others work. It does not move, to save energy. */
function ActivityDot({ activity }: { activity?: ProjectActivity }) {
  if (!activity) return null;
  return <i className={`agent-state tone-${activity.blocked > 0 ? 'blocked' : 'working'}`}><span className="sr-only">{describeActivity(activity)}</span></i>;
}

/** The order changes by dragging a project, with Alt and the arrows, or from its menu. */
export function ProjectList({ projects, selected, busyProjects, activity, onSelect, onCreate, onEdit, onKnowledge, onDelete, onReorder }: ProjectListProps) {
  const [dragged, setDragged] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const ids = projects.map((project) => project.id);

  const move = (project: ApiProject, index: number) => {
    const next = moveProject(ids, project.id, index);
    if (next === ids) return;
    onReorder(next);
    setAnnouncement(`${project.name} moved to position ${index + 1} of ${ids.length}`);
  };

  const moveWithKeys = (event: KeyboardEvent, project: ApiProject, index: number) => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    move(project, event.key === 'ArrowUp' ? index - 1 : index + 1);
  };

  const endDrag = () => {
    setDragged(null);
    setTarget(null);
  };

  const dragOver = (event: DragEvent, projectId: string) => {
    // Anything else, like a file, is not for this list.
    if (!dragged) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setTarget(projectId);
  };

  const dropSide = (index: number) => {
    if (!dragged || target !== ids[index] || target === dragged) return '';
    return ids.indexOf(dragged) < index ? 'drops-after' : 'drops-before';
  };

  return (
    <aside aria-label="Projects" data-tour="projects">
      <div className="aside-heading">
        <h2>Projects</h2>
        {projects.length > 0 && <button type="button" aria-label="New project" title="New project" onClick={onCreate}><Plus size={15} /></button>}
      </div>
      <button type="button" className={`project-link ${selected === ALL_PROJECTS ? 'active' : ''}`} aria-current={selected === ALL_PROJECTS ? 'true' : undefined} onClick={() => onSelect(ALL_PROJECTS)}>
        <Folder size={16} aria-hidden="true" /> {ALL_PROJECTS}
      </button>
      <ul
        className="project-list"
        onDragLeave={(event) => {
          // It also fires between the projects. Outside of the list, nothing is moved.
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTarget(null);
        }}
      >
        {projects.map((project, index) => (
          <li
            key={project.id}
            className={`project-item ${project.id === selected ? 'active' : ''} ${project.id === dragged ? 'is-dragged' : ''} ${dropSide(index)}`}
            draggable
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = 'move';
              // Firefox does not start a drag without data.
              event.dataTransfer.setData('text/plain', project.name);
              setDragged(project.id);
            }}
            onDragOver={(event) => dragOver(event, project.id)}
            onDrop={(event) => {
              event.preventDefault();
              const moved = projects.find((candidate) => candidate.id === dragged);
              if (moved) move(moved, index);
              endDrag();
            }}
            onDragEnd={endDrag}
          >
            <button
              type="button"
              className="project-link"
              aria-current={project.id === selected ? 'true' : undefined}
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
              title={projectTitle(project, activity.get(project.id))}
              onClick={() => onSelect(project.id)}
              onKeyDown={(event) => moveWithKeys(event, project, index)}
            >
              <ProjectIcon projectId={project.id} iconUpdatedAt={project.iconUpdatedAt} className="project-avatar" fallback={<Folder size={16} aria-hidden="true" />} /> <span>{project.name}</span>
              <ActivityDot activity={activity.get(project.id)} />
            </button>
            <MenuButton
              label={`Actions of ${project.name}`}
              iconOnly
              items={[
                { label: 'Edit', icon: Pencil, onSelect: () => onEdit(project.id) },
                { label: 'Knowledge', icon: BookOpen, onSelect: () => onKnowledge(project.id) },
                ...(index > 0 ? [{ label: 'Move up', icon: ArrowUp, onSelect: () => move(project, index - 1) }] : []),
                ...(index < projects.length - 1 ? [{ label: 'Move down', icon: ArrowDown, onSelect: () => move(project, index + 1) }] : []),
                { label: 'Delete', icon: Trash2, danger: true, disabledReason: busyProjects.has(project.id) ? 'Stop its agents first' : undefined, onSelect: () => onDelete(project.id) },
              ]}
            >
              <Ellipsis size={16} aria-hidden="true" />
            </MenuButton>
          </li>
        ))}
      </ul>
      <span className="sr-only" role="status">{announcement}</span>
    </aside>
  );
}
