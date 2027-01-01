import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { getProjectsDir, getStudioHomeDir } from './paths.ts';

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
