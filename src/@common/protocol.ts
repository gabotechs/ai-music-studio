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

/** Five-band spectral energy breakdown (percentages summing to ~100%). */
export interface AudioSpectrumBands {
  sub: number;
  low: number;
  mid: number;
  high: number;
  air: number;
}

/** Deterministic PCM loudness and spectral metrics computed on a rendered WAV. */
export interface RenderAudioMetrics {
  peakDb: number;
  rmsDb: number;
  crestDb: number;
  clipping: boolean;
  silent: boolean;
  centroidHz: number;
  bands: AudioSpectrumBands;
}

/** Name of a Server-Sent Event pushed from the server to the browser on `GET /events`. */
export type StudioEventName =
  | 'connected'
  | 'replaced'
  | 'play'
  | 'stop'
  | 'samples-changed'
  | 'git-changed';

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
  metrics?: RenderAudioMetrics;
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
  /** Resolved absolute path of the saved `.yaml` metadata sidecar on disk. */
  metadataFile?: string;
  /** Where the sample was saved: active project or shared library. */
  scope: SampleScope;
}

/** Working-tree change status reported by Git for a project file. */
export type GitFileChangeStatus =
  'modified' | 'added' | 'deleted' | 'untracked' | 'renamed';

/** A single changed file in a project's Git working tree. */
export interface GitFileChange {
  /** Relative POSIX path inside the project folder (e.g. `"track.strudel"`, `"samples/kick.wav"`). */
  path: string;
  /** Working-tree status of the file. */
  status: GitFileChangeStatus;
  /** High-level category for grouping in the UI. */
  kind: 'track' | 'sample' | 'other';
}

/** A single Git commit entry from a project's history. */
export interface GitCommitEntry {
  /** Full 40-char commit SHA. */
  hash: string;
  /** Abbreviated commit SHA. */
  shortHash: string;
  /** ISO-8601 author date. */
  date: string;
  /** Commit author name. */
  author: string;
  /** First-line commit subject. */
  message: string;
  /** Branch or tag names pointing at this commit (e.g. `["main"]`). */
  refs: string[];
  /** Whether `HEAD` currently points at this commit. */
  isHead: boolean;
}

/** Git repository status for the active project. */
export interface ProjectGitStatus {
  /** Whether the project directory has a `.git` repository. */
  initialized: boolean;
  /** Current checked-out branch name (e.g. `"main"`), or `null` when detached/unborn. */
  branch: string | null;
  /** Current `HEAD` full commit SHA, or `null` if no commits exist yet. */
  head: string | null;
  /** Current `HEAD` short commit SHA, or `null` if no commits exist yet. */
  headShort: string | null;
  /** Whether `HEAD` is detached on a specific commit. */
  detached: boolean;
  /** Uncommitted working-tree changes across the project. */
  changes: GitFileChange[];
  /** Convenience flag equal to `changes.length > 0`. */
  hasChanges: boolean;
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
  /** Uncommitted Git status for project-scoped samples (`undefined` when clean or shared). */
  gitStatus?: GitFileChangeStatus;
}

/** Metadata and Git status for a single `.strudel` track in a project. */
export interface TrackInfo {
  /** Track filename (e.g. `"track.strudel"`). */
  name: string;
  /** Absolute path to the working copy `.strudel` file on disk. */
  file: string;
  /** Uncommitted Git status (`undefined` when clean). */
  gitStatus?: GitFileChangeStatus;
}

/** Response body for `GET /project`. */
export interface ProjectTreeResponse {
  ok: true;
  /** Active project folder name under `projects/`, or `null` if none. */
  projectName: string | null;
  /** `.strudel` files in the active project. */
  tracks: TrackInfo[];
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
  /** Optional explicit project folder name (overrides active project when `scope === 'project'`). */
  project?: string;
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

/** Response body for `GET /git/status`. */
export interface ProjectGitStatusResponse {
  ok: true;
  projectName: string | null;
  status: ProjectGitStatus | null;
}

/** Response body for `GET /git/history`. */
export interface ProjectGitHistoryResponse {
  ok: true;
  projectName: string | null;
  status: ProjectGitStatus | null;
  commits: GitCommitEntry[];
}

/** Response body for `GET /git/diff`. */
export interface GitDiffResponse {
  ok: true;
  diff: string;
}

/** Response body for `GET /git/file`. */
export interface GitShowFileResponse {
  ok: true;
  ref: string;
  path: string;
  content: string;
}

/** Request body for `POST /git/commit`. */
export interface GitCommitRequest {
  /** Commit message (optional only when `amend` is `true`). */
  message?: string;
  /** Optional relative paths inside the project to stage; omits to stage all changes. */
  paths?: string[];
  /** Optional unsaved track buffer to write to disk before committing. */
  saveFile?: { file: string; code: string };
  /** Amend the latest commit instead of creating a new one. */
  amend?: boolean;
}

/** Response body for `POST /git/commit`. */
export interface GitCommitResponse {
  ok: true;
  commit: GitCommitEntry;
  status: ProjectGitStatus;
}

/** Request body for `POST /git/checkout`. */
export interface GitCheckoutRequest {
  /** Commit SHA or branch name (e.g. `"main"`) to check out. */
  ref: string;
  /** Discard uncommitted changes before checking out when `true`. */
  force?: boolean;
}

/** Response body for `POST /git/checkout`. */
export interface GitCheckoutResponse {
  ok: true;
  status: ProjectGitStatus;
  /** Updated active `.strudel` file contents after checkout, if the active file exists. */
  activeFileCode: string | null;
}

/** Request body for `POST /git/restore`. */
export interface GitRestoreFilesRequest {
  /** Relative project paths to restore (or omit to discard all uncommitted changes to HEAD). */
  paths?: string[];
  /** Commit SHA or ref to restore from; omit to discard uncommitted changes back to `HEAD`. */
  ref?: string;
}

/** Response body for `POST /git/restore`. */
export interface GitRestoreFilesResponse {
  ok: true;
  status: ProjectGitStatus;
  /** Updated active `.strudel` file contents after restore, if the active file exists. */
  activeFileCode: string | null;
}
