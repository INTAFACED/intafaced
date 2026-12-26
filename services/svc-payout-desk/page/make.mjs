/** Builds the wallet for practice into `dist/page`: one file, with the signing that viem itself does. `pnpm build` runs it after the service. */
import { join } from 'node:path';
import { build } from 'esbuild';

const here = import.meta.dirname;
await build({
  entryPoints: [join(here, 'practice-wallet.js')],
  outfile: join(here, '../dist/page/practice-wallet.js'),
  bundle: true,
  minify: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  logLevel: 'warning',
});
