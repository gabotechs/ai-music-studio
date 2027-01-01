/**
 * Shared frontend structural interfaces exchanged across studio panels and engine.
 */

export interface TrackEditorHandle {
  /** Returns the current document text in the editor. */
  getValue: () => string;
  /** Replaces the document text, optionally resetting undo history. */
  setValue: (code: string, options?: { clearHistory?: boolean }) => void;
  /** Displays an evaluation error as inline IDE diagnostics, or clears them when `null`. */
  setError: (err: unknown | null) => void;
  /** Selects, centers, and focuses a 0-based character offset range in the editor. */
  revealRange: (startOffset: number, endOffset: number) => void;
}
