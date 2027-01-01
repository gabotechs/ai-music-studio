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
  ProjectsListResponse,
  ProjectTreeResponse,
  RenameProjectRequest,
  RenameProjectResponse,
  RenderJob,
  SampleScope,
  SaveRequest,
  SaveSampleResponse,
  SetSampleVersionRequest,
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

/** Switches a sample's active version via `POST /samples/version`. */
export async function setSampleVersion(
  body: SetSampleVersionRequest,
): Promise<void> {
  const res = await fetch('/samples/version', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as ErrorResponse | null;
    throw new Error(data?.error || 'Failed to set active version');
  }
}
