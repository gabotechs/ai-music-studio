/**
 * Shared HTTP client helpers used across the frontend shell and UI panels.
 */
import type {
  ErrorResponse,
  GitShowFileResponse,
  ProjectGitHistoryResponse,
  ProjectGitStatusResponse,
  ProjectTreeResponse,
} from '../../@common/protocol';

/** Fetches the active project's tracks and samples (with `.yaml` metadata) from `GET /project`. */
export async function fetchProjectTree(
  signal?: AbortSignal,
): Promise<ProjectTreeResponse | null> {
  try {
    const res = await fetch('/project', { cache: 'no-store', signal });
    if (!res.ok) return null;
    return (await res.json()) as ProjectTreeResponse;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    return null;
  }
}

/** Fetches Git status for the active project via `GET /git/status`. */
export async function fetchProjectGitStatus(
  signal?: AbortSignal,
): Promise<ProjectGitStatusResponse | null> {
  try {
    const res = await fetch('/git/status', { cache: 'no-store', signal });
    if (!res.ok) return null;
    return (await res.json()) as ProjectGitStatusResponse;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    return null;
  }
}

/** Fetches Git status and commit history for the active project (optionally filtered by paths). */
export async function fetchProjectGitHistory(
  opts?: {
    paths?: string[];
    limit?: number;
  },
  signal?: AbortSignal,
): Promise<ProjectGitHistoryResponse | null> {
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
      signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as ProjectGitHistoryResponse;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    return null;
  }
}

/** Fetches UTF-8 file contents at a specific Git ref via `GET /git/file`. */
export async function fetchGitFileContent(
  ref: string,
  filePath: string,
  signal?: AbortSignal,
): Promise<GitShowFileResponse> {
  const params = new URLSearchParams({ ref, path: filePath });
  const res = await fetch(`/git/file?${params.toString()}`, {
    cache: 'no-store',
    signal,
  });
  const data = (await res.json().catch(() => null)) as
    | GitShowFileResponse
    | ErrorResponse
    | null;
  if (!res.ok || !data?.ok) {
    throw new Error(
      data && !data.ok ? data.error : 'Failed to load file at commit',
    );
  }
  return data;
}
