import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Whether git records `path` (relative to `root`) as executable (mode 100755). NTFS has no exec bit, so on Windows the
 * file system's mode says nothing; what git records is what CI checks out (#16310). A file git doesn't track is judged by
 * the file system.
 */
export function executableInGit(root, path) {
  let line = '';
  try {
    line = execFileSync('git', ['ls-files', '-s', '-z', '--', path], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {}
  const mode = line.split('\0').find(Boolean)?.split(' ')[0];
  if (mode) return mode === '100755';
  try {
    return (statSync(join(root, path)).mode & 0o111) !== 0;
  } catch {
    return false;
  }
}
