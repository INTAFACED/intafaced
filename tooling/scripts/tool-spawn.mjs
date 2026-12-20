import { spawnSync } from 'node:child_process';

const SHIMMED = /(?:^|[\\/])node_modules[\\/]\.bin[\\/][^\\/.]+$|^(?:pnpm|npm|npx)$/u;
const PLAIN = /^[\w@%+=:,./\\-]+$/u;
const quoted = (s) => (PLAIN.test(s) ? s : `"${s.replaceAll('"', '""')}"`);

/**
 * How to spawn `bin` with `args`. On Windows a node_modules/.bin tool and pnpm, npm and npx are `.cmd` shims, which
 * spawn finds only by their full name and runs only through a shell (#16310); everywhere else, and for any other
 * program, the command is spawned as written.
 */
export function toolCommand(bin, args, platform = process.platform) {
  if (platform !== 'win32' || !SHIMMED.test(bin)) return { file: bin, args, shell: false, detached: platform !== 'win32' };
  return { file: quoted(`${bin.replaceAll('/', '\\')}.cmd`), args: args.map(quoted), shell: true, detached: false };
}

/** Stops `child` and everything it started: its process group, or on Windows its process tree. */
export function stopTree(child, platform = process.platform) {
  try {
    if (platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-child.pid, 'SIGTERM');
  } catch {}
}
