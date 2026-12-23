/**
 * Main AI Music Studio monitor UI.
 * Wraps the studio workspace in `StudioProvider` so child components can read
 * engine state and actions via `useStudio()`.
 */
import {useAtom, useAtomValue} from 'jotai';
import {ProjectSidebar} from './components/ProjectSidebar';
import {SampleEditor} from './components/SampleEditor';
import {StudioHeader} from './components/StudioHeader';
import {TimelineVisualizer} from './components/TimelineVisualizer';
import {TrackEditor} from './components/TrackEditor';
import {StudioProvider, useStudio} from './context/StudioContext';
import {useSaveShortcut} from './hooks/useSaveShortcut';
import {selectedSampleAtom, vimModeAtom} from './state/editorAtoms';

function StudioWorkspace() {
    const {
        status,
        localSamples,
        editorRef,
        saveCurrent,
        handleEditorChange,
        handleSave,
        handleEvaluate,
        handleStop,
    } = useStudio();
    const vimMode = useAtomValue(vimModeAtom);
    const [selectedSample, setSelectedSample] = useAtom(selectedSampleAtom);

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

                <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
                    {selectedSample && (
                        <div className="min-h-0 flex-1">
                            <SampleEditor
                                sample={selectedSample}
                                onClose={() => setSelectedSample(null)}
                                onSampleUpdated={setSelectedSample}
                            />
                        </div>
                    )}
                    <div className={selectedSample ? 'hidden' : 'flex min-h-0 flex-1 flex-col'}>
                        <div className="min-h-0 flex-1">
                            <TrackEditor
                                ref={editorRef}
                                vimMode={vimMode}
                                localSamples={localSamples}
                                placeholderText="// Waiting for a .strudel track..."
                                onChange={handleEditorChange}
                                onSave={handleSave}
                                onTogglePlay={handleTogglePlay}
                            />
                        </div>
                        <TimelineVisualizer/>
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
