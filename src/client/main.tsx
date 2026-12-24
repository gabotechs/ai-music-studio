import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App';
import { fetchRenderJob, uploadRenderError, uploadRenderWav } from './lib/api';
import { renderPatchOffline } from './lib/strudel';

const renderId = new URLSearchParams(window.location.search).get('renderId');

if (renderId) {
  void (async () => {
    try {
      const job = await fetchRenderJob(renderId);
      const wav = await renderPatchOffline(job.code, job.durationSec);
      await uploadRenderWav(renderId, wav);
    } catch (err) {
      const message =
        err instanceof Error ? err.stack || err.message : String(err);
      await uploadRenderError(renderId, message);
    }
  })();
} else {
  const rootEl = document.getElementById('root');
  if (rootEl) {
    createRoot(rootEl).render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  }
}
