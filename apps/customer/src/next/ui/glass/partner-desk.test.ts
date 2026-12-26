import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../../../../../..');

/** It is put together from this app's own colours, panes, letters and coins, so a change here can leave the leaders of groups without a page. */
it("the partner desk's page can still be made from the look of this app", () => {
  const out = mkdtempSync(join(tmpdir(), 'partner-desk-page-'));
  try {
    const service = join(root, 'services/svc-partner-desk');
    const made = spawnSync(process.execPath, ['page/make.mjs', '../../apps/customer', '../../packages/ui', out], { cwd: service });
    expect(String(made.stderr)).toBe('');
    expect(readdirSync(out).sort()).toEqual(['glass.woff2', 'index.html', 'page.css', 'page.js']);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
