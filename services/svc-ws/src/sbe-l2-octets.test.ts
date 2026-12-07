import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('H3 L2 SBE octets — schema id, not utf8 stub', () => {
  it('linked Real Logic codec emits DepthLevel schemaId 101 / templateId 2 octets', async ({ skip }) => {
    const here = dirname(fileURLToPath(import.meta.url));
    const script = join(here, '../scripts/sbe-l2-linked-octets.ts');
    const tsx = [join(here, '../../../node_modules/tsx/dist/cli.mjs'), join(here, '../../node_modules/tsx/dist/cli.mjs')].find((p) =>
      existsSync(p),
    );
    expect(tsx).toBeDefined();
    const r = await new Promise<{ status: number | null; out: string }>((resolve) => {
      const child = spawn(process.execPath, [tsx!, script], { cwd: join(here, '..') });
      let out = '';
      child.stdout.on('data', (d: Buffer) => {
        out += d.toString();
      });
      child.stderr.on('data', (d: Buffer) => {
        out += d.toString();
      });
      const timer = setTimeout(() => child.kill('SIGKILL'), 180_000);
      child.on('close', (status) => {
        clearTimeout(timer);
        resolve({ status, out });
      });
    });
    if (r.out.includes('sbe_unavailable')) {
      skip('Java SBE not linked (INTAFACED_SBE_JAVA jar / toolchain missing). Honest skip — utf8 stub is not this test.');
      return;
    }
    expect(r.status, r.out).toBe(0);
    expect(r.out).toMatch(/schemaId=101/);
    expect(r.out).toMatch(/templateId=2/);
    expect(r.out).not.toMatch(/L3/i);
  }, 180_000);
});
