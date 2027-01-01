/**
 * Shared audio file extension and MIME-type helpers for backend storage and routes.
 */
import path from 'node:path';

export const AUDIO_EXTS = new Set([
  '.wav',
  '.mp3',
  '.ogg',
  '.flac',
  '.m4a',
  '.webm',
]);

export const AUDIO_MIME: Record<string, string> = {
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.webm': 'audio/webm',
};

/** Returns the HTTP Content-Type for an audio file path, defaulting to octet-stream. */
export function getAudioMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return AUDIO_MIME[ext] || 'application/octet-stream';
}
