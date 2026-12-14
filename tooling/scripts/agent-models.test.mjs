import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIR = join(ROOT, '.claude/agents');

export function frontMatterModel(text) {
  const m = /^---\n([\s\S]*?)\n---/.exec(text);
  if (!m) return null;
  const line = m[1].split('\n').find((l) => l.startsWith('model:'));
  return line ? line.slice('model:'.length).trim() : null;
}

export const isOpus = (model) => model === null || model === 'inherit' || /(^|-)opus(-|$)/.test(model);

test('every subagent definition runs Opus or inherits', () => {
  const files = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.endsWith('.md')) : [];
  for (const f of files) {
    const model = frontMatterModel(readFileSync(join(DIR, f), 'utf8'));
    assert.ok(isOpus(model), `.claude/agents/${f} names model "${model}"; INTAFACED threads run Opus (owner decision 56)`);
  }
});
