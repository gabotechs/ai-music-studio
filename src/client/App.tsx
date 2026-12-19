/**
 * Main AI Music Studio monitor UI.
 * Wraps the studio workspace in `StudioProvider` so child components can read
 * engine state and actions via `useStudio()`.
 */
import { ErrorBanner } from './components/ErrorBanner';
import { StudioHeader } from './components/StudioHeader';
import { TrackEditor } from './components/TrackEditor';
import { TrackStatusBar } from './components/TrackStatusBar';
import { StudioProvider, useStudio } from './context/StudioContext';
import { useSaveShortcut } from './hooks/useSaveShortcut';

function StudioWorkspace() {
  const { editorRef, evaluateCurrent, handleEditorChange, handleEvaluate } = useStudio();

  useSaveShortcut(evaluateCurrent);

  return (
    <div className="flex min-h-screen flex-col bg-zinc-950 text-zinc-100">
      <StudioHeader />

      <main className="flex flex-1 flex-col gap-3 p-4">
        <TrackStatusBar />
        <ErrorBanner />

        <div className="flex-1">
          <TrackEditor
            ref={editorRef}
            placeholderText="// Waiting for a .strudel track..."
            onChange={handleEditorChange}
            onEvaluate={handleEvaluate}
          />
        </div>
      </main>
    </div>
  );
}

/** Root studio monitor component. */
export function App() {
  return (
    <StudioProvider>
      <StudioWorkspace />
    </StudioProvider>
  );
}
