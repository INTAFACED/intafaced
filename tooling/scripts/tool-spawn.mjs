import { spawnSync } from 'node:child_process';

const SHIMMED = /(?:^|[\\/])node_modules[\\/]\.bin[\\/][^\\/.]+$|^(?:pnpm|npm|npx)$/u;
const PLAIN = /^[\w@%+=:,./\\-]+$/u;
const quoted = (s) => (PLAIN.test(s) ? s : `"${s.replaceAll('"', '""')}"`);

export function toolCommand(bin, args, platform = process.platform) {
  if (platform !== 'win32' || !SHIMMED.test(bin)) return { file: bin, args, shell: false, detached: platform !== 'win32' };
  return { file: quoted(`${bin.replaceAll('/', '\\')}.cmd`), args: args.map(quoted), shell: true, detached: false };
}

export function spawnToolSync(bin, args, options) {
  const c = toolCommand(bin, args);
  return spawnSync(c.file, c.args, { ...options, shell: c.shell });
}

export function stopTree(child, platform = process.platform) {
  try {
    if (platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-child.pid, 'SIGTERM');
  } catch {}
}
