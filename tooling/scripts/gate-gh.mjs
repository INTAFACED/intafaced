import { spawnSync } from 'node:child_process';
import { isGitHubRefusal } from './github-refusal.mjs';

export class GitHubRefusalError extends Error {
  constructor(message) {
    super(message);
    this.name = 'GitHubRefusalError';
  }
}

export function makeGh({ cwd, spawn = spawnSync, bin = 'gh', timeoutMs = 120_000 } = {}) {
  return function gh(args, { input, allowFail = false } = {}) {
    const r = spawn(bin, args, { cwd, input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs, killSignal: 'SIGKILL' });
    if (r.error)
      throw new Error(
        `\`${bin} ${args.slice(0, 3).join(' ')}\` did not complete (${r.error.code ?? r.error.message}) within ${timeoutMs / 1000}s`,
      );
    const out = { status: r.status ?? 1, stdout: String(r.stdout ?? ''), stderr: String(r.stderr ?? '') };
    if (out.status === 0) return out;
    if (isGitHubRefusal({ stderr: out.stderr || undefined, stdout: out.stdout || undefined })) {
      throw new GitHubRefusalError(
        `GitHub refused \`${bin} ${args.slice(0, 3).join(' ')}\`: ${(out.stderr || out.stdout).trim().slice(0, 300)}`,
      );
    }
    if (allowFail) return out;
    throw new Error(`\`${bin} ${args.slice(0, 4).join(' ')}\` failed (${out.status}): ${(out.stderr || out.stdout).trim().slice(0, 500)}`);
  };
}

export function ghJson(gh, args, opts) {
  const { stdout } = gh(args, opts);
  try {
    return JSON.parse(stdout);
  } catch {
    throw new Error(`gh ${args.slice(0, 3).join(' ')} did not return JSON: ${stdout.slice(0, 200)}`);
  }
}
