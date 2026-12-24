/**
 * React Context for sharing studio engine state, actions, and editor ref
 * across the component tree without prop drilling.
 */
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useRef,
} from 'react';
import type { TrackEditorHandle } from '../components/TrackEditor';
import {
  type StudioEngineState,
  useStudioEngine,
} from '../hooks/useStudioEngine';

export interface StudioContextValue extends StudioEngineState {
  /** Imperative ref to the active CodeMirror track editor. */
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

  const saveCurrent = () =>
    engine.handleSave(editorRef.current?.getValue() ?? '');
  const evaluateCurrent = () =>
    engine.handleEvaluate(editorRef.current?.getValue() ?? '');

  return (
    <StudioContext
      value={{ ...engine, editorRef, saveCurrent, evaluateCurrent }}
    >
      {children}
    </StudioContext>
  );
}

/** Reads the studio engine context; must be called inside `<StudioProvider>`. */
export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) {
    throw new Error('useStudio must be used within a StudioProvider');
  }
  return ctx;
}
