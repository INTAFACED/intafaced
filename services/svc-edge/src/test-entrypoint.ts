import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * The real entry point, `index.ts` and every file of this service it imports, as one file of plain JavaScript: a test that starts the
 * service as a process translates it once, not again at every start. The esbuild is the one `tsx` translates with. Packages stay outside
 * and load as they do in production, so the file stands where this service's `node_modules` are found.
 */
export async function bundleEntrypoint(): Promise<{ readonly file: string; remove(): void }> {
  const tsx = createRequire(import.meta.url).resolve('tsx/package.json');
  const esbuild: { build(options: Record<string, unknown>): Promise<unknown> } = createRequire(tsx)('esbuild');
  const dir = mkdtempSync(join(HERE, '..', 'node_modules', '.entrypoint-'));
  const file = join(dir, 'index.mjs');
  const remove = () => rmSync(dir, { recursive: true, force: true });
  try {
    await esbuild.build({
      entryPoints: [join(HERE, 'index.ts')],
      outfile: file,
      bundle: true,
      packages: 'external',
      platform: 'node',
      format: 'esm',
      target: `node${process.versions.node}`,
      logLevel: 'error',
    });
  } catch (error) {
    remove();
    throw error;
  }
  return { file, remove };
}
