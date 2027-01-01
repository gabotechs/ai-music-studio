/**
 * Standalone Hono sub-router for project-level Git endpoints (`/git/*`),
 * mounted onto the studio server via `app.route('/git', createGitRoutes(...))`.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { Hono } from 'hono';
import type {
  ErrorResponse,
  GitCheckoutRequest,
  GitCheckoutResponse,
  GitCommitRequest,
  GitCommitResponse,
  GitDiffResponse,
  GitRestoreFilesRequest,
  GitRestoreFilesResponse,
  GitShowFileResponse,
  ProjectGitHistoryResponse,
  ProjectGitStatusResponse,
} from '../shared/protocol.ts';
import {
  checkoutProjectRef,
  commitProjectChanges,
  GitError,
  getProjectDiff,
  getProjectGitLog,
  getProjectGitStatus,
  restoreProjectFiles,
  showFileAtRef,
  showFileBufferAtRef,
} from './projectGit.ts';

const AUDIO_MIME: Record<string, string> = {
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.webm': 'audio/webm',
};

export interface GitRoutesDeps {
  rootDir: string;
  getActiveProject: () => { projectName: string; projectDir: string } | null;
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
      const ext = path.extname(relPath).toLowerCase();
      return c.body(new Uint8Array(bytes), 200, {
        'Content-Type': AUDIO_MIME[ext] || 'application/octet-stream',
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
