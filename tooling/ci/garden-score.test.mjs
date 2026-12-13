import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { analyzeOxlintConfig, canonicalRuleName, parseOxlintRulesOutput, readAllowlists, score, severityOf } from './garden-score.mjs';

// Catches: garden-score miscounting warn vs error categories or override-scoped garden rules; types and lint cannot verify rule-count arithmetic
test('analyzeOxlintConfig counts active error rules, garden rules, and warnings accurately', () => {
  const sampleRules = [
    '## Correctness (2)',
    '| Rule name | Source | Default | Enabled? | Fixable? |',
    '| --- | --- | --- | --- | --- |',
    '| no-unused-vars | eslint | yes | yes | |',
    '| no-explicit-any | typescript | yes | yes | |',
    '| vue-only | vue | yes | yes | |',
  ].join('\n');
  const parsed = parseOxlintRulesOutput(sampleRules);
  assert.equal(parsed.correctness.length, 3);
  assert.equal(severityOf(['error', { max: 3 }]), 'error');
  assert.equal(canonicalRuleName('@typescript-eslint/no-explicit-any'), 'typescript/no-explicit-any');

  const withWarn = analyzeOxlintConfig(
    {
      plugins: ['eslint', 'typescript'],
      categories: { correctness: 'warn' },
      rules: { 'garden/no-double-cast': 'error' },
      overrides: [{ files: ['a.ts'], rules: { 'garden/compose-only': 'error' } }],
    },
    parsed,
  );
  assert.equal(withWarn.activeErrorRules, 2);
  assert.equal(withWarn.gardenErrorRules, 2);
  assert.equal(withWarn.warningRules, 2);
  assert.equal(withWarn.warningCategories, 1);

  const zeroWarn = analyzeOxlintConfig(
    {
      plugins: ['eslint', 'typescript'],
      categories: { correctness: 'error' },
      rules: { 'garden/no-double-cast': 'error', 'typescript/no-explicit-any': 'off' },
      overrides: [{ files: ['a.ts'], rules: { 'garden/compose-only': 'error' } }],
    },
    parsed,
  );
  assert.equal(zeroWarn.activeErrorRules, 3);
  assert.equal(zeroWarn.gardenErrorRules, 2);
  assert.equal(zeroWarn.builtinErrorRules, 1);
  assert.equal(zeroWarn.warningRules, 0);
  assert.equal(zeroWarn.warningCategories, 0);
});

// Catches: readAllowlists missing or mis-summing legacy-*-allowlist.json debt budgets; a regression would hide allowlist growth
test('readAllowlists sums entries and occurrence caps across legacy allowlist files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'garden-score-'));
  try {
    const pluginDir = join(dir, 'tooling', 'lint', 'oxlint-plugin-garden');
    mkdirSync(pluginDir, { recursive: true });
    writeFileSync(join(pluginDir, 'legacy-mock-soup-allowlist.json'), JSON.stringify({ 'a.test.ts': 3, 'b.test.ts': 2 }));
    writeFileSync(join(pluginDir, 'legacy-wall-clock-allowlist.json'), JSON.stringify({ files: { 'c.test.ts': 4 } }));
    const res = readAllowlists(dir);
    assert.equal(res.files, 2);
    assert.equal(res.entries, 3);
    assert.equal(res.occurrences, 9);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Catches: garden-score failing on the real repo or reporting warnings once zero-warning lint is enabled
test('score reports live repo metrics with zero lint warnings', () => {
  const res = score(process.cwd());
  assert.ok(res.lint.activeErrorRules >= 130, `expected >= 130 active error rules, got ${res.lint.activeErrorRules}`);
  assert.equal(res.lint.warningRules, 0, 'config must have 0 warning rules');
  assert.equal(res.lint.warningCategories, 0, 'config must have 0 warning categories');
  assert.ok(res.writtenTestCases > 0);
  assert.ok(res.mockSoup.occurrences >= 0);
  assert.ok(res.realTimeWaits.occurrences >= 0);
});
