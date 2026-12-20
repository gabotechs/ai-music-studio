/**
 * Persistent UI preferences stored in `localStorage` via Jotai.
 */
import { atomWithStorage } from 'jotai/utils';

/** Whether Vim keybindings and motions are enabled in the code editor. */
export const vimModeAtom = atomWithStorage('ai-music-studio:vim-mode', false);

/** Width of the left project sidebar in pixels. */
export const sidebarWidthAtom = atomWithStorage('ai-music-studio:sidebar-width', 256);
