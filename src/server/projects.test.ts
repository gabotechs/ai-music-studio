import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { getProjectsDir, getStudioHomeDir } from './paths.ts';
import {
  createProject,
  deleteProject,
  listProjects,
  ProjectError,
  renameProject,
  slugifyProjectName,
} from './projects.ts';

describe('paths', () => {
  it('resolves OS-appropriate studio home and projects directories', () => {
    assert.equal(
      getStudioHomeDir({
        platform: 'darwin',
        env: {},
        homedir: '/Users/alice',
      }),
      path.join('/Users/alice', '.ai-music-studio'),
    );
    assert.equal(
      getProjectsDir({ platform: 'darwin', env: {}, homedir: '/Users/alice' }),
      path.join('/Users/alice', '.ai-music-studio', 'projects'),
    );
    assert.equal(
      getStudioHomeDir({ platform: 'linux', env: {}, homedir: '/home/alice' }),
      path.join('/home/alice', '.ai-music-studio'),
    );
    assert.equal(
      getStudioHomeDir({
        platform: 'linux',
        env: { XDG_DATA_HOME: '/home/alice/.local/share' },
        homedir: '/home/alice',
      }),
      path.join('/home/alice/.local/share', 'ai-music-studio'),
    );
    assert.equal(
      getStudioHomeDir({
        platform: 'win32',
        env: { APPDATA: 'C:\\Users\\alice\\AppData\\Roaming' },
        homedir: 'C:\\Users\\alice',
      }),
      path.join('C:\\Users\\alice\\AppData\\Roaming', 'ai-music-studio'),
    );
    assert.equal(
      getStudioHomeDir({
        platform: 'darwin',
        env: { AI_MUSIC_STUDIO_HOME: '/custom/studio' },
        homedir: '/Users/alice',
      }),
      path.resolve('/custom/studio'),
    );
  });
});

describe('projects', () => {
  it('slugifies project names into safe folder names', () => {
    assert.equal(slugifyProjectName('My Cool Song!'), 'my-cool-song');
    assert.equal(slugifyProjectName('  LoFi_Chill 2026  '), 'lofi_chill-2026');
    assert.equal(slugifyProjectName('---'), '');
  });

  it('creates a new project and lists it with its entry file', async () => {
    const tmpDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'ai-music-studio-projects-'),
    );
    try {
      const created = await createProject(tmpDir, 'Midnight Synth');
      assert.equal(created.name, 'midnight-synth');
      assert.equal(created.trackCount, 1);
      assert.equal(
        created.entryFile,
        path.join(tmpDir, 'midnight-synth', 'track.strudel'),
      );

      // Verify scaffolded files exist
      const trackContent = await fs.readFile(created.entryFile, 'utf8');
      assert.match(trackContent, /midnight-synth/);
      await fs.access(path.join(tmpDir, 'midnight-synth', 'notes.md'));
      await fs.access(
        path.join(tmpDir, 'midnight-synth', 'samples', '.gitkeep'),
      );

      const listed = await listProjects(tmpDir);
      assert.equal(listed.length, 1);
      assert.equal(listed[0].name, 'midnight-synth');
      assert.equal(listed[0].entryFile, created.entryFile);

      // Duplicate project throws 409 ProjectError
      await assert.rejects(
        () => createProject(tmpDir, 'Midnight Synth'),
        (err: unknown) => err instanceof ProjectError && err.status === 409,
      );

      // Invalid name throws 400 ProjectError
      await assert.rejects(
        () => createProject(tmpDir, '   '),
        (err: unknown) => err instanceof ProjectError && err.status === 400,
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('renames a project on disk and rejects conflicts, missing projects, and invalid names', async () => {
    const tmpDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'ai-music-studio-projects-'),
    );
    try {
      await createProject(tmpDir, 'alpha-beat');
      await createProject(tmpDir, 'beta-wave');

      const renamed = await renameProject(tmpDir, 'alpha-beat', 'Gamma Groove');
      assert.equal(renamed.name, 'gamma-groove');
      assert.equal(
        renamed.entryFile,
        path.join(tmpDir, 'gamma-groove', 'track.strudel'),
      );
      await fs.access(path.join(tmpDir, 'gamma-groove', 'track.strudel'));
      await assert.rejects(() => fs.access(path.join(tmpDir, 'alpha-beat')));

      // Renaming onto an existing project fails with 409
      await assert.rejects(
        () => renameProject(tmpDir, 'gamma-groove', 'beta-wave'),
        (err: unknown) => err instanceof ProjectError && err.status === 409,
      );

      // Missing source project fails with 404
      await assert.rejects(
        () => renameProject(tmpDir, 'does-not-exist', 'other'),
        (err: unknown) => err instanceof ProjectError && err.status === 404,
      );

      // Invalid target name and path traversal fail with 400
      await assert.rejects(
        () => renameProject(tmpDir, 'gamma-groove', '   '),
        (err: unknown) => err instanceof ProjectError && err.status === 400,
      );
      await assert.rejects(
        () => renameProject(tmpDir, '../escape', 'valid'),
        (err: unknown) => err instanceof ProjectError && err.status === 400,
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('deletes a project directory and rejects missing or unsafe names', async () => {
    const tmpDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'ai-music-studio-projects-'),
    );
    try {
      await createProject(tmpDir, 'temp-sketch');
      await deleteProject(tmpDir, 'temp-sketch');

      await assert.rejects(() => fs.access(path.join(tmpDir, 'temp-sketch')));
      assert.deepEqual(await listProjects(tmpDir), []);

      await assert.rejects(
        () => deleteProject(tmpDir, 'temp-sketch'),
        (err: unknown) => err instanceof ProjectError && err.status === 404,
      );
      await assert.rejects(
        () => deleteProject(tmpDir, '../outside'),
        (err: unknown) => err instanceof ProjectError && err.status === 400,
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
