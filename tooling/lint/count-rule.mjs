#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG, LINTABLE, TEST_FILE, ruleOf, suppressionsOf } from '../ci/lint-ratchet.mjs';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');

export function countOf(diagnostics, rule) {
  const files = {};
  for (const d of diagnostics) {
    if (ruleOf(d) !== rule) continue;
    const file = String(d.filename).split('\\').join('/');
    files[file] = (files[file] ?? 0) + 1;
  }
  const sorted = Object.fromEntries(Object.entries(files).sort(([a, x], [b, y]) => y - x || a.localeCompare(b)));
  return { total: Object.values(files).reduce((a, b) => a + b, 0), files: sorted };
}

function diagnosticsOf(paths, cwd = ROOT, config = CONFIG, strict = false) {
  const run = spawnSync(
    join(ROOT, 'node_modules', '.bin', 'oxlint'),
    ['-c', config, '--format', 'json', ...(strict ? ['--disable-nested-config'] : []), ...(paths.length ? paths : ['.'])],
    {
      cwd,
      encoding: 'utf8',
      maxBuffer: 512 * 1024 * 1024,
    },
  );
  try {
    return JSON.parse(run.stdout).diagnostics ?? [];
  } catch {
    throw new Error(`oxlint gave no JSON (exit ${run.status}): ${(run.stderr || run.stdout || '').slice(0, 800)}`);
  }
}

function withSuppressions(counted, rule, texts) {
  const files = { ...counted.files };
  for (const [file, text] of texts) {
    if (TEST_FILE.test(file)) continue;
    const n = suppressionsOf(text).filter((x) => x.rule === `suppression/${rule}` || x.rule === 'suppression/(every rule)').length;
    if (n) files[file] = (files[file] ?? 0) + n;
  }
  const total = Object.values(files).reduce((a, b) => a + b, 0);
  return { total, files, checked: texts.map(([file]) => file).sort() };
}

const trackedFiles = (paths) =>
  spawnSync('git', ['ls-files', '-z', '--', ...(paths.length ? paths : ['.'])], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
    .stdout.split('\0')
    .filter((f) => LINTABLE.test(f));

const OFF_CATEGORIES = {
  correctness: 'off',
  suspicious: 'off',
  pedantic: 'off',
  perf: 'off',
  style: 'off',
  restriction: 'off',
  nursery: 'off',
};

export function slimRuleConfig(cfg, rule, root = ROOT) {
  const hasRoot = Object.hasOwn(cfg.rules ?? {}, rule);
  const overrides = (cfg.overrides ?? [])
    .filter((o) => Object.hasOwn(o.rules ?? {}, rule))
    .map((o) => ({ ...o, rules: { [rule]: o.rules[rule] } }));
  if (!hasRoot && overrides.length === 0) return null;
  return {
    ...cfg,
    jsPlugins: (cfg.jsPlugins ?? []).map((p) => join(root, p)),
    categories: OFF_CATEGORIES,
    rules: hasRoot ? { [rule]: cfg.rules[rule] } : {},
    overrides,
  };
}

export function countRule(rule, paths, { strict = false } = {}) {
  const cfg = JSON.parse(readFileSync(join(ROOT, CONFIG), 'utf8'));
  const slim = slimRuleConfig(cfg, rule, ROOT);
  let diags;
  if (slim) {
    const dir = mkdtempSync(join(tmpdir(), 'count-rule-cfg-'));
    const cfgPath = join(dir, CONFIG);
    try {
      writeFileSync(cfgPath, JSON.stringify(slim));
      diags = diagnosticsOf(paths, ROOT, cfgPath, strict);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } else {
    diags = diagnosticsOf(paths, ROOT, CONFIG, strict);
  }
  const counted = countOf(diags, rule);
  if (!strict) return counted;
  return withSuppressions(
    counted,
    rule,
    trackedFiles(paths).map((f) => [f, readFileSync(join(ROOT, f), 'utf8')]),
  );
}

export function countPlanted(rule, files, { strict = false } = {}) {
  const config = JSON.parse(readFileSync(join(ROOT, CONFIG), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'count-rule-'));
  try {
    writeFileSync(join(dir, CONFIG), JSON.stringify({ ...config, jsPlugins: config.jsPlugins.map((p) => join(ROOT, p)) }));
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    const counted = countOf(diagnosticsOf(Object.keys(files), dir, CONFIG, strict), rule);
    return strict
      ? withSuppressions(
          counted,
          rule,
          Object.entries(files).filter(([f]) => LINTABLE.test(f)),
        )
      : counted;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const [rule, ...paths] = args.filter((a) => a !== '--json');
  if (!rule) {
    console.error('usage: node tooling/lint/count-rule.mjs <rule> [path…] [--json]');
    process.exit(2);
  }
  let counted;
  try {
    counted = countRule(rule, paths);
  } catch (e) {
    console.error(String(e.message));
    process.exit(1);
  }
  const { total, files } = counted;
  if (json) console.log(JSON.stringify({ rule, total, files }));
  else console.log([String(total), ...Object.entries(files).map(([f, n]) => `${n} ${f}`)].join('\n'));
}
