/**
 * HTTP helpers used by the headless offline renderer to fetch jobs and report
 * rendered WAV bytes or errors back to the studio backend.
 */
import type { RenderJob } from '../shared/protocol';

/** Fetches a headless render job from `GET /render/:id/job`. */
export async function fetchRenderJob(id: string): Promise<RenderJob> {
  const res = await fetch(`/render/${encodeURIComponent(id)}/job`, {
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch render job (${res.status})`);
  }
  return (await res.json()) as RenderJob;
}

/** Uploads a rendered `.wav` buffer to `POST /render/:id`. */
export async function uploadRenderWav(
  id: string,
  wav: ArrayBuffer,
): Promise<void> {
  await fetch(`/render/${encodeURIComponent(id)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'audio/wav' },
    body: wav,
  });
}

/** Reports a render failure to `POST /render/:id`. */
export async function uploadRenderError(
  id: string,
  error: string,
): Promise<void> {
  await fetch(`/render/${encodeURIComponent(id)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ok: false, error }),
  });
}
