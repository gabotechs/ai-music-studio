/**
 * Main AI Music Studio monitor UI.
 * Wraps the studio workspace in `StudioProvider` so child components can read
 * engine state and actions via `useStudio()`.
 */
import { useAtom, useAtomValue } from 'jotai';
import { useEffect, useRef, useState } from 'react';
import type { ProjectGitStatusResponse } from '../@common/protocol';
import { fetchGitFileContent } from './@common/api';
import {
  gitPanelOpenAtom,
  gitRevisionAtom,
  projectGitStatusAtom,
  samplesRevisionAtom,
  selectedSampleAtom,
  vimModeAtom,
} from './@common/atoms';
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

/** Fetches Git status for the active project via `GET /git/status`. */
async function fetchProjectGitStatus(): Promise<ProjectGitStatusResponse | null> {
  try {
    const res = await fetch('/git/status', { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as ProjectGitStatusResponse;
  } catch {
    return null;
  }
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
  const samplesRevision = useAtomValue(samplesRevisionAtom);
  const gitRevision = useAtomValue(gitRevisionAtom);
  const vimMode = useAtomValue(vimModeAtom);
  const [selectedSample, setSelectedSample] = useAtom(selectedSampleAtom);
  const [gitPanelOpen, setGitPanelOpen] = useAtom(gitPanelOpenAtom);
  const [projectGitStatus, setProjectGitStatus] = useAtom(projectGitStatusAtom);
  const [gitBaseCode, setGitBaseCode] = useState<string | null | undefined>(
    undefined,
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh project git status when active file, samples, or git revision change
  useEffect(() => {
    let cancelled = false;
    void fetchProjectGitStatus().then((res) => {
      if (!cancelled) {
        setProjectGitStatus(res?.status ?? null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeFile, samplesRevision, gitRevision, setProjectGitStatus]);

  // Load committed HEAD source of the active track for live VS Code–style Git gutter indicators
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh HEAD baseline when active file, HEAD commit, or git revision changes
  useEffect(() => {
    let cancelled = false;
    if (
      !activeFile ||
      activeFile === '(inline)' ||
      !projectGitStatus?.initialized
    ) {
      setGitBaseCode(undefined);
      return;
    }
    if (!projectGitStatus.head) {
      setGitBaseCode(null);
      return;
    }
    const trackName = activeFile.split(/[\\/]/).pop();
    if (!trackName) {
      setGitBaseCode(undefined);
      return;
    }
    void fetchGitFileContent('HEAD', trackName)
      .then((res) => {
        if (!cancelled) setGitBaseCode(res.content);
      })
      .catch(() => {
        if (!cancelled) setGitBaseCode(null);
      });
    return () => {
      cancelled = true;
    };
  }, [
    activeFile,
    projectGitStatus?.initialized,
    projectGitStatus?.head,
    gitRevision,
  ]);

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
      <StudioHeader />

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
          <ProjectGitPanel onClose={() => setGitPanelOpen(false)} />
        )}
      </div>

      <ServerDisconnectedOverlay />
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
