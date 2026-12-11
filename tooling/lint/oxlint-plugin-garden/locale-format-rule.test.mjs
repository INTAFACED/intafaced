// garden/no-bare-locale-format (#9327): a bare toLocaleString(), toLocaleDateString(), toLocaleTimeString() or a hand-made
// Intl.NumberFormat / DateTimeFormat / RelativeTimeFormat in the customer app or the UI kit fires and names the fix in
// packages/i18n; packages/i18n itself, services, tests and the kit's gallery stay quiet. On this checkout none is left.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countPlanted, countRule } from '../count-rule.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const skip = !existsSync(join(ROOT, 'node_modules', '.bin', 'oxlint')) && 'no node_modules';
const RULE = 'garden/no-bare-locale-format';
const BARE = [
  'export const a = (n: number) => n.toLocaleString();',
  "export const b = (d: Date) => d.toLocaleDateString(undefined, { month: 'short' });",
  'export const c = (d: Date) => d.toLocaleTimeString();',
  "export const d = new Intl.NumberFormat('en', { style: 'percent' });",
  'export const e = Intl.DateTimeFormat(undefined, {});',
  "export const f = new Intl.RelativeTimeFormat('en');",
].join('\n');

test('a bare locale format in a room or the kit fires, each form once', skip, () => {
  const { files } = countPlanted(RULE, {
    'apps/customer/src/features/pay/Room.tsx': BARE,
    'packages/ui/src/lit/templates/money.ts': BARE,
  });
  assert.equal(files['apps/customer/src/features/pay/Room.tsx'], 6, JSON.stringify(files));
  assert.equal(files['packages/ui/src/lit/templates/money.ts'], 6, JSON.stringify(files));
});

test('the customer app and the UI kit hold no bare locale format', skip, () => {
  const { total, files } = countRule(RULE, ['apps/customer/src', 'packages/ui/src']);
  assert.equal(total, 0, JSON.stringify(files, null, 1));
});
