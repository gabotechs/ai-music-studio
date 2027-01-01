/**
 * Entrypoint for the headless offline renderer page (`/offline-renderer/?renderId=<id>`).
 */
import { fetchRenderJob, uploadRenderError, uploadRenderWav } from './api';
import { renderPatchOffline } from './render';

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
}
