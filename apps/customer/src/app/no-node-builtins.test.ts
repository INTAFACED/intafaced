// @vitest-environment node
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';

const CONFIG = fileURLToPath(new URL('../../vite.config.ts', import.meta.url));

// The app's own build config (vite.config.ts): a Node built-in in a package the app bundles fails it; Vite alone only warns, and the app fails at load.
const PAGE = '<!doctype html><html><head><title>T</title></head><body><script type="module" src="/main.js"></script></body></html>';

function fixture(files: Record<string, string>): string {
  files = { 'index.html': PAGE, ...files };
  const root = mkdtempSync(join(tmpdir(), 'no-node-builtins-'));
  for (const [name, source] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), { recursive: true });
    writeFileSync(join(root, name), source);
  }
  return root;
}

const buildOf = (root: string) =>
  build({
    configFile: CONFIG,
    mode: 'production',
    root,
    logLevel: 'silent',
    build: { write: false, outDir: join(root, 'dist'), rolldownOptions: { input: join(root, 'index.html') } },
  });

describe('no Node built-in in the customer bundle', () => {
  it('fails the build on a node:crypto import in a bundled package, naming the file that imported it', async () => {
    const root = fixture({
      'main.js': "import { digest } from './pkg/reads.js';\nconsole.log(digest('x'));\n",
      'pkg/reads.js':
        "import { createHash } from 'node:crypto';\nexport const digest = (s) => createHash('sha256').update(s).digest('hex');\n",
    });
    await expect(buildOf(root)).rejects.toThrow(/"node:crypto" is a Node built-in, imported by ".*pkg\/reads\.js"/);
  });

  it('fails on a bare built-in name too (fs)', async () => {
    const root = fixture({ 'main.js': "import { readFileSync } from 'fs';\nconsole.log(readFileSync);\n" });
    await expect(buildOf(root)).rejects.toThrow(/"fs" is a Node built-in/);
  });

  it('fails on one in a web worker the app starts', async () => {
    const root = fixture({
      'main.js': "new Worker(new URL('./work.js', import.meta.url), { type: 'module' });\n",
      'work.js': "import { randomBytes } from 'node:crypto';\npostMessage(randomBytes(4));\n",
    });
    await expect(buildOf(root)).rejects.toThrow(/"node:crypto" is a Node built-in, imported by ".*work\.js"/);
  });

  it('passes an npm package that shares a built-in name (buffer) and plain browser code', async () => {
    const root = fixture({
      'main.js': "import { Buffer } from 'buffer';\nimport { two } from './two.js';\nconsole.log(Buffer, two);\n",
      'two.js': 'export const two = 2;\n',
      'node_modules/buffer/package.json': JSON.stringify({ name: 'buffer', version: '6.0.3', main: 'index.js' }),
      'node_modules/buffer/index.js': 'export const Buffer = {};\n',
    });
    await expect(buildOf(root)).resolves.toBeDefined();
  });
});
