/**
 * HTTP client helpers for communicating with the Hono studio server.
 */
import type { EngineAck, FileResponse, SaveRequest } from '../../shared/protocol';

/** Sends an engine acknowledgement to `POST /ack`. */
export async function sendAck(payload: EngineAck): Promise<void> {
  await fetch('/ack', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

/** Fetches a `.strudel` file from `GET /file?path=...`, or returns `null` if unavailable. */
export async function fetchTrackFile(path: string): Promise<FileResponse | null> {
  try {
    const res = await fetch(`/file?path=${encodeURIComponent(path)}`);
    if (!res.ok) return null;
    return (await res.json()) as FileResponse;
  } catch {
    return null;
  }
}

/** Saves updated `.strudel` source code to disk via `POST /save`. */
export async function saveTrackFile(body: SaveRequest): Promise<void> {
  await fetch('/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}
