import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, matchesGlob, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import fc from 'fast-check';

const ROOT = resolve(import.meta.dirname, '../..');
const WORKFLOWS = join(ROOT, '.github/workflows');

// Playwright's options that take a value; every other word after `playwright test` that is not an option is a file filter.
const VALUED = new Set([
  '-c',
  '--config',
  '-g',
  '--grep',
  '--grep-invert',
  '-j',
  '--workers',
  '--browser',
  '--global-timeout',
  '--max-failures',
  '--output',
  '--project',
  '--repeat-each',
  '--reporter',
  '--retries',
  '--shard',
  '--timeout',
  '--trace',
  '--tsconfig',
]);

// Every `playwright test --config <file>` a workflow runs, with the file filters it passes after the config.
function harnessSteps() {
  const steps = [];
  for (const name of readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f))) {
    const lines = readFileSync(join(WORKFLOWS, name), 'utf8').split('\n');
    lines.forEach((line, i) => {
      const m = /\bplaywright\s+test\b(.*)$/.exec(line.replace(/\s#.*$/, ''));
      if (!m) return;
      const words = m[1]
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((w) => w.replace(/^['"]|['"]$/g, ''));
      let config = null;
      const filters = [];
      for (let k = 0; k < words.length; k += 1) {
        const [flag, inline] = words[k].split(/=(.*)/s);
        if (!flag.startsWith('-')) filters.push(words[k]);
        else if (VALUED.has(flag)) {
          const value = inline ?? words[(k += 1)];
          if (flag === '-c' || flag === '--config') config = value;
        }
      }
      if (config) steps.push({ at: `${name}:${i + 1}`, config, filters });
    });
  }
  return steps;
}

// The suites a config holds, as Playwright finds them: each file under testDir that testMatch matches.
async function suitesOf(config) {
  const file = resolve(ROOT, config);
  const c = (await import(pathToFileURL(file).href)).default;
  const dir = resolve(file, '..', c.testDir ?? '.');
  const patterns = [c.testMatch ?? /\.(?:spec|test)\.[cm]?[jt]sx?$/].flat();
  const matches = (abs) =>
    patterns.some((p) => (p instanceof RegExp ? p.test(abs) : matchesGlob(abs, p.startsWith('**/') ? p : `**/${p}`)));
  const found = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules') continue;
      if (e.isDirectory()) walk(join(d, e.name));
      else if (matches(join(d, e.name))) found.push(join(d, e.name));
    }
  };
  walk(dir);
  return found;
}

// Playwright reads each file filter as a case-blind pattern over the suite's whole path (a trailing :line is a place in it).
const runsSuite = (filters, abs) => filters.length === 0 || filters.some((f) => new RegExp(f.replace(/:\d+(?::\d+)?$/, ''), 'i').test(abs));

// Catches: a workflow step that runs a harness config but names only some of its suites (`--config trade... buy/buy.pw.mjs`),
// so a suite the config holds runs in no workflow and goes stale unseen; types, lint and the suites themselves pass, since
// nothing reads which of a config's suites a step leaves out.
test('a workflow step that runs a harness config runs every suite that config holds', async () => {
  const steps = harnessSteps();
  assert.ok(steps.length > 0, 'no workflow runs a Playwright config');
  const suites = new Map();
  for (const s of steps) if (s.filters.length && !suites.has(s.config)) suites.set(s.config, await suitesOf(s.config));
  const step = fc.constantFrom(...steps);
  fc.assert(
    fc.property(step, (s) => {
      for (const abs of suites.get(s.config) ?? []) {
        const rel = abs.slice(ROOT.length + 1);
        assert.ok(
          runsSuite(s.filters, abs),
          `${s.at} runs ${s.config} with only ${s.filters.join(' ')}, so ${rel}, which that config holds, runs in no workflow`,
        );
      }
    }),
    { examples: steps.map((s) => [s]), seed: Math.floor(Math.random() * 2 ** 31) },
  );
});
