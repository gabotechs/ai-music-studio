/**
 * Persistent UI preferences and workspace view state via Jotai.
 */
import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import type {
  ProjectGitStatus,
  ProjectTreeResponse,
  SampleInfo,
} from '../../shared/protocol';

/** Whether Vim keybindings and motions are enabled in the code editor. */
export const vimModeAtom = atomWithStorage('ai-music-studio:vim-mode', false);

/** Width of the left project sidebar in pixels. */
export const sidebarWidthAtom = atomWithStorage(
  'ai-music-studio:sidebar-width',
  256,
);

/** Active project tracks and samples fetched from `GET /project`. */
export const projectTreeAtom = atom<ProjectTreeResponse | null>(null);

/** Currently selected sample for the Sample Editor view, or `null` for the Track Editor. */
export const selectedSampleAtom = atom<SampleInfo | null>(null);

/** Whether the bottom song timeline visualizer is expanded. */
export const timelineVisibleAtom = atomWithStorage(
  'ai-music-studio:timeline-visible',
  true,
);

/** Height of the bottom timeline canvas in pixels. */
export const timelineHeightAtom = atomWithStorage(
  'ai-music-studio:timeline-height',
  160,
);

/** Whether the right-hand Git History panel is open. */
export const gitPanelOpenAtom = atomWithStorage(
  'ai-music-studio:git-panel-open',
  false,
);

/** Current Git status for the active project (`null` when no project is open). */
export const projectGitStatusAtom = atom<ProjectGitStatus | null>(null);

/** Monotonic trigger used to focus the commit message input when Commit is clicked in the header. */
export const commitPromptRequestAtom = atom(0);
