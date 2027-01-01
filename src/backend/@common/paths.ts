/**
 * Cross-platform studio data directory resolution and filesystem path guards.
 *
 * Projects are stored outside the repository so the studio works consistently
 * regardless of whether the repo is cloned or installed globally:
 * - Override: `AI_MUSIC_STUDIO_HOME` environment variable
 * - Windows:  `%APPDATA%\ai-music-studio`
 * - Linux:    `$XDG_DATA_HOME/ai-music-studio` (if set), otherwise `~/.ai-music-studio`
 * - macOS:    `~/.ai-music-studio`
 */
import os from 'node:os';
import path from 'node:path';

export interface PathEnv {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homedir?: string;
}

/** Returns the OS-appropriate base directory for AI Music Studio user data. */
export function getStudioHomeDir(options: PathEnv = {}): string {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const home = options.homedir ?? os.homedir();

  if (env.AI_MUSIC_STUDIO_HOME?.trim()) {
    return path.resolve(env.AI_MUSIC_STUDIO_HOME.trim());
  }

  if (platform === 'win32') {
    const appData =
      env.APPDATA?.trim() || path.join(home, 'AppData', 'Roaming');
    return path.join(appData, 'ai-music-studio');
  }

  if (platform === 'linux' && env.XDG_DATA_HOME?.trim()) {
    return path.join(env.XDG_DATA_HOME.trim(), 'ai-music-studio');
  }

  return path.join(home, '.ai-music-studio');
}

/** Returns the directory where all song projects are stored. */
export function getProjectsDir(options: PathEnv = {}): string {
  return path.join(getStudioHomeDir(options), 'projects');
}

/** Returns the directory where shared studio samples are stored. */
export function getSamplesDir(options: PathEnv = {}): string {
  return path.join(getStudioHomeDir(options), 'samples');
}

/** Returns `true` if `target` resolves strictly inside `dir` (or equal when `allowEqual` is set). */
export function isPathInsideDir(
  dir: string,
  target: string,
  options: { allowEqual?: boolean } = {},
): boolean {
  const resolvedDir = path.resolve(dir);
  const resolvedTarget = path.resolve(target);
  if (options.allowEqual && resolvedTarget === resolvedDir) {
    return true;
  }
  return resolvedTarget.startsWith(resolvedDir + path.sep);
}

/** Throws if `target` resolves outside `dir`. */
export function assertPathInsideDir(
  dir: string,
  target: string,
  label = 'directory',
): void {
  if (!isPathInsideDir(dir, target, { allowEqual: true })) {
    throw new Error(`Refusing to access path outside ${label}: ${target}`);
  }
}
