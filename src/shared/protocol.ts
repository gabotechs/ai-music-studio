/**
 * Shared protocol types exchanged between the Hono studio backend (`src/backend/`),
 * the CLI (`src/cli/`), the browser studio UI (`src/frontend/`), and the
 * standalone offline renderer (`src/offline-renderer/`).
 */

export const MIN_RENDER_DURATION_SEC = 0.5;
export const MAX_RENDER_DURATION_SEC = 120;
export const DEFAULT_RENDER_DURATION_SEC = 8;
export const MAX_PREROLL_BARS = 4;

/** 1-indexed inclusive bar range (matching the studio timeline's `Cycle 1.1`). */
export interface BarRange {
  startBar: number;
  endBar: number;
}

/** A single saved revision entry in a sample's `.yaml` sidecar. */
export interface SampleVersionEntry {
  /** Monotonic version number (1 = original). */
  version: number;
  /** ISO-8601 timestamp when this version was created. */
  createdAt: string;
  /** Revision-specific description of this version. */
  description: string;
  /** Path to this version's `.wav` file, relative to the `.yaml` sidecar. */
  path: string;
}

/** Name of a Server-Sent Event pushed from the server to the browser on `GET /events`. */
export type StudioEventName = 'connected' | 'play' | 'stop' | 'samples-changed';

/** SSE payload for the `play` event (Server -> Browser). */
export interface PlayCommand {
  /** Monotonic command ID echoed back in `POST /ack`. */
  id: string;
  /** Full `.strudel` source code to evaluate. */
  code: string;
  /** Workspace file path if loaded from disk, or `null` for inline code. */
  file: string | null;
}

/** SSE payload for the `stop` event (Server -> Browser). */
export interface StopCommand {
  /** Monotonic command ID echoed back in `POST /ack`. */
  id: string;
}

/** Job payload fetched by the headless renderer from `GET /render/:id/job`. */
export interface RenderJob {
  /** Monotonic render job ID. */
  id: string;
  /** `.strudel` source code to evaluate and render offline. */
  code: string;
  /** Workspace file path if loaded from disk, or `null` for inline code. */
  file: string | null;
  /** Duration in seconds to render (ignored when `bars` is provided). */
  durationSec?: number;
  /** Optional 1-indexed inclusive bar range to render. */
  bars?: BarRange;
  /** Optional number of pre-roll bars before `bars.startBar`. */
  prerollBars?: number;
  /** Optional lane names or `orbit:<n>` selectors to solo. */
  solo?: string[];
  /** Optional lane names or `orbit:<n>` selectors to mute. */
  mute?: string[];
}

/** Metadata describing an offline render result (returned in `X-Render-Meta`). */
export interface RenderMeta {
  bpm: number;
  cps: number;
  durationSec: number;
  bars?: BarRange;
  prerollBars?: number;
  solo?: string[];
  mute?: string[];
  activeLanes: string[];
}

/**
 * Acknowledgement sent from the browser engine to `POST /ack` after handling
 * a command, booting (`id: "hello"`), or performing a UI-initiated action.
 */
export interface EngineAck {
  /** Command ID being acknowledged (or `"hello"`, `"ui-play"`, `"ui-stop"`). */
  id: string;
  /** Whether the operation succeeded. */
  ok: boolean;
  /** Current Web Audio `AudioContext.state` (e.g. `"running"`, `"suspended"`). */
  audioState?: string;
  /** Whether Strudel is currently playing. */
  playing?: boolean;
  /** Active `.strudel` file path, if any. */
  activeFile?: string | null;
  /** Sound names currently loaded from `samples/`. */
  localSamples?: string[];
  /** Error message when `ok` is `false`. */
  error?: string;
}

/** Snapshot returned by `GET /status`. */
export interface StudioStatus {
  /** Whether the browser engine is connected to `/events`. */
  connected: boolean;
  /** Whether Strudel is currently playing. */
  playing: boolean;
  /** Current Web Audio `AudioContext.state`. */
  audioState: string;
  /** Active `.strudel` file path, if any. */
  activeFile: string | null;
  /** Active project folder name, or `null` if none. */
  activeProject: string | null;
  /** OS-appropriate directory where all song projects are stored. */
  projectsDir: string;
  /** Sound names currently loaded from `samples/`. */
  localSamples: string[];
  /** Last evaluation or runtime error, or `null` if healthy. */
  error: string | null;
}

/** Request body for `POST /play`. */
export interface PlayRequest {
  /** Inline `.strudel` source code (optional if `file` is provided). */
  code?: string;
  /** Path to a `.strudel` file on disk. */
  file?: string;
}

/** Request body for `POST /render`. */
export interface RenderRequest {
  /** Inline `.strudel` source code (optional if `file` is provided). */
  code?: string;
  /** Path to a `.strudel` file on disk. */
  file?: string;
  /** Duration in seconds to record (default: 8; ignored when `bars` is provided). */
  durationSec?: number;
  /** Optional 1-indexed inclusive bar range to render (e.g. bars 9–12). */
  bars?: BarRange;
  /** Optional number of pre-roll bars before `bars.startBar` (0–4). */
  prerollBars?: number;
  /** Optional lane names or `orbit:<n>` selectors to solo. */
  solo?: string[];
  /** Optional lane names or `orbit:<n>` selectors to mute. */
  mute?: string[];
}

/** Response body for `GET /file?path=...`. */
export interface FileResponse {
  ok: true;
  /** Resolved absolute path of the file on disk. */
  file: string;
  /** UTF-8 file contents. */
  code: string;
}

/** Request body for `POST /save`. */
export interface SaveRequest {
  /** Workspace path of the `.strudel` file to overwrite. */
  file: string;
  /** Updated `.strudel` source code. */
  code: string;
}

/** Response body for `POST /save`. */
export interface SaveResponse {
  ok: true;
  /** Resolved absolute path of the saved file. */
  file: string;
}

/** Standard error response returned by studio HTTP endpoints. */
export interface ErrorResponse {
  ok: false;
  error: string;
}

/** Strudel sample map returned by `GET /samples/strudel.json`. */
export interface SampleMap {
  _base: string;
  [soundName: string]: string | string[];
}

/** Destination scope for a recorded sample. */
export type SampleScope = 'project' | 'shared';

/** Response body for `POST /samples/record`. */
export interface SaveSampleResponse {
  ok: true;
  /** Sanitized sample name usable in Strudel (e.g. `s("my-clap")`). */
  name: string;
  /** Resolved absolute path of the saved `.wav` file on disk. */
  file: string;
  /** Where the sample was saved: active project or shared library. */
  scope: SampleScope;
}

/** Metadata and playback info for a single local audio sample. */
export interface SampleInfo {
  /** Strudel sound key (filename without extension, e.g. `"bluebass_one"`). */
  id: string;
  /** Where the sample lives: active project or shared library. */
  scope: SampleScope;
  /** Browser-playable URL under `/samples/...`. */
  url: string;
  /** Friendly display name from `<id>.yaml` (falls back to `id`). */
  name: string;
  /** Description from `<id>.yaml` (empty string if none). */
  description: string;
  /** Whether a `.yaml` metadata sidecar exists on disk. */
  hasMetadata: boolean;
  /** Currently active version number (if versioned). */
  version?: number;
  /** Timeline of saved versions for this sample. */
  versions?: SampleVersionEntry[];
}

/** Response body for `GET /project`. */
export interface ProjectTreeResponse {
  ok: true;
  /** Active project folder name under `projects/`, or `null` if none. */
  projectName: string | null;
  /** `.strudel` files in the active project. */
  tracks: Array<{ name: string; file: string }>;
  /** Project-local samples in `projects/<name>/samples/`. */
  projectSamples: SampleInfo[];
  /** Shared samples in `samples/`. */
  sharedSamples: SampleInfo[];
}

/** Request body for `POST /samples/metadata`. */
export interface UpdateSampleMetadataRequest {
  scope: SampleScope;
  id: string;
  name: string;
  description: string;
}

/** Request body for `POST /samples/delete`. */
export interface DeleteSampleRequest {
  scope: SampleScope;
  id: string;
}

/** Summary of a song project under `projects/`. */
export interface ProjectSummary {
  /** Project folder name (slug). */
  name: string;
  /** Absolute path to the project's primary `.strudel` file, or `null` if none exists. */
  entryFile: string | null;
  /** Number of `.strudel` tracks in the project. */
  trackCount: number;
  /** Last modified timestamp (epoch ms) for sorting recently used projects first. */
  updatedAt: number;
}

/** Response body for `GET /projects`. */
export interface ProjectsListResponse {
  ok: true;
  /** Currently active project folder name, or `null` if none. */
  activeProject: string | null;
  /** All projects under `projects/`, sorted by most recently updated first. */
  projects: ProjectSummary[];
}

/** Request body for `POST /projects`. */
export interface CreateProjectRequest {
  /** Desired project name (will be slugified into a folder name). */
  name: string;
}

/** Response body for `POST /projects`. */
export interface CreateProjectResponse {
  ok: true;
  /** Newly created project summary. */
  project: ProjectSummary;
}

/** Request body for `PATCH /projects/:name`. */
export interface RenameProjectRequest {
  /** Desired new project name (will be slugified into a folder name). */
  name: string;
}

/** Response body for `PATCH /projects/:name`. */
export interface RenameProjectResponse {
  ok: true;
  /** Previous project folder name. */
  previousName: string;
  /** Updated project summary after rename. */
  project: ProjectSummary;
  /** Updated active file path on the server, if any. */
  activeFile: string | null;
}

/** Response body for `DELETE /projects/:name`. */
export interface DeleteProjectResponse {
  ok: true;
  /** Deleted project folder name. */
  deleted: string;
  /** Current active file path on the server after deletion (`null` if cleared). */
  activeFile: string | null;
}

/** Request body for `POST /samples/version`. */
export interface SetSampleVersionRequest {
  scope: SampleScope;
  id: string;
  version: number;
}
