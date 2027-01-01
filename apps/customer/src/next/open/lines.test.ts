// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { PARTS } from './security-lines.ts';

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));

// Catches: a sentence about somebody's money or data that stays on the page after the test that held it was renamed, switched off or taken away.
it.each(PARTS.flatMap(({ lines }) => lines.map((one) => [one.says, one.holds] as const)))('%s', (_, [file, test]) => {
  expect(existsSync(ROOT + file), `${file} is gone`).toBe(true);
  const code = readFileSync(ROOT + file, 'utf8');
  const runs = [`'${test}'`, `"${test}"`, `\`${test}\``].some((name) =>
    [`it(${name},`, `it.each(WAYS)(${name},`].some((call) => code.includes(call)),
  );
  expect(runs, `${file} has no test "${test}" that runs`).toBe(true);
});
