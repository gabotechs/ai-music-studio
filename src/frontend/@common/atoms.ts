/**
 * Shared Jotai UI state atoms accessed across the frontend shell, engine, and UI panels.
 */
import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import type { SampleScope } from '../../@common/protocol';

/** Minimal identity pointing to a selected sample inside the cached project tree. */
export interface SampleSelection {
  scope: SampleScope;
  id: string;
}

/** Whether Vim keybindings and motions are enabled in the code editor. */
export const vimModeAtom = atomWithStorage('ai-music-studio:vim-mode', false);

/** Identity of the currently selected sample, or `null` for the Track Editor. */
export const selectedSampleKeyAtom = atom<SampleSelection | null>(null);

/** Whether the right-hand Git History panel is open. */
export const gitPanelOpenAtom = atomWithStorage(
  'ai-music-studio:git-panel-open',
  false,
);

/**
 * Monotonic cache-busting counter for sample audio URLs (e.g. `WaveformViewer`)
 * bumped only when sample audio files change on disk.
 */
export const samplesRevisionAtom = atom(0);
