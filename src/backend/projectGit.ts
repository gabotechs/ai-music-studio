/**
 * Real Git integration for song projects (`~/.ai-music-studio/projects/<name>/`),
 * powered by `simple-git`.
 *
 * Each project directory is a standard Git repository tracking both `.strudel`
 * tracks and project-local `samples/`. Shared samples outside project folders
 * remain untracked.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { type FileStatusResult, type SimpleGit, simpleGit } from 'simple-git';
import type {
  GitCommitEntry,
  GitFileChange,
  GitFileChangeStatus,
  ProjectGitStatus,
} from '../shared/protocol.ts';

const execFileAsync = promisify(execFile);

const DEFAULT_GITIGNORE = '.DS_Store\nThumbs.db\nreference/\n';
const FALLBACK_AUTHOR_NAME = 'AI Music Studio';
const FALLBACK_AUTHOR_EMAIL = 'studio@local';

export class GitError extends Error {
  status: 400 | 404 | 409 | 500;

  constructor(message: string, status: 400 | 404 | 409 | 500 = 500) {
    super(message);
    this.name = 'GitError';
    this.status = status;
  }
}

let cachedGitBinPromise: Promise<string> | null = null;

async function probeGit(bin: string): Promise<boolean> {
  try {
    await execFileAsync(bin, ['--version'], {
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    return true;
  } catch {
    return false;
  }
}

/** Locates a working `git` binary, with macOS Command Line Tools fallback. */
export function resolveGitBin(): Promise<string> {
  if (!cachedGitBinPromise) {
    cachedGitBinPromise = (async () => {
      const candidates = [
        ...(process.env.AI_MUSIC_STUDIO_GIT
          ? [process.env.AI_MUSIC_STUDIO_GIT]
          : []),
        'git',
        ...(process.platform === 'darwin'
          ? [
              '/Library/Developer/CommandLineTools/usr/bin/git',
              '/opt/homebrew/bin/git',
              '/usr/local/bin/git',
            ]
          : []),
      ];
      for (const candidate of candidates) {
        if (await probeGit(candidate)) {
          return candidate;
        }
      }
      throw new GitError(
        'Git executable not found. Install git or set AI_MUSIC_STUDIO_GIT.',
        500,
      );
    })();
  }
  return cachedGitBinPromise;
}

async function createGit(
  projectDir: string,
  extraConfig: string[] = [],
): Promise<SimpleGit> {
  const binary = await resolveGitBin();
  return simpleGit({
    baseDir: path.resolve(projectDir),
    binary,
    config: extraConfig,
  });
}

function wrapGitError(
  err: unknown,
  fallbackStatus: 400 | 404 | 409 | 500 = 500,
): GitError {
  if (err instanceof GitError) return err;
  const raw = err instanceof Error ? err.message : String(err);
  const message = raw.trim().replace(/^fatal:\s*/i, '') || 'Git command failed';
  return new GitError(message, fallbackStatus);
}

async function isGitRepo(projectDir: string): Promise<boolean> {
  try {
    await fs.access(path.join(projectDir, '.git'));
    return true;
  } catch {
    return false;
  }
}

function validateRef(ref: string): string {
  const trimmed = ref.trim();
  if (!trimmed || trimmed.startsWith('-') || /\s/.test(trimmed)) {
    throw new GitError(`Invalid Git ref: "${ref}"`, 400);
  }
  return trimmed;
}

function sanitizeRelPath(projectDir: string, rawPath: string): string {
  const normalized = rawPath
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/+$/, '');
  if (!normalized || normalized.startsWith('/')) {
    throw new GitError(`Invalid project path: "${rawPath}"`, 400);
  }
  const segments = normalized.split('/');
  if (
    segments.some(
      (seg) => !seg || seg === '.' || seg === '..' || seg === '.git',
    )
  ) {
    throw new GitError(`Invalid project path: "${rawPath}"`, 400);
  }
  const resolvedRoot = path.resolve(projectDir);
  const resolvedTarget = path.resolve(resolvedRoot, normalized);
  if (!resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    throw new GitError(`Path escapes project directory: "${rawPath}"`, 400);
  }
  return normalized;
}

function classifyPath(relPath: string): GitFileChange['kind'] {
  if (relPath.toLowerCase().endsWith('.strudel')) return 'track';
  if (relPath.startsWith('samples/')) return 'sample';
  return 'other';
}

function mapFileStatus(file: FileStatusResult): GitFileChangeStatus {
  if (file.index === '?' && file.working_dir === '?') return 'untracked';
  if (file.index === 'R' || file.working_dir === 'R') return 'renamed';
  if (file.index === 'D' || file.working_dir === 'D') return 'deleted';
  if (file.index === 'A') return 'added';
  return 'modified';
}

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

async function resolveCommitConfig(git: SimpleGit): Promise<string[]> {
  const config: string[] = [];
  const [name, email] = await Promise.all([
    git.getConfig('user.name').catch(() => ({ value: null })),
    git.getConfig('user.email').catch(() => ({ value: null })),
  ]);
  if (!name.value?.trim()) {
    config.push(`user.name=${FALLBACK_AUTHOR_NAME}`);
  }
  if (!email.value?.trim()) {
    config.push(`user.email=${FALLBACK_AUTHOR_EMAIL}`);
  }
  return config;
}

async function getHeadSha(git: SimpleGit): Promise<string | null> {
  try {
    const sha = (await git.revparse(['--verify', 'HEAD'])).trim();
    return sha || null;
  } catch {
    return null;
  }
}

/**
 * Ensures `projectDir` is initialized as a Git repository with a `.gitignore`.
 */
export async function ensureProjectRepo(projectDir: string): Promise<void> {
  const resolvedDir = path.resolve(projectDir);
  if (!(await isGitRepo(resolvedDir))) {
    const git = await createGit(resolvedDir);
    await git.init(['-b', 'main']);
  }
  const gitignorePath = path.join(resolvedDir, '.gitignore');
  try {
    await fs.access(gitignorePath);
  } catch {
    await fs.writeFile(gitignorePath, DEFAULT_GITIGNORE, 'utf8');
  }
}

/**
 * Initializes a project folder as a Git repository and optionally creates an
 * initial commit of its scaffolded files.
 */
export async function initProjectRepo(
  projectDir: string,
  initialMessage?: string,
): Promise<void> {
  await ensureProjectRepo(projectDir);
  if (initialMessage) {
    const status = await getProjectGitStatus(projectDir);
    if (!status.head && status.hasChanges) {
      await commitProjectChanges(projectDir, { message: initialMessage });
    }
  }
}

/**
 * Returns the Git repository status (branch, HEAD, and uncommitted files) for
 * a project directory. Works gracefully even if `.git` hasn't been initialized yet.
 */
export async function getProjectGitStatus(
  projectDir: string,
): Promise<ProjectGitStatus> {
  const resolvedDir = path.resolve(projectDir);
  if (!(await isGitRepo(resolvedDir))) {
    return {
      initialized: false,
      branch: null,
      head: null,
      headShort: null,
      detached: false,
      changes: [],
      hasChanges: false,
    };
  }

  const git = await createGit(resolvedDir);
  const [status, head] = await Promise.all([
    git.status(['-uall']),
    getHeadSha(git),
  ]);

  const changes: GitFileChange[] = status.files
    .map((file) => ({
      path: file.path,
      status: mapFileStatus(file),
      kind: classifyPath(file.path),
    }))
    .sort((a, b) => a.path.localeCompare(b.path));

  const branch = status.detached ? null : status.current || null;
  return {
    initialized: true,
    branch,
    head,
    headShort: head ? head.slice(0, 7) : null,
    detached: status.detached && head !== null,
    changes,
    hasChanges: changes.length > 0,
  };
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
  const args = ['--all', `-n`, String(limit)];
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
