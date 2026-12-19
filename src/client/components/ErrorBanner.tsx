/**
 * Error banner for displaying Strudel evaluation or runtime errors.
 */
import { AlertCircle } from 'lucide-react';
import { useStudio } from '../context/StudioContext';

/** Renders a formatted error banner with stack trace output when an error is active. */
export function ErrorBanner() {
  const { error } = useStudio();
  if (!error) return null;

  return (
    <div className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-950/40 p-3 text-xs text-red-200">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
      <pre className="whitespace-pre-wrap font-mono">{error}</pre>
    </div>
  );
}
