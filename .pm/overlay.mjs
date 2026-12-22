// Temporary: turns the old tests into the kept ones, on the same product code.
import { readFileSync, rmSync, cpSync, existsSync } from 'node:fs';
import { join } from 'node:path';
export function overlay(PM, ROOT) {
  for (const f of readFileSync(join(PM, 'kept-delete.txt'), 'utf8').split('\n').filter(Boolean)) rmSync(join(ROOT, f), { force: true });
  if (existsSync(join(PM, 'kept'))) cpSync(join(PM, 'kept'), ROOT, { recursive: true, force: true });
}
