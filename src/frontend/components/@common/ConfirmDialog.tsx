/**
 * Reusable modal confirmation dialog with backdrop click and Escape dismissal.
 */
import { type ReactNode, useEffect, useId } from 'react';

export interface ConfirmDialogProps {
  title: ReactNode;
  children: ReactNode;
  error?: string | null;
  confirmLabel: string;
  confirmIcon?: ReactNode;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Renders a destructive confirmation modal with consistent keyboard and backdrop dismissal. */
export function ConfirmDialog({
  title,
  children,
  error,
  confirmLabel,
  confirmIcon,
  busy = false,
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  const titleId = useId();

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.stopPropagation();
        onCancel();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [busy, onCancel]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) {
          onCancel();
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !busy) {
          onCancel();
        }
      }}
    >
      <div className="w-full max-w-sm rounded-lg border border-zinc-800 bg-zinc-900 p-5 shadow-xl">
        <h3 id={titleId} className="text-sm font-semibold text-zinc-100">
          {title}
        </h3>
        <p className="mt-2 text-xs leading-relaxed text-zinc-400">{children}</p>
        {error && (
          <div className="mt-3 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-md border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="inline-flex items-center gap-1.5 rounded-md bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-40"
          >
            {confirmIcon}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
