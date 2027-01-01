/**
 * Shared Jotai UI state atoms scoped to React UI panels inside `components/`.
 */
import { atom } from 'jotai';
import type { ProjectTreeResponse } from '../../../@common/protocol';

/** Active project tracks and samples fetched from `GET /project`. */
export const projectTreeAtom = atom<ProjectTreeResponse | null>(null);

/** Monotonic trigger used to focus the commit message input when Commit is clicked in the header. */
export const commitPromptRequestAtom = atom(0);
