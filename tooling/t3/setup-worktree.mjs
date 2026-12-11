import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const worktree = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dir = join(worktree, 'node_modules', '.t3-setup');
const running = join(dir, 'setup-running');
const done = join(dir, 'setup-done');
const failed = join(dir, 'setup-failed');
rmSync(done, { force: true });
rmSync(failed, { force: true });
mkdirSync(dir, { recursive: true });
writeFileSync(running, `${process.pid}\n`);

let detail = '';
process.on('uncaughtExceptionMonitor', (e) => {
  detail = e.stack ?? String(e);
});
process.on('exit', (code) => {
  if (code === 0) writeFileSync(done, '');
  else writeFileSync(failed, `Setup exited with code ${code}.\n${detail}\n`);
  rmSync(running, { force: true });
});
let child;
let cancelled;
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => {
    cancelled = sig;
    if (child) child.kill(sig);
    else process.exit(1);
  });
}

child = spawn('nice', ['-n', '10', 'pnpm', 'install', '--frozen-lockfile', '--prefer-offline'], {
  cwd: worktree,
  stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, CI: '1' },
});
let tail = '';
for (const [from, to] of [
  [child.stdout, process.stdout],
  [child.stderr, process.stderr],
]) {
  from.setEncoding('utf8');
  from.on('data', (s) => {
    to.write(s);
    tail = (tail + s).slice(-8000);
  });
}
const status = await new Promise((resolve) => {
  child.on('error', (e) => {
    tail += String(e);
    resolve(1);
  });
  child.on('close', resolve);
});
child = undefined;
if (status !== 0 || cancelled) {
  detail = cancelled ? `Cancelled by ${cancelled}.` : tail.trimEnd().split('\n').slice(-30).join('\n');
  process.exit(status || 1);
}

const rustup = spawnSync('rustup', ['toolchain', 'install'], { cwd: worktree, stdio: ['ignore', 'inherit', 'inherit'] });
if (rustup.error)
  console.warn(
    "rustup is missing, so the Rust toolchain is not installed. Run: curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain none && rustup toolchain install",
  );
else if (rustup.status !== 0) console.warn(`rustup toolchain install exited ${rustup.status}; pnpm rust:check installs it on first use.`);

const warm = spawn('nice', ['-n', '19', process.execPath, 'tooling/ci/dead-code.mjs', '--cache'], {
  cwd: worktree,
  stdio: 'ignore',
  detached: true,
});
warm.on('error', () => {});
warm.unref();
