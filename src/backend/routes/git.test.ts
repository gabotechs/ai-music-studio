import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  GitError,
  getProjectGitStatus,
  initProjectRepo,
} from '../@common/git.ts';
import {
  checkoutProjectRef,
  commitProjectChanges,
  getProjectDiff,
  getProjectGitLog,
  restoreProjectFiles,
  showFileAtRef,
  showFileBufferAtRef,
} from './git.ts';

async function withTempProjectRepo(fn: (projectDir: string) => Promise<void>) {
  const projectDir = await fs.mkdtemp(
    path.join(os.tmpdir(), 'ai-music-studio-git-'),
  );
  await fs.mkdir(path.join(projectDir, 'samples'), { recursive: true });
  await fs.writeFile(
    path.join(projectDir, 'track.strudel'),
    's("bd*4")\n',
    'utf8',
  );
  await fs.writeFile(
    path.join(projectDir, 'samples', 'kick.wav'),
    Buffer.from('WAV-KICK-1'),
  );
  await initProjectRepo(projectDir, 'Initial project');
  try {
    await fn(projectDir);
  } finally {
    await fs.rm(projectDir, { recursive: true, force: true });
  }
}

describe('projectGit', () => {
  it('tracks both .strudel tracks and project samples with separate save vs commit', async () => {
    await withTempProjectRepo(async (projectDir) => {
      const initial = await getProjectGitStatus(projectDir);
      assert.equal(initial.initialized, true);
      assert.equal(initial.branch, 'main');
      assert.equal(initial.hasChanges, false);

      // Saving track and sample edits marks them modified without creating commits
      await fs.writeFile(
        path.join(projectDir, 'track.strudel'),
        's("bd*4, hh*8")\n',
        'utf8',
      );
      await fs.writeFile(
        path.join(projectDir, 'samples', 'snare.wav'),
        Buffer.from('WAV-SNARE-1'),
      );

      const dirty = await getProjectGitStatus(projectDir);
      assert.equal(dirty.hasChanges, true);
      assert.deepEqual(
        dirty.changes.map((c) => ({
          path: c.path,
          status: c.status,
          kind: c.kind,
        })),
        [
          { path: 'samples/snare.wav', status: 'untracked', kind: 'sample' },
          { path: 'track.strudel', status: 'modified', kind: 'track' },
        ],
      );

      // Unified diff reflects track changes
      const diff = await getProjectDiff(projectDir, {
        paths: ['track.strudel'],
      });
      assert.match(diff, /-s\("bd\*4"\)/);
      assert.match(diff, /\+s\("bd\*4, hh\*8"\)/);

      // Commit everything atomically
      const committed = await commitProjectChanges(projectDir, {
        message: 'Add hats and snare sample',
      });
      assert.equal(committed.commit.message, 'Add hats and snare sample');
      assert.equal(committed.status.hasChanges, false);

      // Reject empty commit when clean
      await assert.rejects(
        () => commitProjectChanges(projectDir, { message: 'Empty' }),
        (err: unknown) => err instanceof GitError && err.status === 400,
      );

      // Per-file log filters to commits touching that specific file
      const sampleLog = await getProjectGitLog(projectDir, {
        paths: ['samples/snare.wav'],
      });
      assert.equal(sampleLog.length, 1);
      assert.equal(sampleLog[0].message, 'Add hats and snare sample');
    });
  });

  it('guards whole-project checkout against uncommitted changes and allows returning to main', async () => {
    await withTempProjectRepo(async (projectDir) => {
      const [initialCommit] = await getProjectGitLog(projectDir);

      await fs.writeFile(
        path.join(projectDir, 'track.strudel'),
        's("bd*4, cp*2")\n',
        'utf8',
      );
      await fs.writeFile(
        path.join(projectDir, 'samples', 'kick.wav'),
        Buffer.from('WAV-KICK-2'),
      );
      await commitProjectChanges(projectDir, { message: 'Update kick + clap' });

      // Uncommitted edit blocks checkout without force
      await fs.writeFile(
        path.join(projectDir, 'track.strudel'),
        's("oh*8")\n',
        'utf8',
      );
      await assert.rejects(
        () => checkoutProjectRef(projectDir, { ref: initialCommit.hash }),
        (err: unknown) => err instanceof GitError && err.status === 409,
      );

      // Force checkout jumps entire project (track + sample) back to initial commit
      const detached = await checkoutProjectRef(projectDir, {
        ref: initialCommit.hash,
        force: true,
      });
      assert.equal(detached.detached, true);
      assert.equal(detached.head, initialCommit.hash);
      assert.equal(
        await fs.readFile(path.join(projectDir, 'track.strudel'), 'utf8'),
        's("bd*4")\n',
      );
      assert.equal(
        await fs.readFile(path.join(projectDir, 'samples', 'kick.wav'), 'utf8'),
        'WAV-KICK-1',
      );

      // Log still includes main while detached, and checking out main re-attaches HEAD
      const allCommits = await getProjectGitLog(projectDir);
      assert.equal(allCommits.length, 2);
      assert.ok(allCommits[0].refs.includes('main'));

      const reattached = await checkoutProjectRef(projectDir, { ref: 'main' });
      assert.equal(reattached.branch, 'main');
      assert.equal(reattached.detached, false);
      assert.equal(
        await fs.readFile(path.join(projectDir, 'samples', 'kick.wav'), 'utf8'),
        'WAV-KICK-2',
      );
    });
  });

  it('restores individual files from past commits, supports preview/blob reads, amend, and discard', async () => {
    await withTempProjectRepo(async (projectDir) => {
      const [first] = await getProjectGitLog(projectDir);

      await fs.writeFile(
        path.join(projectDir, 'track.strudel'),
        's("bd*4, sd*2")\n',
        'utf8',
      );
      await fs.writeFile(
        path.join(projectDir, 'samples', 'kick.wav'),
        Buffer.from('WAV-KICK-2'),
      );
      await commitProjectChanges(projectDir, { message: 'Second pass' });

      // Read text and binary blobs at first commit without altering working tree
      assert.equal(
        await showFileAtRef(projectDir, first.hash, 'track.strudel'),
        's("bd*4")\n',
      );
      assert.equal(
        (
          await showFileBufferAtRef(projectDir, first.hash, 'samples/kick.wav')
        ).toString('utf8'),
        'WAV-KICK-1',
      );

      // Restore only samples/kick.wav from first commit — track stays on main's version
      const afterRestore = await restoreProjectFiles(projectDir, {
        paths: ['samples/kick.wav'],
        ref: first.hash,
      });
      assert.equal(afterRestore.branch, 'main');
      assert.equal(afterRestore.hasChanges, true);
      assert.equal(
        await fs.readFile(path.join(projectDir, 'samples', 'kick.wav'), 'utf8'),
        'WAV-KICK-1',
      );
      assert.equal(
        await fs.readFile(path.join(projectDir, 'track.strudel'), 'utf8'),
        's("bd*4, sd*2")\n',
      );

      // Discard reverts samples/kick.wav back to HEAD
      const afterDiscard = await restoreProjectFiles(projectDir, {
        paths: ['samples/kick.wav'],
      });
      assert.equal(afterDiscard.hasChanges, false);
      assert.equal(
        await fs.readFile(path.join(projectDir, 'samples', 'kick.wav'), 'utf8'),
        'WAV-KICK-2',
      );

      // Amend updates HEAD message in place
      const amended = await commitProjectChanges(projectDir, {
        amend: true,
        message: 'Second pass (amended)',
      });
      assert.equal(amended.commit.message, 'Second pass (amended)');
      const log = await getProjectGitLog(projectDir);
      assert.equal(log.length, 2);
    });
  });

  it('does not rewrite .git/index during read-only status checks', async () => {
    await withTempProjectRepo(async (projectDir) => {
      const indexPath = path.join(projectDir, '.git', 'index');
      const trackPath = path.join(projectDir, 'track.strudel');

      // Advance tracked file mtime without changing content (stat-dirty)
      const future = new Date(Date.now() + 5000);
      await fs.utimes(trackPath, future, future);

      const beforeStat = await fs.stat(indexPath);
      const status = await getProjectGitStatus(projectDir);
      const afterStat = await fs.stat(indexPath);

      assert.equal(status.hasChanges, false);
      assert.equal(afterStat.ino, beforeStat.ino);
      assert.equal(afterStat.mtimeMs, beforeStat.mtimeMs);
    });
  });
});
