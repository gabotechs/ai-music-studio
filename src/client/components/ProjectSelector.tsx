/**
 * Dropdown project switcher and creator for the left project sidebar.
 * Switching or creating a project opens its entry `.strudel` file, which
 * updates the server's active file/project state so LLMs querying `/status`
 * or editing files stay in sync with the UI.
 */

import { Check, ChevronsUpDown, FolderOpen, Plus } from 'lucide-react';
import {
  type FormEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { ProjectSummary } from '../../shared/protocol';
import { useStudio } from '../context/StudioContext';
import { createProject, fetchProjects } from '../lib/api';

interface ProjectSelectorProps {
  activeProject: string | null;
}

/** Renders the active project selector dropdown with inline new-project creation. */
export function ProjectSelector({ activeProject }: ProjectSelectorProps) {
  const { handleOpenFile } = useStudio();
  const [open, setOpen] = useState(false);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const loadProjects = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchProjects();
      if (data) setProjects(data.projects);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadProjects();
  }, [open, loadProjects]);

  useEffect(() => {
    if (creating) {
      inputRef.current?.focus();
    }
  }, [creating]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
        setCreating(false);
        setError(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (creating) {
          setCreating(false);
          setError(null);
        } else {
          setOpen(false);
        }
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, creating]);

  async function handleSelectProject(project: ProjectSummary) {
    if (!project.entryFile) return;
    setOpen(false);
    setCreating(false);
    setError(null);
    await handleOpenFile(project.entryFile);
  }

  async function handleCreateProject(event: FormEvent) {
    event.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      setError('Enter a project name');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await createProject({ name: trimmed });
      setNewName('');
      setCreating(false);
      setOpen(false);
      if (res.project.entryFile) {
        await handleOpenFile(res.project.entryFile);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create project');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div ref={containerRef} className="relative min-w-0 flex-1">
      <button
        type="button"
        onClick={() => {
          setOpen((prev) => !prev);
          setError(null);
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Switch or create a project"
        className="flex w-full min-w-0 items-center justify-between gap-1.5 rounded-md border border-zinc-800 bg-zinc-900/80 px-2 py-1 text-left text-xs font-semibold text-zinc-200 transition-colors hover:border-zinc-700 hover:bg-zinc-800/80"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          <span className="truncate">
            {activeProject ?? 'Select project...'}
          </span>
        </span>
        <ChevronsUpDown className="h-3 w-3 shrink-0 text-zinc-500" />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Projects"
          className="absolute left-0 right-0 z-30 mt-1.5 overflow-hidden rounded-md border border-zinc-800 bg-zinc-900 shadow-xl"
        >
          <div className="max-h-60 overflow-y-auto p-1">
            {loading && projects.length === 0 ? (
              <div className="px-2 py-2 text-xs text-zinc-500">
                Loading projects...
              </div>
            ) : projects.length === 0 ? (
              <div className="px-2 py-2 text-xs italic text-zinc-500">
                No projects yet
              </div>
            ) : (
              projects.map((project) => {
                const isActive = project.name === activeProject;
                const disabled = !project.entryFile;
                return (
                  <button
                    key={project.name}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    disabled={disabled}
                    onClick={() => void handleSelectProject(project)}
                    className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors disabled:opacity-40 ${
                      isActive
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'text-zinc-200 hover:bg-zinc-800'
                    }`}
                  >
                    <span className="truncate font-medium">{project.name}</span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      <span className="text-[10px] text-zinc-500">
                        {project.trackCount}{' '}
                        {project.trackCount === 1 ? 'track' : 'tracks'}
                      </span>
                      {isActive && (
                        <Check className="h-3 w-3 text-emerald-400" />
                      )}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          <div className="border-t border-zinc-800 p-1.5">
            {creating ? (
              <form
                onSubmit={(e) => void handleCreateProject(e)}
                className="flex flex-col gap-1.5"
              >
                <input
                  ref={inputRef}
                  type="text"
                  value={newName}
                  onChange={(e) => {
                    setNewName(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="new-project-name"
                  disabled={submitting}
                  className="w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none"
                />
                {error && (
                  <div className="text-[11px] text-rose-400">{error}</div>
                )}
                <div className="flex items-center justify-end gap-1">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setCreating(false);
                      setNewName('');
                      setError(null);
                    }}
                    className="rounded bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-zinc-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="rounded bg-emerald-500/25 px-2 py-0.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/35 disabled:opacity-40"
                  >
                    {submitting ? 'Creating...' : 'Create'}
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setCreating(true);
                  setError(null);
                }}
                className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left text-xs font-medium text-emerald-300 transition-colors hover:bg-zinc-800"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>New Project</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
