/**
 * Main AI Music Studio monitor UI.
 * Wraps the studio workspace in `QueryClientProvider` and `StudioProvider`
 * so child components can read server queries and engine state cleanly.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { useAtom, useAtomValue } from 'jotai';
import { useCallback, useEffect, useRef, useState } from 'react';
import { gitPanelOpenAtom, vimModeAtom } from './@common/atoms';
import {
  createStudioQueryClient,
  useGitHeadFileQuery,
  useProjectGitStatusQuery,
  useSelectedSample,
} from './@common/queries';
import {
  ProjectGitPanel,
  ProjectSidebar,
  SampleEditor,
  ServerDisconnectedOverlay,
  StudioHeader,
  TimelineVisualizer,
  TrackEditor,
} from './components';
import { StudioProvider, useStudio } from './studio-engine/StudioContext';

/** Invokes `onSave` when the user presses `Cmd+S` or `Ctrl+S` anywhere in the window. */
function useSaveShortcut(onSave: () => void): void {
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        onSaveRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

function StudioWorkspace() {
  const {
    status,
    activeFile,
    localSamples,
    editorRef,
    saveCurrent,
    handleEditorChange,
    handleSave,
    handleEvaluate,
    handleStop,
  } = useStudio();
  const vimMode = useAtomValue(vimModeAtom);
  const [selectedSample, setSelectedSample] = useSelectedSample(activeFile);
  const [gitPanelOpen, setGitPanelOpen] = useAtom(gitPanelOpenAtom);
  const { data: projectGitStatus } = useProjectGitStatusQuery(activeFile);
  const gitBaseCode = useGitHeadFileQuery(activeFile, projectGitStatus);
  const commitInputRef = useRef<HTMLInputElement | null>(null);
  const pendingCommitFocusRef = useRef(false);

  const attachCommitInput = useCallback((el: HTMLInputElement | null) => {
    commitInputRef.current = el;
    if (el && pendingCommitFocusRef.current) {
      pendingCommitFocusRef.current = false;
      el.focus();
    }
  }, []);

  const handleCommitClick = () => {
    setGitPanelOpen(true);
    if (commitInputRef.current) {
      commitInputRef.current.focus();
    } else {
      pendingCommitFocusRef.current = true;
    }
  };

  useSaveShortcut(saveCurrent);

  const handleTogglePlay = (value: string) => {
    if (status === 'playing') {
      void handleStop();
    } else {
      void handleEvaluate(value);
    }
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-zinc-950 text-zinc-100">
      <StudioHeader onCommitClick={handleCommitClick} />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <ProjectSidebar />

        <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {selectedSample && (
            <div className="min-h-0 flex-1">
              <SampleEditor
                key={`${selectedSample.scope}:${selectedSample.id}`}
                sample={selectedSample}
                onClose={() => setSelectedSample(null)}
              />
            </div>
          )}
          <div
            className={
              selectedSample ? 'hidden' : 'flex min-h-0 flex-1 flex-col'
            }
          >
            <div className="min-h-0 flex-1">
              <TrackEditor
                ref={editorRef}
                vimMode={vimMode}
                localSamples={localSamples}
                gitBaseCode={gitBaseCode}
                placeholderText="// Waiting for a .strudel track..."
                onChange={handleEditorChange}
                onSave={handleSave}
                onTogglePlay={handleTogglePlay}
              />
            </div>
            <TimelineVisualizer />
          </div>
        </main>

        {gitPanelOpen && (
          <ProjectGitPanel
            commitInputRef={attachCommitInput}
            onClose={() => setGitPanelOpen(false)}
          />
        )}
      </div>

      <ServerDisconnectedOverlay />
    </div>
  );
}

/** Root studio monitor component. */
export function App() {
  const [queryClient] = useState(createStudioQueryClient);

  return (
    <QueryClientProvider client={queryClient}>
      <StudioProvider>
        <StudioWorkspace />
      </StudioProvider>
    </QueryClientProvider>
  );
}
