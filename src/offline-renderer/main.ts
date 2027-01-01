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
      const { wav, meta } = await renderPatchOffline(job);
      await uploadRenderWav(renderId, wav, meta);
    } catch (err) {
      const message =
        err instanceof Error ? err.stack || err.message : String(err);
      await uploadRenderError(renderId, message);
    }
  })();
}
