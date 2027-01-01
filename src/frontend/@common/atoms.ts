/**
 * Shared Jotai UI state atoms accessed across the frontend shell, engine, and UI panels.
 */
import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import type {
  ProjectGitStatus,
  ProjectTreeResponse,
  SampleInfo,
  SampleScope,
} from '../../@common/protocol';

/** Minimal identity pointing to a selected sample inside `projectTreeAtom`. */
export interface SampleSelection {
  scope: SampleScope;
  id: string;
}

/** Whether Vim keybindings and motions are enabled in the code editor. */
export const vimModeAtom = atomWithStorage('ai-music-studio:vim-mode', false);

/** Active project tracks and samples fetched from `GET /project`. */
export const projectTreeAtom = atom<ProjectTreeResponse | null>(null);

/** Identity of the currently selected sample, or `null` for the Track Editor. */
const selectedSampleKeyAtom = atom<SampleSelection | null>(null);

/**
 * Currently selected sample derived live from `projectTreeAtom`, or `null` for
 * the Track Editor. Writing a sample stores only its `{ scope, id }` identity
 * so refreshing `projectTreeAtom` updates sample metadata without ever
 * clobbering the user's selection.
 */
export const selectedSampleAtom = atom(
  (get): SampleInfo | null => {
    const key = get(selectedSampleKeyAtom);
    if (!key) return null;
    const tree = get(projectTreeAtom);
    if (!tree) return null;
    const list =
      key.scope === 'project' ? tree.projectSamples : tree.sharedSamples;
    return list.find((s) => s.id === key.id) ?? null;
  },
  (_get, set, next: SampleSelection | null) => {
    set(
      selectedSampleKeyAtom,
      next ? { scope: next.scope, id: next.id } : null,
    );
  },
);

/** Whether the right-hand Git History panel is open. */
export const gitPanelOpenAtom = atomWithStorage(
  'ai-music-studio:git-panel-open',
  false,
);

/** Current Git status for the active project (`null` when no project is open). */
export const projectGitStatusAtom = atom<ProjectGitStatus | null>(null);

/** Monotonic revision counter bumped whenever project Git state changes (SSE or UI actions). */
export const gitRevisionAtom = atom(0);

/** Monotonic revision counter bumped whenever local samples change on disk. */
export const samplesRevisionAtom = atom(0);
