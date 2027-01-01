/**
 * Scoped Hono sub-router and Git operations for project-level version history
 * (`/git/*`), mounted onto the studio server via `app.route('/git', createGitRoutes(...))`.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { Hono } from 'hono';
import type {
  ErrorResponse,
  GitCheckoutRequest,
  GitCheckoutResponse,
  GitCommitEntry,
  GitCommitRequest,
  GitCommitResponse,
  GitDiffResponse,
  GitRestoreFilesRequest,
  GitRestoreFilesResponse,
  GitShowFileResponse,
  ProjectGitHistoryResponse,
  ProjectGitStatus,
  ProjectGitStatusResponse,
} from '../../@common/protocol.ts';
import { getAudioMimeType } from '../@common/audio.ts';
import {
  createGit,
  ensureProjectRepo,
  GitError,
  getHeadSha,
  getProjectGitStatus,
  isGitRepo,
  resolveCommitConfig,
  sanitizeRelPath,
  validateRef,
  wrapGitError,
} from '../@common/git.ts';
import type { ActiveProject } from '../@common/types.ts';

function parseRefs(rawRefs: string): string[] {
  if (!rawRefs.trim()) return [];
  const refs: string[] = [];
  for (const part of rawRefs.split(',')) {
    const trimmed = part.trim();
    if (!trimmed || trimmed === 'HEAD') continue;
    if (trimmed.startsWith('HEAD -> ')) {
      refs.push(trimmed.slice('HEAD -> '.length).trim());
    } else if (trimmed.startsWith('tag: ')) {
      refs.push(trimmed.slice('tag: '.length).trim());
    } else {
      refs.push(trimmed);
    }
  }
  return refs;
}

/**
 * Returns commit history for a project (or filtered to specific relative paths
 * such as `["track.strudel"]` or `["samples/kick.wav", "samples/kick.yaml"]`).
 */
export async function getProjectGitLog(
  projectDir: string,
  opts: { paths?: string[]; limit?: number } = {},
): Promise<GitCommitEntry[]> {
  const resolvedDir = path.resolve(projectDir);
  if (!(await isGitRepo(resolvedDir))) {
    return [];
  }

  const git = await createGit(resolvedDir);
  const head = await getHeadSha(git);
  if (!head) {
    return [];
  }

  const limit = Math.max(1, Math.min(200, opts.limit ?? 50));
  const relPaths = (opts.paths ?? []).map((p) =>
    sanitizeRelPath(resolvedDir, p),
  );
  const args = ['--all', '-n', String(limit)];
  if (relPaths.length === 1) {
    args.push('--follow');
  }
  if (relPaths.length > 0) {
    args.push('--', ...relPaths);
  }

  try {
    const log = await git.log(args);
    return log.all.map((entry) => ({
      hash: entry.hash,
      shortHash: entry.hash.slice(0, 7),
      date: entry.date,
      author: entry.author_name,
      message: entry.message,
      refs: parseRefs(entry.refs),
      isHead: entry.hash === head,
    }));
  } catch {
    return [];
  }
}

/**
 * Stages changes (all changes or specific relative `paths`) and creates a Git
 * commit, or amends `HEAD` when `amend: true`.
 */
export async function commitProjectChanges(
  projectDir: string,
  opts: { message?: string; paths?: string[]; amend?: boolean },
): Promise<{ commit: GitCommitEntry; status: ProjectGitStatus }> {
  const resolvedDir = path.resolve(projectDir);
  await ensureProjectRepo(resolvedDir);

  const baseGit = await createGit(resolvedDir);
  const relPaths = (opts.paths ?? []).map((p) =>
    sanitizeRelPath(resolvedDir, p),
  );
  await baseGit.add(relPaths.length > 0 ? ['-A', '--', ...relPaths] : ['-A']);

  const identityConfig = await resolveCommitConfig(baseGit);
  const git =
    identityConfig.length > 0
      ? await createGit(resolvedDir, identityConfig)
      : baseGit;
  const trimmedMsg = opts.message?.trim() ?? '';

  if (opts.amend) {
    const head = await getHeadSha(git);
    if (!head) {
      throw new GitError('No commits yet to amend.', 400);
    }
    try {
      if (trimmedMsg) {
        await git.commit(trimmedMsg, { '--amend': null });
      } else {
        await git.raw(['commit', '--amend', '--no-edit']);
      }
    } catch (err) {
      throw wrapGitError(err, 400);
    }
  } else {
    if (!trimmedMsg) {
      throw new GitError('Commit message is required.', 400);
    }
    const stagedDiff = await git.diff(['--cached', '--name-only']);
    if (!stagedDiff.trim()) {
      throw new GitError('No changes to commit.', 400);
    }
    try {
      await git.commit(trimmedMsg);
    } catch (err) {
      throw wrapGitError(err, 400);
    }
  }

  const [status, log] = await Promise.all([
    getProjectGitStatus(resolvedDir),
    getProjectGitLog(resolvedDir, { limit: 5 }),
  ]);
  const headCommit = log.find((c) => c.isHead) ?? log[0];
  if (!headCommit) {
    throw new GitError('Commit succeeded but HEAD could not be read.', 500);
  }
  return { commit: headCommit, status };
}

/**
 * Checks out a commit SHA or branch (e.g. `"main"`) for the entire project.
 * Refuses with 409 if uncommitted changes exist unless `force: true`.
 */
export async function checkoutProjectRef(
  projectDir: string,
  opts: { ref: string; force?: boolean },
): Promise<ProjectGitStatus> {
  const resolvedDir = path.resolve(projectDir);
  if (!(await isGitRepo(resolvedDir))) {
    throw new GitError('Project is not initialized with Git yet.', 400);
  }

  const ref = validateRef(opts.ref);
  const status = await getProjectGitStatus(resolvedDir);
  if (status.hasChanges && !opts.force) {
    throw new GitError(
      'Project has uncommitted changes. Commit or discard changes before switching commits.',
      409,
    );
  }

  const git = await createGit(resolvedDir);
  try {
    if (opts.force) {
      await git.checkout(['--force', ref]);
      await git.clean('f', ['-d']);
    } else {
      await git.checkout(ref);
    }
  } catch (err) {
    const wrapped = wrapGitError(err, 500);
    const lower = wrapped.message.toLowerCase();
    if (
      lower.includes('did not match') ||
      lower.includes('invalid reference')
    ) {
      throw new GitError(wrapped.message, 404);
    }
    if (lower.includes('local changes') || lower.includes('overwritten')) {
      throw new GitError(wrapped.message, 409);
    }
    throw wrapped;
  }

  return getProjectGitStatus(resolvedDir);
}

/**
 * Restores specific project files from a commit (`ref`) into the working tree,
 * or discards uncommitted changes back to `HEAD` when `ref` is omitted.
 */
export async function restoreProjectFiles(
  projectDir: string,
  opts: { paths?: string[]; ref?: string },
): Promise<ProjectGitStatus> {
  const resolvedDir = path.resolve(projectDir);
  if (!(await isGitRepo(resolvedDir))) {
    throw new GitError('Project is not initialized with Git yet.', 400);
  }

  const git = await createGit(resolvedDir);
  const relPaths = (opts.paths ?? []).map((p) =>
    sanitizeRelPath(resolvedDir, p),
  );

  if (opts.ref) {
    const ref = validateRef(opts.ref);
    if (relPaths.length === 0) {
      throw new GitError(
        'Specify at least one path to restore from a commit.',
        400,
      );
    }
    let treeStdout = '';
    try {
      treeStdout = await git.raw([
        'ls-tree',
        '-r',
        '--name-only',
        ref,
        '--',
        ...relPaths,
      ]);
    } catch {
      throw new GitError(`Unknown Git ref: "${ref}"`, 404);
    }
    const existingInRef = treeStdout
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    if (existingInRef.length === 0) {
      throw new GitError(
        `None of the requested files exist in commit ${ref}.`,
        404,
      );
    }

    await git.raw([
      'restore',
      `--source=${ref}`,
      '--worktree',
      '--',
      ...existingInRef,
    ]);
    return getProjectGitStatus(resolvedDir);
  }

  // Discard uncommitted changes back to HEAD
  if (!(await getHeadSha(git))) {
    throw new GitError('No commits yet to restore from.', 400);
  }

  if (relPaths.length === 0) {
    await git.reset(['--hard', 'HEAD']);
    await git.clean('f', ['-d']);
    return getProjectGitStatus(resolvedDir);
  }

  const trackedStdout = await git.raw([
    'ls-tree',
    '-r',
    '--name-only',
    'HEAD',
    '--',
    ...relPaths,
  ]);
  const trackedSet = new Set(
    trackedStdout
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean),
  );
  const tracked = relPaths.filter((p) => trackedSet.has(p));
  const untracked = relPaths.filter((p) => !trackedSet.has(p));

  if (tracked.length > 0) {
    await git.raw(['restore', '--staged', '--worktree', '--', ...tracked]);
  }
  if (untracked.length > 0) {
    await git.reset(['HEAD', '--', ...untracked]).catch(() => {});
    for (const rel of untracked) {
      await fs.rm(path.resolve(resolvedDir, rel), { force: true });
    }
  }

  return getProjectGitStatus(resolvedDir);
}

/**
 * Returns a unified diff for working-tree changes against `HEAD`, or the patch
 * introduced by a specific commit when `ref` is provided.
 */
export async function getProjectDiff(
  projectDir: string,
  opts: { paths?: string[]; ref?: string } = {},
): Promise<string> {
  const resolvedDir = path.resolve(projectDir);
  if (!(await isGitRepo(resolvedDir))) {
    return '';
  }

  const git = await createGit(resolvedDir);
  const relPaths = (opts.paths ?? []).map((p) =>
    sanitizeRelPath(resolvedDir, p),
  );
  if (opts.ref) {
    const ref = validateRef(opts.ref);
    const args = ['--format=', '--patch', ref];
    if (relPaths.length > 0) args.push('--', ...relPaths);
    return git.show(args);
  }

  if (!(await getHeadSha(git))) {
    return '';
  }

  const args = ['HEAD'];
  if (relPaths.length > 0) args.push('--', ...relPaths);
  return git.diff(args);
}

/**
 * Reads a UTF-8 file's contents at a specific Git commit/ref (`git show <ref>:<path>`).
 */
export async function showFileAtRef(
  projectDir: string,
  ref: string,
  relPath: string,
): Promise<string> {
  const buf = await showFileBufferAtRef(projectDir, ref, relPath);
  return buf.toString('utf8');
}

/**
 * Reads raw file bytes at a specific Git commit/ref (`git show <ref>:<path>`).
 * Useful for previewing historical `.wav` samples directly from Git history.
 */
export async function showFileBufferAtRef(
  projectDir: string,
  ref: string,
  relPath: string,
): Promise<Buffer> {
  const resolvedDir = path.resolve(projectDir);
  if (!(await isGitRepo(resolvedDir))) {
    throw new GitError('Project is not initialized with Git yet.', 400);
  }
  const safeRef = validateRef(ref);
  const safePath = sanitizeRelPath(resolvedDir, relPath);
  const git = await createGit(resolvedDir);
  try {
    return await git.showBuffer([`${safeRef}:${safePath}`]);
  } catch (err) {
    throw wrapGitError(err, 404);
  }
}

export interface GitRoutesDeps {
  rootDir: string;
  getActiveProject: () => ActiveProject | null;
  isAllowedWorkspacePath: (target: string) => boolean;
  onWriteActiveFile: (file: string, code: string) => void;
  readActiveFileCode: () => Promise<string | null>;
  watchProjectGit: (projectDir: string) => void;
  notifyGitChanged: () => void;
}

/** Creates the `/git` Hono sub-app wired to the active studio project. */
export function createGitRoutes(deps: GitRoutesDeps): Hono {
  const gitApp = new Hono();

  gitApp.get('/status', async (c) => {
    const project = deps.getActiveProject();
    if (!project) {
      return c.json<ProjectGitStatusResponse>({
        ok: true,
        projectName: null,
        status: null,
      });
    }
    try {
      const status = await getProjectGitStatus(project.projectDir);
      c.header('Cache-Control', 'no-store');
      return c.json<ProjectGitStatusResponse>({
        ok: true,
        projectName: project.projectName,
        status,
      });
    } catch (err) {
      const statusCode = err instanceof GitError ? err.status : 500;
      return c.json<ErrorResponse>(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        statusCode,
      );
    }
  });

  gitApp.get('/history', async (c) => {
    const project = deps.getActiveProject();
    if (!project) {
      return c.json<ProjectGitHistoryResponse>({
        ok: true,
        projectName: null,
        status: null,
        commits: [],
      });
    }
    const paths = c.req
      .queries('path')
      ?.map((p) => p.trim())
      .filter(Boolean);
    const rawLimit = c.req.query('limit');
    const limit = rawLimit ? Number(rawLimit) : undefined;
    try {
      const [status, commits] = await Promise.all([
        getProjectGitStatus(project.projectDir),
        getProjectGitLog(project.projectDir, {
          ...(paths && paths.length > 0 ? { paths } : {}),
          ...(limit && Number.isFinite(limit) ? { limit } : {}),
        }),
      ]);
      c.header('Cache-Control', 'no-store');
      return c.json<ProjectGitHistoryResponse>({
        ok: true,
        projectName: project.projectName,
        status,
        commits,
      });
    } catch (err) {
      const statusCode = err instanceof GitError ? err.status : 500;
      return c.json<ErrorResponse>(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        statusCode,
      );
    }
  });

  gitApp.get('/diff', async (c) => {
    const project = deps.getActiveProject();
    if (!project) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'No active project' },
        400,
      );
    }
    const paths = c.req
      .queries('path')
      ?.map((p) => p.trim())
      .filter(Boolean);
    const ref = c.req.query('ref')?.trim() || undefined;
    try {
      const diff = await getProjectDiff(project.projectDir, {
        ...(paths && paths.length > 0 ? { paths } : {}),
        ...(ref ? { ref } : {}),
      });
      c.header('Cache-Control', 'no-store');
      return c.json<GitDiffResponse>({ ok: true, diff });
    } catch (err) {
      const statusCode = err instanceof GitError ? err.status : 500;
      return c.json<ErrorResponse>(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        statusCode,
      );
    }
  });

  gitApp.get('/file', async (c) => {
    const project = deps.getActiveProject();
    if (!project) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'No active project' },
        400,
      );
    }
    const ref = c.req.query('ref')?.trim();
    const relPath = c.req.query('path')?.trim();
    if (!ref || !relPath) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'Missing "ref" or "path" query parameter' },
        400,
      );
    }
    try {
      const content = await showFileAtRef(project.projectDir, ref, relPath);
      c.header('Cache-Control', 'no-store');
      return c.json<GitShowFileResponse>({
        ok: true,
        ref,
        path: relPath,
        content,
      });
    } catch (err) {
      const statusCode = err instanceof GitError ? err.status : 500;
      return c.json<ErrorResponse>(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        statusCode,
      );
    }
  });

  gitApp.get('/blob', async (c) => {
    const project = deps.getActiveProject();
    if (!project) {
      return c.text('No active project', 400);
    }
    const ref = c.req.query('ref')?.trim();
    const relPath = c.req.query('path')?.trim();
    if (!ref || !relPath) {
      return c.text('Missing "ref" or "path"', 400);
    }
    try {
      const bytes = await showFileBufferAtRef(project.projectDir, ref, relPath);
      return c.body(new Uint8Array(bytes), 200, {
        'Content-Type': getAudioMimeType(relPath),
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store',
      });
    } catch (err) {
      const statusCode = err instanceof GitError ? err.status : 404;
      return c.text(
        err instanceof Error ? err.message : 'Blob not found',
        statusCode,
      );
    }
  });

  gitApp.post('/commit', async (c) => {
    const project = deps.getActiveProject();
    if (!project) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'No active project' },
        400,
      );
    }
    const body = await c.req.json<GitCommitRequest>();
    try {
      if (body.saveFile?.file && typeof body.saveFile.code === 'string') {
        const saveTarget = path.resolve(deps.rootDir, body.saveFile.file);
        if (!deps.isAllowedWorkspacePath(saveTarget)) {
          return c.json<ErrorResponse>(
            {
              ok: false,
              error: 'Refusing to write outside the studio workspace',
            },
            403,
          );
        }
        deps.onWriteActiveFile(saveTarget, body.saveFile.code);
        await fs.writeFile(saveTarget, body.saveFile.code, 'utf8');
      }
      const res = await commitProjectChanges(project.projectDir, {
        ...(body.message !== undefined
          ? { message: String(body.message) }
          : {}),
        ...(Array.isArray(body.paths) ? { paths: body.paths } : {}),
        amend: Boolean(body.amend),
      });
      deps.watchProjectGit(project.projectDir);
      deps.notifyGitChanged();
      return c.json<GitCommitResponse>({
        ok: true,
        commit: res.commit,
        status: res.status,
      });
    } catch (err) {
      const statusCode = err instanceof GitError ? err.status : 500;
      return c.json<ErrorResponse>(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        statusCode,
      );
    }
  });

  gitApp.post('/checkout', async (c) => {
    const project = deps.getActiveProject();
    if (!project) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'No active project' },
        400,
      );
    }
    const body = await c.req.json<GitCheckoutRequest>();
    if (!body.ref) {
      return c.json<ErrorResponse>({ ok: false, error: 'Missing "ref"' }, 400);
    }
    try {
      const status = await checkoutProjectRef(project.projectDir, {
        ref: String(body.ref),
        force: Boolean(body.force),
      });
      const activeFileCode = await deps.readActiveFileCode();
      deps.notifyGitChanged();
      return c.json<GitCheckoutResponse>({
        ok: true,
        status,
        activeFileCode,
      });
    } catch (err) {
      const statusCode = err instanceof GitError ? err.status : 500;
      return c.json<ErrorResponse>(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        statusCode,
      );
    }
  });

  gitApp.post('/restore', async (c) => {
    const project = deps.getActiveProject();
    if (!project) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'No active project' },
        400,
      );
    }
    const body = await c.req.json<GitRestoreFilesRequest>();
    try {
      const status = await restoreProjectFiles(project.projectDir, {
        ...(Array.isArray(body.paths) ? { paths: body.paths } : {}),
        ...(body.ref ? { ref: String(body.ref) } : {}),
      });
      const activeFileCode = await deps.readActiveFileCode();
      deps.notifyGitChanged();
      return c.json<GitRestoreFilesResponse>({
        ok: true,
        status,
        activeFileCode,
      });
    } catch (err) {
      const statusCode = err instanceof GitError ? err.status : 500;
      return c.json<ErrorResponse>(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        statusCode,
      );
    }
  });

  gitApp.post('/notify', (c) => {
    deps.notifyGitChanged();
    return c.json({ ok: true });
  });

  return gitApp;
}
