/**
 * Shared low-level Git helpers for song projects (`simple-git` client factory,
 * repo initialization, status inspection, ref/path validation, and error wrapping).
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { type FileStatusResult, type SimpleGit, simpleGit } from 'simple-git';
import type {
  GitFileChange,
  GitFileChangeStatus,
  ProjectGitStatus,
} from '../../@common/protocol.ts';
import { isPathInsideDir } from './paths.ts';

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

/** Creates a `simple-git` instance rooted at `projectDir`. */
export async function createGit(
  projectDir: string,
  extraConfig: string[] = [],
): Promise<SimpleGit> {
  const binary = await resolveGitBin();
  return simpleGit({
    baseDir: path.resolve(projectDir),
    binary,
    config: extraConfig,
    allowEnvironment: ['GIT_OPTIONAL_LOCKS', 'GIT_TERMINAL_PROMPT'],
  })
    .env('GIT_OPTIONAL_LOCKS', '0')
    .env('GIT_TERMINAL_PROMPT', '0');
}

/** Normalizes a `simple-git` error into a `GitError` with an HTTP status. */
export function wrapGitError(
  err: unknown,
  fallbackStatus: 400 | 404 | 409 | 500 = 500,
): GitError {
  if (err instanceof GitError) return err;
  const raw = err instanceof Error ? err.message : String(err);
  const message = raw.trim().replace(/^fatal:\s*/i, '') || 'Git command failed';
  return new GitError(message, fallbackStatus);
}

/** Returns `true` if `projectDir` contains a `.git` directory. */
export async function isGitRepo(projectDir: string): Promise<boolean> {
  try {
    await fs.access(path.join(projectDir, '.git'));
    return true;
  } catch {
    return false;
  }
}

/** Validates a Git ref/branch/SHA argument to prevent option injection. */
export function validateRef(ref: string): string {
  const trimmed = ref.trim();
  if (!trimmed || trimmed.startsWith('-') || /\s/.test(trimmed)) {
    throw new GitError(`Invalid Git ref: "${ref}"`, 400);
  }
  return trimmed;
}

/** Normalizes and validates a relative path strictly inside `projectDir`. */
export function sanitizeRelPath(projectDir: string, rawPath: string): string {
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
  if (!isPathInsideDir(resolvedRoot, resolvedTarget)) {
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

/** Returns fallback `user.name`/`user.email` config flags when Git identity is unset. */
export async function resolveCommitConfig(git: SimpleGit): Promise<string[]> {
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

/** Returns the current `HEAD` commit SHA, or `null` if the repo has no commits yet. */
export async function getHeadSha(git: SimpleGit): Promise<string | null> {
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
  const resolvedDir = path.resolve(projectDir);
  await ensureProjectRepo(resolvedDir);
  const trimmedMsg = initialMessage?.trim();
  if (!trimmedMsg) return;

  const status = await getProjectGitStatus(resolvedDir);
  if (status.head || !status.hasChanges) return;

  const baseGit = await createGit(resolvedDir);
  await baseGit.add(['-A']);
  const identityConfig = await resolveCommitConfig(baseGit);
  const git =
    identityConfig.length > 0
      ? await createGit(resolvedDir, identityConfig)
      : baseGit;
  try {
    await git.commit(trimmedMsg);
  } catch (err) {
    throw wrapGitError(err, 400);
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
