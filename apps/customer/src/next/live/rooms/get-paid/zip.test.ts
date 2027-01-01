import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { pluginFiles } from './plugin-files';
import { zip } from './zip';

// Catches: a zip that a shop can't open, or one without a file the plugin needs.
it('gives a shop the whole plugin, as it lies in the repository', async () => {
  const lies = readdirSync('../../services/svc-get-paid/woocommerce/intafaced-for-woocommerce', { recursive: true, withFileTypes: true });
  expect(pluginFiles).toHaveLength(lies.filter((one) => one.isFile()).length);
  expect(pluginFiles.map(([name]) => name)).toContain('intafaced-for-woocommerce/intafaced-for-woocommerce.php');
  const folder = mkdtempSync(join(tmpdir(), 'zip-'));
  try {
    writeFileSync(join(folder, 'a.zip'), new Uint8Array(await zip([...pluginFiles, ['Ä/ü.txt', 'café']]).arrayBuffer()));
    execFileSync('python3', ['-I', '-m', 'zipfile', '-t', 'a.zip'], { cwd: folder });
    execFileSync('python3', ['-I', '-m', 'zipfile', '-e', 'a.zip', 'out'], { cwd: folder });
    for (const [name, text] of pluginFiles) expect(readFileSync(join(folder, 'out', name), 'utf8')).toBe(text);
    expect(readFileSync(join(folder, 'out', 'Ä/ü.txt'), 'utf8')).toBe('café');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
