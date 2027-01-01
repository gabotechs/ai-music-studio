/**
 * Read-only timeline showing a sample's recorded version history from its
 * `.yaml` sidecar.
 */
import { Clock } from 'lucide-react';
import type { SampleVersionEntry } from '../../shared/protocol';

export interface SampleVersionTimelineProps {
  sampleId: string;
  file: string;
  version?: number;
  versions?: SampleVersionEntry[];
  switchingVersion?: number | null;
  onSelectVersion?: (version: number) => void;
}

export function SampleVersionTimeline({
  sampleId: _sampleId,
  file,
  version,
  versions,
  switchingVersion = null,
  onSelectVersion,
}: SampleVersionTimelineProps) {
  const hasRealHistory = Boolean(versions && versions.length > 0);
  const entries =
    versions && versions.length > 0
      ? [...versions].sort((a, b) => b.version - a.version)
      : [
          {
            version: 1,
            createdAt: '',
            description: 'Current audio',
            path: file,
          },
        ];
  const currentVersion = version ?? entries[0]?.version ?? 1;

  return (
    <section className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-4">
      <div className="mb-3 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-zinc-500">
        <Clock className="h-3.5 w-3.5" />
        Version Timeline
      </div>
      <div className="flex flex-col gap-2">
        {entries.map((entry) => {
          const isCurrent = entry.version === currentVersion;
          const isSwitching = switchingVersion === entry.version;
          const wavName = entry.path || file;
          const canSelect =
            !isCurrent && hasRealHistory && Boolean(onSelectVersion);
          return (
            <button
              key={entry.version}
              type="button"
              disabled={!canSelect || switchingVersion !== null}
              onClick={() => {
                if (canSelect) onSelectVersion?.(entry.version);
              }}
              className={`flex w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs transition-colors ${
                isCurrent
                  ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-100'
                  : canSelect
                    ? 'cursor-pointer border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-emerald-500/40 hover:bg-zinc-900/90'
                    : 'border-zinc-800 bg-zinc-950/70 text-zinc-300'
              } disabled:cursor-default`}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold">
                    v{entry.version}
                  </span>
                  {isCurrent && (
                    <span className="rounded bg-emerald-500/25 px-1.5 py-0.5 text-[10px] font-medium text-emerald-200">
                      Active
                    </span>
                  )}
                  {isSwitching && (
                    <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300">
                      Switching...
                    </span>
                  )}
                  {entry.description && (
                    <span className="truncate text-zinc-300">
                      {entry.description}
                    </span>
                  )}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-zinc-500">
                  <code className="font-mono text-zinc-400">{wavName}</code>
                  {entry.createdAt && (
                    <span>· {new Date(entry.createdAt).toLocaleString()}</span>
                  )}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
