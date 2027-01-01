/**
 * Dropdown project switcher, search, creator, renamer, and deleter for the
 * left project sidebar. Switching, creating, renaming, or deleting a project
 * stays in sync with the server's active file/project state so LLMs querying
 * `/status` or editing files always match the UI.
 */

import {
  Check,
  ChevronsUpDown,
  FolderOpen,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  CreateProjectRequest,
  CreateProjectResponse,
  DeleteProjectResponse,
  ErrorResponse,
  ProjectSummary,
  ProjectsListResponse,
  RenameProjectRequest,
  RenameProjectResponse,
} from '../../../@common/protocol';
import { useStudio } from '../../studio-engine/StudioContext';

/** Fetches all song projects under `projects/` from `GET /projects`. */
async function fetchProjects(): Promise<ProjectsListResponse | null> {
  try {
    const res = await fetch('/projects', { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as ProjectsListResponse;
  } catch {
    return null;
  }
}

/** Scaffolds a new song project under `projects/<slug>/` via `POST /projects`. */
async function createProject(
  body: CreateProjectRequest,
): Promise<CreateProjectResponse> {
  const res = await fetch('/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as
    | CreateProjectResponse
    | ErrorResponse
    | null;
  if (!res.ok || !data?.ok) {
    throw new Error(data && !data.ok ? data.error : 'Failed to create project');
  }
  return data;
}

/** Renames an existing song project via `PATCH /projects/:name`. */
async function renameProject(
  currentName: string,
  body: RenameProjectRequest,
): Promise<RenameProjectResponse> {
  const res = await fetch(`/projects/${encodeURIComponent(currentName)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as
    | RenameProjectResponse
    | ErrorResponse
    | null;
  if (!res.ok || !data?.ok) {
    throw new Error(data && !data.ok ? data.error : 'Failed to rename project');
  }
  return data;
}

/** Permanently deletes an existing song project via `DELETE /projects/:name`. */
async function deleteProject(name: string): Promise<DeleteProjectResponse> {
  const res = await fetch(`/projects/${encodeURIComponent(name)}`, {
    method: 'DELETE',
  });
  const data = (await res.json().catch(() => null)) as
    | DeleteProjectResponse
    | ErrorResponse
    | null;
  if (!res.ok || !data?.ok) {
    throw new Error(data && !data.ok ? data.error : 'Failed to delete project');
  }
  return data;
}

interface ProjectSelectorProps {
  activeProject: string | null;
}

/** Renders the active project selector dropdown with quick search, rename, delete, and creation. */
export function ProjectSelector({ activeProject }: ProjectSelectorProps) {
  const { handleOpenFile, handleRelocateActiveFile, handleCloseFile } =
    useStudio();
  const [open, setOpen] = useState(false);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [renamingProject, setRenamingProject] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  const [projectToDelete, setProjectToDelete] = useState<ProjectSummary | null>(
    null,
  );
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const createInputRef = useRef<HTMLInputElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);

  const filteredProjects = useMemo(() => {
    const tokens = searchQuery
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (tokens.length === 0) return projects;
    return projects.filter((project) => {
      const lowerName = project.name.toLowerCase();
      return tokens.every((token) => lowerName.includes(token));
    });
  }, [projects, searchQuery]);

  const closeDropdown = useCallback(() => {
    setOpen(false);
    setSearchQuery('');
    setCreating(false);
    setError(null);
    setRenamingProject(null);
    setRenameValue('');
    setRenameError(null);
  }, []);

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
    searchInputRef.current?.focus();
  }, [open, loadProjects]);

  useEffect(() => {
    if (creating) {
      createInputRef.current?.focus();
    }
  }, [creating]);

  useEffect(() => {
    if (renamingProject) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renamingProject]);

  useEffect(() => {
    if (!projectToDelete) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !deleting) {
        setProjectToDelete(null);
        setDeleteError(null);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [projectToDelete, deleting]);

  useEffect(() => {
    if (!open || projectToDelete) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        closeDropdown();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (renamingProject) {
          setRenamingProject(null);
          setRenameValue('');
          setRenameError(null);
        } else if (creating) {
          setCreating(false);
          setError(null);
        } else {
          closeDropdown();
        }
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, creating, renamingProject, projectToDelete, closeDropdown]);

  async function handleSelectProject(project: ProjectSummary) {
    if (!project.entryFile) return;
    closeDropdown();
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
      closeDropdown();
      if (res.project.entryFile) {
        await handleOpenFile(res.project.entryFile);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create project');
    } finally {
      setSubmitting(false);
    }
  }

  function startRename(project: ProjectSummary) {
    setCreating(false);
    setError(null);
    setRenamingProject(project.name);
    setRenameValue(project.name);
    setRenameError(null);
  }

  function cancelRename() {
    setRenamingProject(null);
    setRenameValue('');
    setRenameError(null);
  }

  async function handleRenameProject(
    event: FormEvent,
    project: ProjectSummary,
  ) {
    event.preventDefault();
    const trimmed = renameValue.trim();
    if (!trimmed) {
      setRenameError('Enter a project name');
      return;
    }
    if (trimmed === project.name) {
      cancelRename();
      return;
    }

    setRenaming(true);
    setRenameError(null);
    try {
      const res = await renameProject(project.name, { name: trimmed });
      cancelRename();
      await loadProjects();
      if (project.name === activeProject) {
        if (res.activeFile) {
          await handleRelocateActiveFile(res.activeFile);
        } else if (res.project.entryFile) {
          await handleOpenFile(res.project.entryFile);
        }
      }
    } catch (err) {
      setRenameError(
        err instanceof Error ? err.message : 'Failed to rename project',
      );
    } finally {
      setRenaming(false);
    }
  }

  function requestDelete(project: ProjectSummary) {
    setCreating(false);
    setError(null);
    cancelRename();
    setDeleteError(null);
    setProjectToDelete(project);
  }

  async function handleConfirmDelete() {
    if (!projectToDelete) return;
    const target = projectToDelete;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteProject(target.name);
      const wasActive = target.name === activeProject;
      setProjectToDelete(null);
      if (wasActive) {
        closeDropdown();
        await handleCloseFile();
      } else {
        await loadProjects();
      }
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : 'Failed to delete project',
      );
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div ref={containerRef} className="relative min-w-0 flex-1">
      <button
        type="button"
        onClick={() => {
          if (open) {
            closeDropdown();
          } else {
            setOpen(true);
            setError(null);
          }
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Switch, search, or manage projects"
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
        <div className="absolute left-0 z-30 mt-1.5 w-full min-w-64 overflow-hidden rounded-md border border-zinc-800 bg-zinc-900 shadow-xl">
          {/* Quick search */}
          <div className="border-b border-zinc-800 p-1.5">
            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-2 h-3 w-3 text-zinc-500" />
              <input
                ref={searchInputRef}
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const firstMatch = filteredProjects.find(
                      (p) => p.entryFile,
                    );
                    if (firstMatch) {
                      e.preventDefault();
                      void handleSelectProject(firstMatch);
                    }
                  }
                }}
                placeholder="Search projects..."
                aria-label="Search projects"
                className="w-full rounded border border-zinc-800 bg-zinc-950 py-1 pr-6 pl-7 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setSearchQuery('');
                    searchInputRef.current?.focus();
                  }}
                  className="absolute right-1.5 rounded p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          <div
            role="listbox"
            aria-label="Projects"
            className="max-h-60 overflow-y-auto p-1"
          >
            {loading && projects.length === 0 ? (
              <div className="px-2 py-2 text-xs text-zinc-500">
                Loading projects...
              </div>
            ) : projects.length === 0 ? (
              <div className="px-2 py-2 text-xs italic text-zinc-500">
                No projects yet
              </div>
            ) : filteredProjects.length === 0 ? (
              <div className="px-2 py-2 text-xs italic text-zinc-500">
                No matching projects
              </div>
            ) : (
              filteredProjects.map((project) => {
                const isActive = project.name === activeProject;
                const disabled = !project.entryFile;
                const isRenaming = renamingProject === project.name;

                if (isRenaming) {
                  return (
                    <form
                      key={project.name}
                      onSubmit={(e) => void handleRenameProject(e, project)}
                      className="flex flex-col gap-1 rounded bg-zinc-800/80 p-1.5"
                    >
                      <div className="flex items-center gap-1">
                        <input
                          ref={renameInputRef}
                          type="text"
                          value={renameValue}
                          onChange={(e) => {
                            setRenameValue(e.target.value);
                            if (renameError) setRenameError(null);
                          }}
                          aria-label={`New name for ${project.name}`}
                          disabled={renaming}
                          className="min-w-0 flex-1 rounded border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 font-mono text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={renaming}
                          aria-label="Save project name"
                          title="Save name"
                          className="rounded bg-emerald-500/25 p-1 text-emerald-200 hover:bg-emerald-500/35 disabled:opacity-40"
                        >
                          <Check className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={renaming}
                          onClick={cancelRename}
                          aria-label="Cancel rename"
                          title="Cancel"
                          className="rounded bg-zinc-700/80 p-1 text-zinc-300 hover:bg-zinc-700 disabled:opacity-40"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                      {renameError && (
                        <div className="text-[11px] text-rose-400">
                          {renameError}
                        </div>
                      )}
                    </form>
                  );
                }

                return (
                  <div
                    key={project.name}
                    className={`group flex items-center gap-1 rounded transition-colors ${
                      isActive
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'text-zinc-200 hover:bg-zinc-800'
                    }`}
                  >
                    <button
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      disabled={disabled}
                      onClick={() => void handleSelectProject(project)}
                      className="flex min-w-0 flex-1 items-center justify-between gap-2 px-2 py-1.5 text-left text-xs disabled:opacity-40"
                    >
                      <span className="truncate font-medium">
                        {project.name}
                      </span>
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
                    <div className="flex shrink-0 items-center gap-0.5 pr-1 opacity-60 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                      <button
                        type="button"
                        onClick={() => startRename(project)}
                        aria-label={`Rename ${project.name}`}
                        title={`Rename ${project.name}`}
                        className="rounded p-1 text-zinc-400 hover:bg-zinc-700/80 hover:text-zinc-100"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => requestDelete(project)}
                        aria-label={`Delete ${project.name}`}
                        title={`Delete ${project.name}`}
                        className="rounded p-1 text-zinc-400 hover:bg-rose-500/20 hover:text-rose-300"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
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
                  ref={createInputRef}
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
                  cancelRename();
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

      {projectToDelete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-project-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deleting) {
              setProjectToDelete(null);
              setDeleteError(null);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !deleting) {
              setProjectToDelete(null);
              setDeleteError(null);
            }
          }}
        >
          <div className="w-full max-w-sm rounded-lg border border-zinc-800 bg-zinc-900 p-5 shadow-xl">
            <h3
              id="delete-project-title"
              className="text-sm font-semibold text-zinc-100"
            >
              Delete project?
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-zinc-400">
              Are you sure you want to delete{' '}
              <span className="font-medium text-zinc-200">
                {projectToDelete.name}
              </span>
              ? This permanently removes all tracks, notes, and project samples
              inside it.
            </p>
            {deleteError && (
              <div className="mt-3 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {deleteError}
              </div>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => {
                  setProjectToDelete(null);
                  setDeleteError(null);
                }}
                className="rounded-md border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex items-center gap-1.5 rounded-md bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {deleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
