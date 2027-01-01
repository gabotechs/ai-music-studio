/**
 * Shared Jotai UI state atoms scoped to React UI panels inside `components/`.
 */
import { atom } from 'jotai';

/** Monotonic trigger used to focus the commit message input when Commit is clicked in the header. */
export const commitPromptRequestAtom = atom(0);
