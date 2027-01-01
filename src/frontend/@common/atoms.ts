/**
 * Shared Jotai UI state atoms accessed across the frontend shell, engine, and UI panels.
 */
import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import type { ProjectGitStatus, SampleInfo } from '../../@common/protocol';

/** Whether Vim keybindings and motions are enabled in the code editor. */
export const vimModeAtom = atomWithStorage('ai-music-studio:vim-mode', false);

/** Currently selected sample for the Sample Editor view, or `null` for the Track Editor. */
export const selectedSampleAtom = atom<SampleInfo | null>(null);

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
