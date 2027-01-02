/**
 * React Context for sharing studio engine state, actions, and editor ref
 * across the component tree without prop drilling.
 */
import {
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useMemo,
  useRef,
} from 'react';
import type { TrackEditorHandle } from '../@common/types';
import { type StudioEngineState, useStudioEngine } from './useStudioEngine';

export interface StudioContextValue extends StudioEngineState {
  /** Imperative ref to the active Monaco track editor. */
  editorRef: RefObject<TrackEditorHandle | null>;
  /** Saves the current contents of the track editor without starting playback. */
  saveCurrent: () => Promise<void>;
  /** Evaluates and plays the current contents of the track editor. */
  evaluateCurrent: () => Promise<void>;
}

export const StudioContext = createContext<StudioContextValue | null>(null);

/** Provides studio engine state and actions to all descendant components. */
export function StudioProvider({ children }: { children: ReactNode }) {
  const editorRef = useRef<TrackEditorHandle | null>(null);
  const engine = useStudioEngine(editorRef);

  const saveCurrent = useCallback(
    () => engine.handleSave(editorRef.current?.getValue() ?? ''),
    [engine.handleSave],
  );
  const evaluateCurrent = useCallback(
    () => engine.handleEvaluate(editorRef.current?.getValue() ?? ''),
    [engine.handleEvaluate],
  );

  const value = useMemo(
    () => ({ ...engine, editorRef, saveCurrent, evaluateCurrent }),
    [engine, saveCurrent, evaluateCurrent],
  );

  return <StudioContext value={value}>{children}</StudioContext>;
}

/** Reads the studio engine context; must be called inside `<StudioProvider>`. */
export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) {
    throw new Error('useStudio must be used within a StudioProvider');
  }
  return ctx;
}
