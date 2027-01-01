/**
 * Collapsible right-hand Git panel for the active song project.
 * Tracks both `.strudel` files and project `samples/` in the project's real
 * Git repository, keeping Save (working tree) separate from Commit.
 */

import { useAtom, useAtomValue } from 'jotai';
import {
  Clock,
  Eye,
  EyeOff,
  FileDiff,
  GitBranch,
  GitCommitHorizontal,
  RotateCcw,
  Undo2,
  X,
} from 'lucide-react';
import {
  type FormEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import type {
  ErrorResponse,
  GitCheckoutRequest,
  GitCheckoutResponse,
  GitCommitEntry,
  GitDiffResponse,
  GitFileChangeStatus,
} from '../../@common/protocol';
import { fetchGitFileContent } from '../@common/api';
import {
  gitRevisionAtom,
  projectGitStatusAtom,
  samplesRevisionAtom,
} from '../@common/atoms';
import { useStudio } from '../studio-engine/StudioContext';
import {
  commitProjectChanges,
  fetchProjectGitHistory,
  restoreProjectFiles,
} from './@common/api';
import { commitPromptRequestAtom } from './@common/atoms';

/** Fetches a unified Git diff for working-tree changes or a specific commit via `GET /git/diff`. */
async function fetchProjectGitDiff(opts?: {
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

/** Checks out a commit SHA or branch (`main`) for the active project via `POST /git/checkout`. */
async function checkoutProjectRef(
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

export interface ProjectGitPanelProps {
  onClose: () => void;
}

const STATUS_BADGE: Record<
  GitFileChangeStatus,
  { letter: string; className: string; label: string }
> = {
  modified: {
    letter: 'M',
    className: 'bg-amber-500/20 text-amber-300',
    label: 'Modified',
  },
  added: {
    letter: 'A',
    className: 'bg-emerald-500/20 text-emerald-300',
    label: 'Added',
  },
  untracked: {
    letter: 'U',
    className: 'bg-sky-500/20 text-sky-300',
    label: 'Untracked',
  },
  deleted: {
    letter: 'D',
    className: 'bg-rose-500/20 text-rose-300',
    label: 'Deleted',
  },
  renamed: {
    letter: 'R',
    className: 'bg-violet-500/20 text-violet-300',
    label: 'Renamed',
  },
};

function getBasename(filePath: string | null): string | null {
  if (!filePath || filePath === '(inline)') return null;
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || null;
}

export function ProjectGitPanel({ onClose }: ProjectGitPanelProps) {
  const {
    activeFile,
    dirty,
    editorRef,
    handleApplyTrackCode,
    handleRefreshSamples,
    markTrackSaved,
  } = useStudio();
  const [gitRevision, setGitRevision] = useAtom(gitRevisionAtom);
  const samplesRevision = useAtomValue(samplesRevisionAtom);
  const notifyGitChanged = () => setGitRevision((n) => n + 1);
  const [gitStatus, setGitStatus] = useAtom(projectGitStatusAtom);
  const commitPromptRequest = useAtomValue(commitPromptRequestAtom);

  const [projectName, setProjectName] = useState<string | null>(null);
  const [commits, setCommits] = useState<GitCommitEntry[]>([]);
  const [scope, setScope] = useState<'all' | 'track'>('all');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [switchingRef, setSwitchingRef] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showWorkingDiff, setShowWorkingDiff] = useState(false);
  const [workingDiff, setWorkingDiff] = useState<string>('');
  const [previewCommitHash, setPreviewCommitHash] = useState<string | null>(
    null,
  );
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [confirmCheckoutRef, setConfirmCheckoutRef] = useState<{
    ref: string;
    label: string;
  } | null>(null);
  const [confirmDiscardAll, setConfirmDiscardAll] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const activeTrackName = getBasename(activeFile);

  const reloadHistory = useCallback(async () => {
    const paths =
      scope === 'track' && activeTrackName ? [activeTrackName] : undefined;
    const res = await fetchProjectGitHistory({ paths, limit: 50 });
    if (!res) return;
    setProjectName(res.projectName);
    setGitStatus(res.status);
    setCommits(res.commits);
  }, [scope, activeTrackName, setGitStatus]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh git history whenever files, samples, or git revision change
  useEffect(() => {
    setError(null);
    void reloadHistory();
  }, [activeFile, gitRevision, samplesRevision, scope, reloadHistory]);

  useEffect(() => {
    if (commitPromptRequest > 0) {
      inputRef.current?.focus();
    }
  }, [commitPromptRequest]);

  // Refresh working diff when expanded and gitRevision updates
  // biome-ignore lint/correctness/useExhaustiveDependencies: reload working diff on gitRevision updates
  useEffect(() => {
    if (!showWorkingDiff) return;
    void fetchProjectGitDiff()
      .then((res) => setWorkingDiff(res.diff))
      .catch(() => setWorkingDiff(''));
  }, [showWorkingDiff, gitRevision]);

  const changes = gitStatus?.changes ?? [];
  const hasPendingChanges = dirty || Boolean(gitStatus?.hasChanges);
  const trimmedMessage = message.trim();
  const canCommit = !busy && hasPendingChanges && trimmedMessage.length > 0;
  const canAmend =
    !busy &&
    Boolean(gitStatus?.head) &&
    (hasPendingChanges || trimmedMessage.length > 0);

  async function handleCommit(e: FormEvent) {
    e.preventDefault();
    if (!canCommit) return;

    setBusy(true);
    setError(null);
    try {
      const saveFile =
        dirty && activeFile && activeFile !== '(inline)'
          ? { file: activeFile, code: editorRef.current?.getValue() ?? '' }
          : undefined;
      const res = await commitProjectChanges({
        message: trimmedMessage,
        ...(saveFile ? { saveFile } : {}),
      });
      if (saveFile) {
        markTrackSaved(saveFile.code);
      }
      setGitStatus(res.status);
      setMessage('');
      setShowWorkingDiff(false);
      notifyGitChanged();
      await reloadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to commit changes');
    } finally {
      setBusy(false);
    }
  }

  async function handleAmend() {
    if (!canAmend) return;

    setBusy(true);
    setError(null);
    try {
      const saveFile =
        dirty && activeFile && activeFile !== '(inline)'
          ? { file: activeFile, code: editorRef.current?.getValue() ?? '' }
          : undefined;
      const res = await commitProjectChanges({
        amend: true,
        ...(trimmedMessage ? { message: trimmedMessage } : {}),
        ...(saveFile ? { saveFile } : {}),
      });
      if (saveFile) {
        markTrackSaved(saveFile.code);
      }
      setGitStatus(res.status);
      setMessage('');
      setShowWorkingDiff(false);
      notifyGitChanged();
      await reloadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to amend commit');
    } finally {
      setBusy(false);
    }
  }

  async function performCheckout(ref: string, force = false) {
    setSwitchingRef(ref);
    setError(null);
    try {
      const res = await checkoutProjectRef({ ref, force });
      setGitStatus(res.status);
      if (res.activeFileCode !== null) {
        await handleApplyTrackCode(res.activeFileCode);
      }
      await handleRefreshSamples();
      setConfirmCheckoutRef(null);
      setShowWorkingDiff(false);
      notifyGitChanged();
      await reloadHistory();
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 409 && !force) {
        setConfirmCheckoutRef({ ref, label: ref.slice(0, 7) });
      } else {
        setError(
          err instanceof Error ? err.message : 'Failed to checkout commit',
        );
      }
    } finally {
      setSwitchingRef(null);
    }
  }

  function handleRequestCheckout(ref: string, label: string) {
    if (hasPendingChanges) {
      setConfirmCheckoutRef({ ref, label });
      return;
    }
    void performCheckout(ref, false);
  }

  async function handleRestoreFiles(paths?: string[], ref?: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await restoreProjectFiles({
        ...(paths ? { paths } : {}),
        ...(ref ? { ref } : {}),
      });
      setGitStatus(res.status);
      if (res.activeFileCode !== null) {
        await handleApplyTrackCode(res.activeFileCode);
      }
      await handleRefreshSamples();
      setConfirmDiscardAll(false);
      setShowWorkingDiff(false);
      notifyGitChanged();
      await reloadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restore files');
    } finally {
      setBusy(false);
    }
  }

  async function handleTogglePreview(commit: GitCommitEntry) {
    if (previewCommitHash === commit.hash) {
      setPreviewCommitHash(null);
      setPreviewText(null);
      return;
    }
    setPreviewCommitHash(commit.hash);
    setPreviewText(null);
    setLoadingPreview(true);
    setError(null);
    try {
      if (scope === 'track' && activeTrackName) {
        const res = await fetchGitFileContent(commit.hash, activeTrackName);
        setPreviewText(res.content);
      } else {
        const res = await fetchProjectGitDiff({ ref: commit.hash });
        setPreviewText(res.diff || '(Binary or empty diff)');
      }
    } catch (err) {
      setPreviewCommitHash(null);
      setError(
        err instanceof Error ? err.message : 'Failed to load commit preview',
      );
    } finally {
      setLoadingPreview(false);
    }
  }

  if (!projectName && !gitStatus) {
    return null;
  }

  return (
    <aside
      aria-label="Project Git history"
      className="flex w-88 shrink-0 flex-col border-l border-zinc-800 bg-zinc-950 text-zinc-100"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-zinc-800 px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <GitBranch className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          <span className="text-xs font-semibold text-zinc-100">Git</span>
          {gitStatus?.branch ? (
            <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
              {gitStatus.branch}
            </span>
          ) : gitStatus?.detached && gitStatus.headShort ? (
            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
              detached · {gitStatus.headShort}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          {gitStatus?.detached && (
            <button
              type="button"
              disabled={busy || switchingRef !== null}
              onClick={() => handleRequestCheckout('main', 'main')}
              className="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-medium text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-40"
            >
              Return to main
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title="Close Git panel"
            aria-label="Close Git panel"
            className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">
        {error && (
          <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        {/* Working Tree & Commit Box */}
        <section className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              Working Tree
            </span>
            {dirty ? (
              <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                Unsaved edits
              </span>
            ) : hasPendingChanges ? (
              <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                {changes.length} {changes.length === 1 ? 'change' : 'changes'}
              </span>
            ) : (
              <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                Clean
              </span>
            )}
          </div>

          {changes.length > 0 && (
            <div className="mb-2.5 flex flex-col gap-1">
              {changes.map((change) => {
                const badge = STATUS_BADGE[change.status];
                return (
                  <div
                    key={change.path}
                    className="flex items-center justify-between gap-1.5 rounded bg-zinc-950/70 px-2 py-1 text-[11px]"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        title={badge.label}
                        className={`rounded px-1 py-0.2 font-mono text-[10px] font-semibold ${badge.className}`}
                      >
                        {badge.letter}
                      </span>
                      <span className="truncate font-mono text-zinc-300">
                        {change.path}
                      </span>
                    </div>
                    {gitStatus?.head && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRestoreFiles([change.path])}
                        title={`Discard changes to ${change.path}`}
                        aria-label={`Discard changes to ${change.path}`}
                        className="shrink-0 rounded p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-rose-300 disabled:opacity-40"
                      >
                        <Undo2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}

              <button
                type="button"
                onClick={() => setShowWorkingDiff((prev) => !prev)}
                className="mt-1 inline-flex items-center gap-1 self-start text-[11px] text-zinc-400 hover:text-zinc-200"
              >
                <FileDiff className="h-3 w-3" />
                {showWorkingDiff ? 'Hide diff' : 'View diff'}
              </button>

              {showWorkingDiff && (
                <pre className="mt-1 max-h-48 overflow-auto rounded border border-zinc-800 bg-zinc-950 p-2 font-mono text-[10px] leading-relaxed text-zinc-300">
                  {workingDiff || '(Binary or untracked files only)'}
                </pre>
              )}
            </div>
          )}

          <form
            onSubmit={(e) => void handleCommit(e)}
            className="flex flex-col gap-2"
          >
            <input
              ref={inputRef}
              type="text"
              aria-label="Commit message"
              placeholder="Commit message (e.g. Add chorus bass)..."
              value={message}
              disabled={busy}
              onChange={(e) => setMessage(e.target.value)}
              className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-emerald-500/60 focus:outline-none"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="submit"
                disabled={!canCommit}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <GitCommitHorizontal className="h-3.5 w-3.5" />
                {busy ? 'Committing...' : 'Commit'}
              </button>
              {gitStatus?.head && (
                <button
                  type="button"
                  disabled={!canAmend}
                  onClick={() => void handleAmend()}
                  title="Amend the latest commit (git commit --amend)"
                  className="rounded-md border border-zinc-700 bg-zinc-800 px-2 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Amend
                </button>
              )}
              {hasPendingChanges && gitStatus?.head && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmDiscardAll(true)}
                  title="Discard all uncommitted changes back to HEAD"
                  className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-40"
                >
                  <RotateCcw className="h-3 w-3" />
                  Discard
                </button>
              )}
            </div>
          </form>
        </section>

        {/* Commit History */}
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              <Clock className="h-3 w-3" />
              Commits ({commits.length})
            </div>
            {activeTrackName && (
              <div className="flex rounded-md border border-zinc-800 bg-zinc-900 p-0.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => setScope('all')}
                  className={`rounded px-1.5 py-0.5 font-medium transition-colors ${
                    scope === 'all'
                      ? 'bg-zinc-800 text-zinc-100'
                      : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  Project
                </button>
                <button
                  type="button"
                  onClick={() => setScope('track')}
                  className={`rounded px-1.5 py-0.5 font-mono font-medium transition-colors ${
                    scope === 'track'
                      ? 'bg-zinc-800 text-zinc-100'
                      : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  {activeTrackName}
                </button>
              </div>
            )}
          </div>

          {commits.length === 0 ? (
            <p className="rounded-md border border-dashed border-zinc-800 px-3 py-3 text-xs leading-relaxed text-zinc-500">
              No commits yet. Saving updates files on disk; commit above to
              snapshot tracks and project samples in Git.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {commits.map((commit) => {
                const isHead = commit.isHead;
                const checkoutTarget = commit.refs.includes('main')
                  ? 'main'
                  : commit.hash;
                const checkoutLabel = commit.refs.includes('main')
                  ? 'main'
                  : commit.shortHash;
                const isSwitching = switchingRef === checkoutTarget;
                const isPreviewing = previewCommitHash === commit.hash;

                return (
                  <div
                    key={commit.hash}
                    className={`rounded-md border transition-colors ${
                      isHead
                        ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-100'
                        : 'border-zinc-800 bg-zinc-900/60 text-zinc-300'
                    }`}
                  >
                    <div className="p-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <code className="font-mono font-semibold text-sky-400">
                              {commit.shortHash}
                            </code>
                            {isHead && (
                              <span className="rounded bg-emerald-500/25 px-1.5 py-0.5 text-[10px] font-medium text-emerald-200">
                                HEAD
                              </span>
                            )}
                            {commit.refs.map((ref) => (
                              <span
                                key={ref}
                                className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300"
                              >
                                {ref}
                              </span>
                            ))}
                          </div>
                          <div className="mt-1 text-xs text-zinc-200">
                            {commit.message}
                          </div>
                          <div className="mt-1 text-[10px] text-zinc-500">
                            {commit.date
                              ? new Date(commit.date).toLocaleString()
                              : ''}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => void handleTogglePreview(commit)}
                          title={
                            isPreviewing
                              ? `Hide ${commit.shortHash} preview`
                              : `Preview ${commit.shortHash}`
                          }
                          aria-label={
                            isPreviewing
                              ? `Hide ${commit.shortHash} preview`
                              : `Preview ${commit.shortHash}`
                          }
                          className="shrink-0 rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                        >
                          {isPreviewing ? (
                            <EyeOff className="h-3.5 w-3.5" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>

                      {!isHead && (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy || switchingRef !== null}
                            onClick={() =>
                              handleRequestCheckout(
                                checkoutTarget,
                                checkoutLabel,
                              )
                            }
                            className="rounded border border-zinc-700 bg-zinc-800 px-2 py-0.5 text-[11px] font-medium text-zinc-200 hover:border-emerald-500/50 hover:bg-zinc-700 disabled:opacity-40"
                          >
                            {isSwitching ? 'Switching...' : 'Checkout'}
                          </button>
                          {activeTrackName && (
                            <button
                              type="button"
                              disabled={busy || switchingRef !== null}
                              onClick={() =>
                                void handleRestoreFiles(
                                  [activeTrackName],
                                  commit.hash,
                                )
                              }
                              title={`Restore ${activeTrackName} from ${commit.shortHash} into working tree`}
                              className="rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[11px] text-zinc-300 hover:border-zinc-700 hover:text-zinc-100 disabled:opacity-40"
                            >
                              Restore {activeTrackName}
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {isPreviewing && (
                      <div className="border-t border-zinc-800/80 bg-zinc-950/90 p-2">
                        {loadingPreview ? (
                          <div className="text-[11px] text-zinc-500">
                            Loading...
                          </div>
                        ) : (
                          <pre className="max-h-48 overflow-auto font-mono text-[10px] leading-relaxed text-zinc-300">
                            {previewText}
                          </pre>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Confirm Checkout with Uncommitted Changes */}
      {confirmCheckoutRef !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="checkout-git-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget && switchingRef === null) {
              setConfirmCheckoutRef(null);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && switchingRef === null) {
              setConfirmCheckoutRef(null);
            }
          }}
        >
          <div className="w-full max-w-sm rounded-lg border border-zinc-800 bg-zinc-900 p-5 shadow-xl">
            <h3
              id="checkout-git-title"
              className="text-sm font-semibold text-zinc-100"
            >
              Checkout {confirmCheckoutRef.label}?
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-zinc-400">
              You have uncommitted changes in this project. Switching to{' '}
              <code className="font-mono text-zinc-200">
                {confirmCheckoutRef.label}
              </code>{' '}
              will discard those changes. Commit first if you want to keep them.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={switchingRef !== null}
                onClick={() => setConfirmCheckoutRef(null)}
                className="rounded-md border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={switchingRef !== null}
                onClick={() =>
                  void performCheckout(confirmCheckoutRef.ref, true)
                }
                className="rounded-md bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-40"
              >
                {switchingRef !== null ? 'Switching...' : 'Discard & Checkout'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Discard All Uncommitted Changes */}
      {confirmDiscardAll && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="discard-git-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) {
              setConfirmDiscardAll(false);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !busy) {
              setConfirmDiscardAll(false);
            }
          }}
        >
          <div className="w-full max-w-sm rounded-lg border border-zinc-800 bg-zinc-900 p-5 shadow-xl">
            <h3
              id="discard-git-title"
              className="text-sm font-semibold text-zinc-100"
            >
              Discard all uncommitted changes?
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-zinc-400">
              This resets tracked files back to{' '}
              <code className="font-mono text-zinc-200">HEAD</code> and removes
              untracked files in this project.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmDiscardAll(false)}
                className="rounded-md border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRestoreFiles()}
                className="inline-flex items-center gap-1.5 rounded-md bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {busy ? 'Discarding...' : 'Discard All'}
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
