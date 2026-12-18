/**
 * Shared protocol types exchanged between the Hono studio server (`server/`),
 * the CLI (`server/cli.ts`), and the browser studio monitor (`src/`).
 */

/** Name of a Server-Sent Event pushed from the server to the browser on `GET /events`. */
export type StudioEventName = 'connected' | 'play' | 'stop';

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
  /** Browser-side revision counter incremented on each evaluation. */
  revision?: number;
  /** Sound names currently loaded from `samples/`. */
  localSamples?: string[];
  /** Error message when `ok` is `false`. */
  error?: string;
}

/** Snapshot returned by `GET /status`. */
export interface StudioStatus {
  /** Whether at least one browser engine is connected to `/events`. */
  connected: boolean;
  /** Number of active SSE browser clients. */
  clients: number;
  /** Whether Strudel is currently playing. */
  playing: boolean;
  /** Current Web Audio `AudioContext.state`. */
  audioState: string;
  /** Active `.strudel` file path, if any. */
  activeFile: string | null;
  /** Latest evaluated revision number. */
  revision: number;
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
