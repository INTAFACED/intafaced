import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * What a test run has started, written down so that the next run can clear it away if this one is ended from outside. A run that ends by
 * itself, with a failure too, stops everything on its own.
 */
interface Started {
  /** Text that only this process has in its command line: its own port or folder. */
  readonly mark: string;
  readonly pid?: number;
  readonly folder?: string;
}
const DIR = join(tmpdir(), 'onchain-desk-runs');
const mine = join(DIR, `${process.pid}.json`);
const started: Started[] = [];

export function note(what: Started): void {
  started.push(what);
  mkdirSync(DIR, { recursive: true });
  writeFileSync(mine, JSON.stringify(started));
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/** Numbers of processes are used again, so one is ended only if its command line still shows that it is ours. */
function isOurs(pid: number, mark: string): boolean {
  const [command, args] =
    process.platform === 'win32'
      ? ['powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`]]
      : ['ps', ['-o', 'args=', '-p', String(pid)]];
  return spawnSync(command as string, args as string[], { encoding: 'utf8' })
    .stdout.replaceAll('\\', '/')
    .includes(mark.replaceAll('\\', '/'));
}

/** Ends and deletes what earlier runs left behind. */
export function clearLeftovers(): void {
  let files: string[] = [];
  try {
    files = readdirSync(DIR);
  } catch {
    return;
  }
  for (const file of files) {
    if (alive(Number.parseInt(file, 10))) continue;
    try {
      for (const { mark, pid, folder } of JSON.parse(readFileSync(join(DIR, file), 'utf8')) as Started[]) {
        if (pid !== undefined && alive(pid) && isOurs(pid, mark)) {
          if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F']);
          else process.kill(pid, 'SIGKILL');
        }
        if (folder !== undefined) rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      }
      rmSync(join(DIR, file));
    } catch {
      // In use, or half written. The next run tries again.
    }
  }
}

/** Nothing is left to clear when this run stops by itself. */
export const allStopped = (): void => rmSync(mine, { force: true });
