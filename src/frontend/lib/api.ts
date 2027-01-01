/**
 * HTTP client helpers for communicating with the Hono studio server.
 */
import type {
  CreateProjectRequest,
  CreateProjectResponse,
  DeleteProjectResponse,
  DeleteSampleRequest,
  EngineAck,
  ErrorResponse,
  FileResponse,
  GitCheckoutRequest,
  GitCheckoutResponse,
  GitCommitRequest,
  GitCommitResponse,
  GitDiffResponse,
  GitRestoreFilesRequest,
  GitRestoreFilesResponse,
  GitShowFileResponse,
  ProjectGitHistoryResponse,
  ProjectGitStatusResponse,
  ProjectsListResponse,
  ProjectTreeResponse,
  RenameProjectRequest,
  RenameProjectResponse,
  SampleScope,
  SaveRequest,
  SaveSampleResponse,
  UpdateSampleMetadataRequest,
} from '../../shared/protocol';

/** Sends an engine acknowledgement to `POST /ack`. */
export async function sendAck(payload: EngineAck): Promise<void> {
  await fetch('/ack', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

/** Fetches a `.strudel` file from `GET /file?path=...`, or returns `null` if unavailable. */
export async function fetchTrackFile(
  path: string,
): Promise<FileResponse | null> {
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

/** Uploads a recorded `.wav` sample and its metadata to `POST /samples/record`. */
export async function uploadRecordedSample(
  wavBlob: Blob,
  name: string,
  scope: SampleScope,
  friendlyName?: string,
  description?: string,
): Promise<SaveSampleResponse> {
  const formData = new FormData();
  formData.append('audio', wavBlob, `${name}.wav`);
  formData.append('name', name);
  formData.append('scope', scope);
  if (friendlyName) formData.append('friendlyName', friendlyName);
  if (description) formData.append('description', description);

  const res = await fetch('/samples/record', {
    method: 'POST',
    body: formData,
  });
  const data = (await res.json()) as SaveSampleResponse | ErrorResponse;
  if (!res.ok || !data.ok) {
    throw new Error(!data.ok ? data.error : 'Failed to save recorded sample');
  }
  return data;
}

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

/** Fetches all song projects under `projects/` from `GET /projects`. */
export async function fetchProjects(): Promise<ProjectsListResponse | null> {
  try {
    const res = await fetch('/projects', { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as ProjectsListResponse;
  } catch {
    return null;
  }
}

/** Scaffolds a new song project under `projects/<slug>/` via `POST /projects`. */
export async function createProject(
  body: CreateProjectRequest,
): Promise<CreateProjectResponse> {
  const res = await fetch('/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as
    | CreateProjectResponse
    | ErrorResponse
    | null;
  if (!res.ok || !data?.ok) {
    throw new Error(data && !data.ok ? data.error : 'Failed to create project');
  }
  return data;
}

/** Renames an existing song project via `PATCH /projects/:name`. */
export async function renameProject(
  currentName: string,
  body: RenameProjectRequest,
): Promise<RenameProjectResponse> {
  const res = await fetch(`/projects/${encodeURIComponent(currentName)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as
    | RenameProjectResponse
    | ErrorResponse
    | null;
  if (!res.ok || !data?.ok) {
    throw new Error(data && !data.ok ? data.error : 'Failed to rename project');
  }
  return data;
}

/** Permanently deletes an existing song project via `DELETE /projects/:name`. */
export async function deleteProject(
  name: string,
): Promise<DeleteProjectResponse> {
  const res = await fetch(`/projects/${encodeURIComponent(name)}`, {
    method: 'DELETE',
  });
  const data = (await res.json().catch(() => null)) as
    | DeleteProjectResponse
    | ErrorResponse
    | null;
  if (!res.ok || !data?.ok) {
    throw new Error(data && !data.ok ? data.error : 'Failed to delete project');
  }
  return data;
}

/** Creates or updates a sample's `.yaml` metadata sidecar via `POST /samples/metadata`. */
export async function updateSampleMetadata(
  body: UpdateSampleMetadataRequest,
): Promise<void> {
  const res = await fetch('/samples/metadata', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as ErrorResponse | null;
    throw new Error(data?.error || 'Failed to update sample metadata');
  }
}

/** Deletes a sample audio file and its `.yaml` sidecar via `POST /samples/delete`. */
export async function deleteSample(body: DeleteSampleRequest): Promise<void> {
  const res = await fetch('/samples/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as ErrorResponse | null;
    throw new Error(data?.error || 'Failed to delete sample');
  }
}

/** Fetches Git status for the active project via `GET /git/status`. */
export async function fetchProjectGitStatus(): Promise<ProjectGitStatusResponse | null> {
  try {
    const res = await fetch('/git/status', { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as ProjectGitStatusResponse;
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

/** Fetches a unified Git diff for working-tree changes or a specific commit via `GET /git/diff`. */
export async function fetchProjectGitDiff(opts?: {
  paths?: string[];
  ref?: string;
}): Promise<GitDiffResponse> {
  const params = new URLSearchParams();
  for (const p of opts?.paths ?? []) {
    params.append('path', p);
  }
  if (opts?.ref) {
    params.set('ref', opts.ref);
  }
  const qs = params.toString();
  const res = await fetch(`/git/diff${qs ? `?${qs}` : ''}`, {
    cache: 'no-store',
  });
  const data = (await res.json().catch(() => null)) as
    | GitDiffResponse
    | ErrorResponse
    | null;
  if (!res.ok || !data?.ok) {
    throw new Error(data && !data.ok ? data.error : 'Failed to load git diff');
  }
  return data;
}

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

/** Builds a browser-playable URL for a binary file at a specific Git ref (`GET /git/blob`). */
export function getGitBlobUrl(ref: string, filePath: string): string {
  const params = new URLSearchParams({ ref, path: filePath });
  return `/git/blob?${params.toString()}`;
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

/** Checks out a commit SHA or branch (`main`) for the active project via `POST /git/checkout`. */
export async function checkoutProjectRef(
  body: GitCheckoutRequest,
): Promise<GitCheckoutResponse> {
  const res = await fetch('/git/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as
    | GitCheckoutResponse
    | ErrorResponse
    | null;
  if (!res.ok || !data?.ok) {
    const err = new Error(
      data && !data.ok ? data.error : 'Failed to checkout commit',
    ) as Error & { status?: number };
    err.status = res.status;
    throw err;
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
