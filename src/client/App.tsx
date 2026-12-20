/**
 * Main AI Music Studio monitor UI.
 * Wraps the studio workspace in `StudioProvider` so child components can read
 * engine state and actions via `useStudio()`.
 */
import {useAtomValue} from 'jotai';
import {ProjectSidebar} from './components/ProjectSidebar';
import {StudioHeader} from './components/StudioHeader';
import {TrackEditor} from './components/TrackEditor';
import {StudioProvider, useStudio} from './context/StudioContext';
import {useSaveShortcut} from './hooks/useSaveShortcut';
import {vimModeAtom} from './state/editorAtoms';

function StudioWorkspace() {
    const {
        status,
        editorRef,
        saveCurrent,
        handleEditorChange,
        handleSave,
        handleEvaluate,
        handleStop,
    } = useStudio();
    const vimMode = useAtomValue(vimModeAtom);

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
            <StudioHeader/>

            <div className="flex min-h-0 flex-1 overflow-hidden">
                <ProjectSidebar/>

                <main className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4">
                    <div className="min-h-0 flex-1">
                        <TrackEditor
                            ref={editorRef}
                            vimMode={vimMode}
                            placeholderText="// Waiting for a .strudel track..."
                            onChange={handleEditorChange}
                            onSave={handleSave}
                            onTogglePlay={handleTogglePlay}
                        />
                    </div>
                </main>
            </div>
        </div>
    );
}

/** Root studio monitor component. */
export function App() {
    return (
        <StudioProvider>
            <StudioWorkspace/>
        </StudioProvider>
    );
}
