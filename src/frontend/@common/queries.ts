/**
 * Shared TanStack Query client, query keys, hooks, and invalidation helpers
 * for server-backed project and Git state.
 */
import { keepPreviousData, QueryClient, useQuery } from '@tanstack/react-query';
import { useAtom } from 'jotai';
import type {
  ProjectGitStatus,
  ProjectTreeResponse,
  SampleInfo,
} from '../../@common/protocol';
import {
  fetchGitFileContent,
  fetchProjectGitHistory,
  fetchProjectGitStatus,
  fetchProjectTree,
} from './api';
import { type SampleSelection, selectedSampleKeyAtom } from './atoms';

/** Creates a QueryClient tuned for local loopback studio state with SSE-driven invalidation. */
export function createStudioQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: Number.POSITIVE_INFINITY,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        retry: false,
      },
    },
  });
}

export const queryKeys = {
  projectTreeAll: ['projectTree'] as const,
  projectTree: (activeFile: string | null) =>
    ['projectTree', activeFile] as const,
  gitAll: ['git'] as const,
  gitStatus: (activeFile: string | null) =>
    ['git', 'status', activeFile] as const,
  gitHeadFile: (
    activeFile: string | null,
    head: string | null,
    trackName: string | null,
  ) => ['git', 'file', activeFile, head, trackName] as const,
  gitHistory: (
    activeFile: string | null,
    paths?: readonly string[],
    limit?: number,
  ) => ['git', 'history', activeFile, paths ?? null, limit ?? null] as const,
  gitWorkingDiff: (activeFile: string | null) =>
    ['git', 'diff', 'working', activeFile] as const,
};

/** Invalidates all cached Git queries and the project tree (which carries Git status badges). */
export function invalidateGitQueries(queryClient: QueryClient): Promise<void> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.gitAll }),
    queryClient.invalidateQueries({ queryKey: queryKeys.projectTreeAll }),
  ]).then(() => undefined);
}

/** Invalidates project tree and Git queries when samples change on disk. */
export function invalidateSampleQueries(
  queryClient: QueryClient,
): Promise<void> {
  return invalidateGitQueries(queryClient);
}

/** Queries the active project's tracks and samples (`GET /project`). */
export function useProjectTreeQuery(
  activeFile: string | null,
  options?: { enabled?: boolean },
) {
  return useQuery<ProjectTreeResponse | null>({
    queryKey: queryKeys.projectTree(activeFile),
    queryFn: ({ signal }) => fetchProjectTree(signal),
    placeholderData: keepPreviousData,
    enabled: options?.enabled ?? true,
  });
}

/** Queries Git status for the active project (`GET /git/status`). */
export function useProjectGitStatusQuery(activeFile: string | null) {
  return useQuery<ProjectGitStatus | null>({
    queryKey: queryKeys.gitStatus(activeFile),
    queryFn: async ({ signal }) => {
      const res = await fetchProjectGitStatus(signal);
      return res?.status ?? null;
    },
    placeholderData: keepPreviousData,
  });
}

/**
 * Queries the committed `HEAD` source of the active track for live Git gutter
 * indicators (`undefined` = disabled, `null` = untracked / no HEAD).
 */
export function useGitHeadFileQuery(
  activeFile: string | null,
  gitStatus: ProjectGitStatus | null | undefined,
): string | null | undefined {
  const isTrackFile = Boolean(activeFile && activeFile !== '(inline)');
  const trackName = isTrackFile
    ? (activeFile?.split(/[\\/]/).pop() ?? null)
    : null;
  const initialized = Boolean(gitStatus?.initialized);
  const head = gitStatus?.head ?? null;
  const canFetch = Boolean(isTrackFile && trackName && initialized && head);

  const query = useQuery<string | null>({
    queryKey: queryKeys.gitHeadFile(activeFile, head, trackName),
    queryFn: async ({ signal }) => {
      if (!trackName) return null;
      try {
        const res = await fetchGitFileContent('HEAD', trackName, signal);
        return res.content;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
        return null;
      }
    },
    enabled: canFetch,
  });

  if (!isTrackFile || !initialized || !trackName) {
    return undefined;
  }
  if (!head) {
    return null;
  }
  return query.data;
}

/** Queries Git history for the active project or specific relative paths (`GET /git/history`). */
export function useProjectGitHistoryQuery(
  activeFile: string | null,
  opts?: { paths?: string[]; limit?: number; enabled?: boolean },
) {
  return useQuery({
    queryKey: queryKeys.gitHistory(activeFile, opts?.paths, opts?.limit),
    queryFn: ({ signal }) =>
      fetchProjectGitHistory(
        { paths: opts?.paths, limit: opts?.limit },
        signal,
      ),
    placeholderData: keepPreviousData,
    enabled: opts?.enabled ?? true,
  });
}

/** Resolves a `{ scope, id }` selection against a loaded `ProjectTreeResponse`. */
export function resolveSelectedSample(
  tree: ProjectTreeResponse | null | undefined,
  key: SampleSelection | null,
): SampleInfo | null {
  if (!key || !tree) return null;
  const list =
    key.scope === 'project' ? tree.projectSamples : tree.sharedSamples;
  return list.find((s) => s.id === key.id) ?? null;
}

/**
 * Returns the currently selected `SampleInfo` derived live from the cached
 * project tree, plus a setter that stores only `{ scope, id }` so refreshes
 * update metadata in place without clobbering selection.
 */
export function useSelectedSample(activeFile: string | null) {
  const [key, setKey] = useAtom(selectedSampleKeyAtom);
  const { data: tree } = useProjectTreeQuery(activeFile);
  const selectedSample = resolveSelectedSample(tree, key);
  const setSelectedSample = (next: SampleSelection | null) => {
    setKey(next ? { scope: next.scope, id: next.id } : null);
  };
  return [selectedSample, setSelectedSample] as const;
}
