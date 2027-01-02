/**
 * Shared HTTP mutation helpers used across multiple React UI panels.
 */
import type {
  ErrorResponse,
  GitCommitRequest,
  GitCommitResponse,
  GitRestoreFilesRequest,
  GitRestoreFilesResponse,
} from '../../../@common/protocol';

/** Stages and commits changes (or amends HEAD) in the active project via `POST /git/commit`. */
export async function commitProjectChanges(
  body: GitCommitRequest,
): Promise<GitCommitResponse> {
  const res = await fetch('/git/commit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as
    | GitCommitResponse
    | ErrorResponse
    | null;
  if (!res.ok || !data?.ok) {
    throw new Error(
      data && !data.ok ? data.error : 'Failed to commit project changes',
    );
  }
  return data;
}

/** Restores specific files from a commit or discards uncommitted changes via `POST /git/restore`. */
export async function restoreProjectFiles(
  body: GitRestoreFilesRequest,
): Promise<GitRestoreFilesResponse> {
  const res = await fetch('/git/restore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as
    | GitRestoreFilesResponse
    | ErrorResponse
    | null;
  if (!res.ok || !data?.ok) {
    throw new Error(
      data && !data.ok ? data.error : 'Failed to restore project files',
    );
  }
  return data;
}
