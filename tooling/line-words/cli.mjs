#!/usr/bin/env node
// CLI for running the 100-beginner sentence comprehension ruler.
// Examples:
//   node tooling/line-words/cli.mjs calibrate --out /tmp/line-words --concurrency 2
//   node tooling/line-words/cli.mjs eval --moment start --lang en --cohort en-c1 --out /tmp/line-words
//   node tooling/line-words/cli.mjs eval --moment open --lang en --cohort en-c2 --sentence "..." --button "..." --out /tmp/line-words
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createProvider, DEFAULT_JUDGE_MODEL, DEFAULT_READER_MODEL } from './providers.mjs';
import { DEFAULT_CONCURRENCY, evaluateSentence, runCalibration, runPositiveControl } from './runner.mjs';
import { formatComparisonTable } from './score.mjs';
import { lintCopy, MOMENT_IDS, MOMENTS, REQUIRED_READERS } from './specs.mjs';

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        out[key] = next;
        i += 1;
      } else {
        out[key] = true;
      }
    } else {
      out._.push(arg);
    }
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];

  if (!cmd || cmd === 'help' || args.help) {
    console.log(
      [
        'Usage:',
        '  node tooling/line-words/cli.mjs lint --sentence "..." [--button "..."]',
        '  node tooling/line-words/cli.mjs calibrate --out <dir> [--concurrency 2] [--count 100]',
        '  node tooling/line-words/cli.mjs control --out <dir> [--concurrency 2] [--count 100]',
        '  node tooling/line-words/cli.mjs eval --moment <id> --lang <en|de> --cohort <id> --out <dir> [--sentence "..." --button "..."|--no-button]',
        '  node tooling/line-words/cli.mjs report --dir <dir>',
      ].join('\n'),
    );
    return;
  }

  if (cmd === 'report') {
    const dir = String(args.dir ?? '.line-words-runs');
    const entries = existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : [];
    const byKey = new Map();
    for (const ent of entries) {
      if (!ent.isDirectory() || ent.name.startsWith('calibration-')) continue;
      const summaryFile = join(dir, ent.name, 'summary.json');
      if (!existsSync(summaryFile)) continue;
      const parsed = JSON.parse(readFileSync(summaryFile, 'utf8'));
      const key = `${parsed.score.language}:${parsed.score.momentId}`;
      const list = byKey.get(key) ?? [];
      list.push(parsed);
      byKey.set(key, list);
    }
    const rows = [];
    for (const lang of ['en', 'de']) {
      for (const momentId of MOMENT_IDS) {
        const list = (byKey.get(`${lang}:${momentId}`) ?? []).sort((a, b) => String(a.evaluatedAt).localeCompare(String(b.evaluatedAt)));
        if (list.length === 0) continue;
        const first = list[0].score;
        const final = [...list].reverse().find((x) => x.score.passed)?.score ?? list[list.length - 1].score;
        rows.push({ momentId, language: lang, first, final });
      }
    }
    console.log(formatComparisonTable(rows));
    return;
  }

  if (cmd === 'lint') {
    const btn = args['no-button'] || args.button === undefined ? null : String(args.button);
    const res = lintCopy(String(args.sentence ?? ''), btn);
    console.log(JSON.stringify(res, null, 2));
    process.exitCode = res.ok ? 0 : 1;
    return;
  }

  const outDir = String(args.out ?? '.line-words-runs');
  const concurrency = Math.max(1, Number(args.concurrency ?? DEFAULT_CONCURRENCY));
  const count = Math.max(1, Number(args.count ?? REQUIRED_READERS));
  const provider = createProvider({
    kind: String(args.provider ?? 'codex'),
    readerModel: String(args['reader-model'] ?? DEFAULT_READER_MODEL),
    judgeModel: String(args['judge-model'] ?? DEFAULT_JUDGE_MODEL),
    readerEffort: String(args['reader-effort'] ?? 'low'),
    judgeEffort: String(args['judge-effort'] ?? 'low'),
  });

  if (cmd === 'calibrate') {
    const calibration = await runCalibration({ provider, outDir, count, concurrency });
    console.log(JSON.stringify(calibration, null, 2));
    process.exitCode = calibration.allCaught ? 0 : 1;
    return;
  }

  if (cmd === 'control') {
    const control = await runPositiveControl({ provider, outDir, count, concurrency });
    console.log(JSON.stringify(control, null, 2));
    process.exitCode = control.passed ? 0 : 2;
    return;
  }

  if (cmd === 'eval') {
    const momentId = String(args.moment ?? '');
    const language = String(args.lang ?? 'en');
    const spec = MOMENTS[momentId];
    if (!spec) throw new Error(`Unknown --moment: ${momentId}`);
    const draft = language === 'de' ? spec.draftDe : spec.draftEn;
    const sentence = args.sentence !== undefined ? String(args.sentence) : draft.words;
    const button = args['no-button'] ? null : args.button !== undefined ? String(args.button) : draft.button;
    const cohort = String(args.cohort ?? `${language}-c1`);
    const runLabel = args.label ? String(args.label) : null;

    const result = await evaluateSentence({
      momentId,
      language,
      cohort,
      sentence,
      button,
      provider,
      outDir,
      count,
      concurrency,
      runLabel,
    });
    console.log(JSON.stringify(result.score, null, 2));
    process.exitCode = result.score.passed ? 0 : 2;
    return;
  }

  throw new Error(`Unknown command: ${cmd}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
