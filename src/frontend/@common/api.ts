/**
 * Shared HTTP client helpers used across the frontend shell and UI panels.
 */
import type {
  ErrorResponse,
  GitShowFileResponse,
} from '../../@common/protocol';

/** Fetches UTF-8 file contents at a specific Git ref via `GET /git/file`. */
export async function fetchGitFileContent(
  ref: string,
  filePath: string,
): Promise<GitShowFileResponse> {
  const params = new URLSearchParams({ ref, path: filePath });
  const res = await fetch(`/git/file?${params.toString()}`, {
    cache: 'no-store',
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
