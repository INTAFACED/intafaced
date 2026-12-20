import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { join } from 'node:path';

export function executableInGit(root, path) {
  let line = '';
  try {
    line = execFileSync('git', ['ls-files', '-s', '-z', '--', path], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {}
  const mode = line.split('\0').find(Boolean)?.split(' ')[0];
  if (mode) return mode === '100755';
  try {
    return (statSync(join(root, path)).mode & 0o111) !== 0;
  } catch {
    return false;
  }
}
