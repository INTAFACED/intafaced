import { spawnSync } from 'node:child_process';
import { it } from 'vitest';

// Measure only, never to be merged: the old and the new screen test in turn on one machine.
it('compares', { timeout: 1_000_000 }, () => {
  const rows: string[] = [];
  for (let i = 0; i < 4; i += 1)
    for (const one of ['old', 'new']) {
      const env = { ...process.env, MEASURE: '1' };
      const start = process.hrtime.bigint();
      const out = spawnSync('node_modules/.bin/vitest', ['run', '--reporter=default', `src/next/zz-${one}.test.tsx`], {
        env,
        encoding: 'utf8',
      });
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      const said = `${out.stdout}${out.stderr}`.split('\n').filter((line) => /Tests |Duration|timed out/.test(line));
      rows.push(`AB ${one} ${ms.toFixed(0)} ms in all | exit ${out.status} | ${said.join(' | ')}`);
    }
  throw new Error(`\n${rows.join('\n')}`);
});
