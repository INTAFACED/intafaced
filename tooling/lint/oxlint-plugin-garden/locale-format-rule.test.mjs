import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countPlanted, countRule, slimRuleConfig } from '../count-rule.mjs';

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

const DATE_RULE = 'garden/no-own-date-form';
const OWN_DATES = [
  "import { dateTimeFormatter, localeDate, localeDateTime, localeTime } from '@intafaced/i18n/display';",
  'export const a = (iso: string) => localeDateTime(new Date(iso));',
  "export const b = (d: Date) => localeDate(d, { day: 'numeric' });",
  'export const c = (d: Date) => localeTime(d);',
  "export const d = (d: Date) => dateTimeFormatter({ dateStyle: 'medium' }).format(d);",
  "export const e = (iso: string) => `${new Date(iso).toISOString().slice(0, 16).replace('T', ' ')} UTC`;",
].join('\n');

// Catches: the date ban missing a form (localeDateTime, dateTimeFormatter, a toISOString cut) or firing in shared/time.ts or a test; nothing else runs the rule on a planted file.
test('a customer screen writing a date its own way fires, each form once (#15595)', skip, () => {
  const { files } = countPlanted(DATE_RULE, {
    'apps/customer/src/features/more/SupportRequest.tsx': OWN_DATES,
    'apps/customer/src/shared/time.ts': OWN_DATES,
    'apps/customer/src/features/more/support.test.tsx': OWN_DATES,
  });
  assert.equal(files['apps/customer/src/features/more/SupportRequest.tsx'], 5, JSON.stringify(files));
  assert.equal(files['apps/customer/src/shared/time.ts'] ?? 0, 0, JSON.stringify(files));
  assert.equal(files['apps/customer/src/features/more/support.test.tsx'] ?? 0, 0, JSON.stringify(files));
});

// Catches: a screen writing a date its own way again in one of seven styles; the ratchet counts only changed files.
test('the customer app writes every date through shared/time.ts', skip, () => {
  const { total, files } = countRule(DATE_RULE, ['apps/customer/src']);
  assert.equal(total, 0, JSON.stringify(files, null, 1));
});

// Catches: slimRuleConfig dropping a rule's overrides or disabling a category-only rule silently, which the locale/date repo scans miss.
test('slimRuleConfig keeps explicit rule config and overrides and returns null for category-only rules', () => {
  const cfg = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
  const slim = slimRuleConfig(cfg, DATE_RULE, ROOT);
  assert.ok(slim, 'date rule is explicitly configured');
  assert.equal(slim.categories.correctness, 'off');
  assert.deepEqual(slim.rules, { [DATE_RULE]: cfg.rules[DATE_RULE] });
  const withOverride = slimRuleConfig(
    {
      ...cfg,
      overrides: [{ files: ['**/*.test.ts'], rules: { [DATE_RULE]: 'off', 'no-console': 'error' } }],
    },
    DATE_RULE,
    ROOT,
  );
  assert.deepEqual(withOverride.overrides, [{ files: ['**/*.test.ts'], rules: { [DATE_RULE]: 'off' } }]);
  assert.equal(slimRuleConfig(cfg, 'nonexistent/category-only-rule', ROOT), null);
});
