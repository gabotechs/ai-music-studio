/**
 * Shared HTTP client helpers used across multiple React UI panels.
 */
import type {
  ErrorResponse,
  GitCommitRequest,
  GitCommitResponse,
  GitRestoreFilesRequest,
  GitRestoreFilesResponse,
  ProjectGitHistoryResponse,
  ProjectTreeResponse,
} from '../../../@common/protocol';

/** Fetches the active project's tracks and samples (with `.yaml` metadata) from `GET /project`. */
export async function fetchProjectTree(): Promise<ProjectTreeResponse | null> {
  try {
    const res = await fetch('/project', { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as ProjectTreeResponse;
  } catch {
    return null;
  }
}

/** Fetches Git status and commit history for the active project (optionally filtered by paths). */
export async function fetchProjectGitHistory(opts?: {
  paths?: string[];
  limit?: number;
}): Promise<ProjectGitHistoryResponse | null> {
  try {
    const params = new URLSearchParams();
    for (const p of opts?.paths ?? []) {
      params.append('path', p);
    }
    if (opts?.limit) {
      params.set('limit', String(opts.limit));
    }
    const qs = params.toString();
    const res = await fetch(`/git/history${qs ? `?${qs}` : ''}`, {
      cache: 'no-store',
    });
    if (!res.ok) return null;
    return (await res.json()) as ProjectGitHistoryResponse;
  } catch {
    return null;
  }
}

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
