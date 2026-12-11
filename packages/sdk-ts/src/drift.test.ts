import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'vitest';


const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));

describe('SDK spec drift', () => {
  it('matches the live Payments OpenAPI mount', () => {
    execFileSync('pnpm', ['exec', 'tsx', 'tooling/scripts/sdk-from-openapi.ts', '--check'], {
      cwd: repoRoot,
      stdio: 'pipe',
    });
  }, 60_000);



});
