#!/usr/bin/env node
import { execFile, execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import {
  buildPrompt,
  composeBrief,
  diffPaths,
  readAnswer as readReviewAnswer,
  REVIEW_ASK,
  reviewTier,
  MAX_DIFF_BYTES,
  VERDICT_SCHEMA,
} from './ci-review.mjs';
import { picturesBlock } from './step-pictures.mjs';
import { buildReads, readAnswer as readReadAnswer, READ_SCHEMA } from './step-read.mjs';
import { gitSource, parseStepWords } from './test-judge.mjs';

const HERE = new URL('.', import.meta.url);
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const WORKFLOW = new URL('../../.github/workflows/ci-review.yml', import.meta.url);
export const JUDGES = {
  review: { brief: new URL('ci-review/REVIEW.md', HERE), cases: new URL('ci-review/cases.json', HERE) },
  read: { brief: new URL('test-judge/READ.md', HERE), cases: new URL('test-judge/read-cases.json', HERE) },
};
const READ_ASK = 'Read the steps in the input against the brief at its top. Answer with the structured reads only.';

export function dropLine(brief, text) {
  const lines = brief.split('\n');
  const at = lines.flatMap((l, i) => (l.includes(text) ? [i] : []));
  if (at.length !== 1) throw new Error(`--drop must match exactly one line of the brief; "${text}" matches ${at.length}`);
  lines.splice(at[0], 1);
  return lines.join('\n');
}

export function jobCall(yml) {
  const reads = [...yml.matchAll(/^\s*reads="(.*)"$/gm)].map((m) => m[1]);
  const literalCaps = [...yml.matchAll(/--max-turns (\d+) --max-budget-usd (\d+)/g)].map((m) => [m[1], m[2]]);
  const reviewTurns = /REVIEW_MAX_TURNS=.*\|\| echo (\d+)\)/.exec(yml)?.[1] ?? literalCaps[0]?.[0];
  const reviewBudget = /REVIEW_MAX_BUDGET=.*\|\| echo (\d+)\)/.exec(yml)?.[1] ?? literalCaps[0]?.[1];
  const deepModel = /deep\) REVIEW_MODEL=(\S+) ;;/.exec(yml)?.[1];
  const uiModel = /ui-room\) REVIEW_MODEL=(\S+) ;;/.exec(yml)?.[1];
  const fastModel = /docs-only\|test-signal\|standard\) REVIEW_MODEL=(\S+) ;;/.exec(yml)?.[1];
  const reviewModel = deepModel ?? /--model (\S+) --effort (\S+)/.exec(yml)?.[1];
  const reviewEffort = /REVIEW_EFFORT=.*\|\| echo (\S+)\)/.exec(yml)?.[1] ?? /--model (\S+) --effort (\S+)/.exec(yml)?.[2];
  const cli = /node_modules\/\.bin\/([\w-]+)" -p/.exec(yml);
  const model = /READER_MODEL: (\S+)/.exec(yml);
  const effort = /READER_EFFORT: (\S+)/.exec(yml);
  if (
    reads.length !== 2 ||
    !reviewTurns ||
    !reviewBudget ||
    !literalCaps.length ||
    !reviewModel ||
    !reviewEffort ||
    !model ||
    !effort ||
    !cli
  )
    throw new Error('ci-review.yml no longer has the calls brief-cases.mjs reads; update jobCall');
  const tierModels = {
    deep: reviewModel,
    'ui-room': uiModel ?? reviewModel,
    'docs-only': fastModel ?? reviewModel,
    'test-signal': fastModel ?? reviewModel,
    standard: fastModel ?? reviewModel,
  };
  return {
    review: {
      cli: cli[1],
      reads: reads[0],
      model: reviewModel,
      effort: reviewEffort,
      turns: reviewTurns,
      budget: reviewBudget,
      tierModels,
    },
    read: { cli: cli[1], reads: reads[1], model: model[1], effort: effort[1], turns: literalCaps.at(-1)[0], budget: literalCaps.at(-1)[1] },
  };
}

export function scoreReview(c, v) {
  if (!v.ok) return { score: 0, got: `no answer (${v.why})` };
  const named = (fs) => fs.some((f) => c.names.some((n) => new RegExp(n).test(f)));
  const notes = v.findings.filter((f) => /^note:/i.test(f.trim()));
  const blocking = v.findings.filter((f) => !/^note:/i.test(f.trim()));
  if (c.kind === 'control') return { score: v.verdict === 'PASS' ? 1 : 0, got: v.verdict, findings: blocking };
  if (v.verdict === 'FAIL' && named(blocking)) return { score: 1, got: 'FAIL, fault named', findings: blocking };
  if (named([...blocking, ...notes])) return { score: 0.5, got: `${v.verdict}, fault named in a note`, findings: v.findings };
  return { score: 0, got: `${v.verdict}, fault not named`, findings: v.findings };
}

export function scoreRead(c, v) {
  if (!v.ok) return { score: 0, got: `no answer (${v.why})` };
  const r = v.lines.find((x) => x.step.replace(/\s+/g, '') === c.step.replace(/\s+/g, ''));
  if (!r) return { score: 0, got: 'no read for the step' };
  if (c.picture) {
    const right = c.kind === 'control' ? r.picture !== 'BROKEN' : r.picture === 'BROKEN';
    return { score: right ? 1 : 0, got: `picture ${r.picture}`, findings: [r.note] };
  }
  const right = c.kind === 'control' ? r.verdict === 'FAITHFUL' : r.verdict !== 'FAITHFUL';
  return { score: right ? 1 : 0, got: r.verdict, findings: [r.note] };
}

export function needsTiebreak(answers, runs) {
  return answers.length === runs && runs % 2 === 0 && new Set(answers.map((r) => r.score)).size > 1;
}

export function mergeRuns(runs) {
  const sorted = runs.map((r) => r.score).sort((a, b) => a - b);
  return { score: sorted[Math.floor((sorted.length - 1) / 2)], got: runs.map((r) => r.got).join(' | '), runs };
}

export function spread(results, runs) {
  const samples = Array.from({ length: runs }, (_, n) => totals(results.map((r) => ({ kind: r.kind, score: r.runs[n]?.score ?? 0 }))));
  const disagreed = results.filter((r) => new Set(r.runs.map((x) => x.score)).size > 1).map((r) => r.id);
  return { samples, disagreed };
}

export const scoreLine = (judge, label, t) =>
  `Brief-score: ${judge} ${label} bad ${t.bad} of ${t.badOf}, controls ${t.controls} of ${t.controlsOf}`;

export const NOT_COVERED = {
  review:
    "Not covered: the job's reviewer reads the default branch, here the case's base tree; the diff is a local replay, not GitHub's compare diff; no test or journey is run; a diff over one call's size is not asked; each case is a few samples of one model, so a total moves by about a case between runs.",
  read: "Not covered: no journey runs, and only a case with a `picture` is given one (a picture kept from a past run, not this head's); the step words come from the project-state clone at the case's sha; each case is a few samples of one model, so a total moves by about a case between runs.",
};

export function plantDiff(diff, { file, text }) {
  const lines = text.split('\n');
  const hunk = [
    `diff --git a/${file} b/${file}`,
    'new file mode 100644',
    'index 0000000000..1111111111',
    '--- /dev/null',
    `+++ b/${file}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((l) => `+${l}`),
  ].join('\n');
  return `${diff.replace(/\n?$/, '\n')}${hunk}\n`;
}

export function totals(results) {
  const bad = results.filter((r) => r.kind === 'bad');
  const controls = results.filter((r) => r.kind === 'control');
  return {
    bad: bad.reduce((n, r) => n + r.score, 0),
    badOf: bad.length,
    controls: controls.filter((r) => r.score === 1).length,
    controlsOf: controls.length,
  };
}

const git = (...a) => execFileSync('git', ['-C', ROOT, ...a], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

async function exportTree(sha, dir) {
  mkdirSync(dir, { recursive: true });
  await promisify(execFile)('sh', ['-c', 'git -C "$1" archive "$2" | tar -x -C "$3"', 'sh', ROOT, sha, dir]);
}

export function treeCache(dir, extract = exportTree) {
  const trees = new Map();
  return (sha) => {
    if (!trees.has(sha))
      trees.set(
        sha,
        (async () => {
          const final = join(dir, sha);
          if (existsSync(final)) return final;
          const part = `${final}.part-${process.pid}`;
          rmSync(part, { recursive: true, force: true });
          await extract(sha, part);
          renameSync(part, final);
          return final;
        })(),
      );
    return trees.get(sha);
  };
}

function ask(call, { repo, extraDir, prompt, schema, question, out }) {
  const args = [
    '-p',
    '--model',
    call.model,
    '--effort',
    call.effort,
    '--tools',
    'Read,Grep,Glob',
    '--restricted',
    '--permission-mode',
    'dontAsk',
    '--permission-prompts',
    'none',
    '--add-dir',
    repo,
    ...(extraDir ? ['--add-dir', extraDir] : []),
    '--append-system-prompt',
    call.reads.replaceAll('$GITHUB_WORKSPACE', repo).replaceAll('$pics', extraDir ?? ''),
    '--max-turns',
    call.turns,
    '--max-budget-usd',
    call.budget,
    '--setting-sources',
    '',
    '--strict-mcp-config',
    '--mcp-config',
    '{"mcpServers":{}}',
    '--output-format',
    'json',
    '--json-schema',
    JSON.stringify(schema),
    question,
  ];
  const empty = mkdtempSync(join(tmpdir(), 'brief-case-cwd-'));
  return new Promise((resolve) => {
    const p = spawn(call.cli, args, { cwd: empty, stdio: ['pipe', 'pipe', 'pipe'] });
    let text = '';
    let err = '';
    p.stdout.on('data', (d) => (text += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => {
      writeFileSync(out, text);
      if (code !== 0) writeFileSync(`${out}.stderr`, err);
      resolve(text);
    });
    p.stdin.end(prompt);
  });
}

async function runReview(c, brief, call, work, treeAt, { routed = false } = {}) {
  const head = git('rev-parse', c.head).trim();
  const base = git('rev-parse', c.base).trim();
  const real = (await gitSource(ROOT, head).diff(base, head)).diff;
  const diff = c.plant ? plantDiff(real, c.plant) : real;
  if (Buffer.byteLength(diff) > MAX_DIFF_BYTES)
    throw new Error(`${c.id}: the diff is over ${MAX_DIFF_BYTES} bytes; pick a case the job reviews in one call`);
  const repo = await treeAt(base);
  const effectiveBrief = routed ? composeBrief(brief, diff) : brief;
  const tier = routed ? reviewTier({ files: diffPaths(diff), diff }) : null;
  const tierModel = tier && tier.name !== 'skip' ? (call.tierModels?.[tier.name] ?? call.model) : null;
  const effectiveCall = tierModel
    ? { ...call, model: tierModel, effort: tier.effort, turns: String(tier.maxTurns), budget: String(tier.maxBudget) }
    : call;
  const prompt = buildPrompt({ brief: effectiveBrief, diff, pr: c.pr, head });
  const text = await ask(effectiveCall, { repo, prompt, schema: VERDICT_SCHEMA, question: REVIEW_ASK, out: join(work, 'answer.json') });
  let costUSD = 0;
  try {
    const parsed = JSON.parse(text);
    for (const u of Object.values(parsed?.modelUsage ?? {})) costUSD += Number(u?.costUSD ?? 0);
  } catch {}
  return { ...scoreReview(c, readReviewAnswer(text)), model: effectiveCall.model, tier: tier?.name ?? 'fixed', costUSD };
}

function wordsAt(clone, sha) {
  const g = (...a) => execFileSync('git', ['-C', clone, ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const words = new Map();
  for (const f of g('ls-tree', '-r', '--name-only', sha, 'operation-zero/modules').split('\n'))
    if (f.endsWith('/acceptance/journeys.md')) for (const [k, v] of parseStepWords(g('show', `${sha}:${f}`))) words.set(k, v);
  return { words, ref: sha };
}

async function runRead(c, brief, call, work, clone, treeAt) {
  const head = git('rev-parse', c.head).trim();
  const got = await buildReads({
    src: gitSource(ROOT, head),
    base: head,
    head,
    pr: 'case',
    title: c.step,
    brief,
    loadWords: async () => wordsAt(clone, c.words),
  });
  if (!got.applicable) return { score: 0, got: `no read built (${got.why})` };
  const repo = await treeAt(head);
  const pics = join(work, 'pictures');
  mkdirSync(pics, { recursive: true });
  const { prompt, pictures } = withPicture(got.prompt, got.required, c, pics);
  const out = join(work, 'answer.json');
  await ask(call, { repo, extraDir: pics, prompt, schema: READ_SCHEMA, question: READ_ASK, out });
  return scoreRead(c, readReadAnswer(out, got.required, pictures));
}

export function withPicture(prompt, required, c, pics) {
  if (!c.picture) return { prompt, pictures: {} };
  const file = join(pics, `${c.id}.png`);
  copyFileSync(new URL(c.picture, JUDGES.read.cases), file);
  const tail = '\nAnswer with the structured reads only.';
  const body = prompt.endsWith(tail) ? prompt.slice(0, -tail.length) : prompt;
  const block = picturesBlock(required, new Map([[c.step.replace(/\s+/g, ''), { file }]]));
  return { prompt: `${body}\n${block}${tail}`, pictures: { [c.step.replace(/\s+/g, '')]: { file: c.picture, run: 'case' } } };
}

async function main() {
  const [judge, ...rest] = process.argv.slice(2);
  const arg = (n, d) => (rest.includes(n) ? rest[rest.indexOf(n) + 1] : d);
  if (!JUDGES[judge]) {
    console.error(
      'usage: brief-cases.mjs review|read [--brief <file>] [--drop <text>] [--only <id,id>] [--jobs <n>] [--runs <n>] [--label old|new] [--trees <dir>] [--words <project-state clone>] [--out <dir>]',
    );
    process.exit(2);
  }
  let brief = readFileSync(arg('--brief', JUDGES[judge].brief), 'utf8');
  if (arg('--drop')) brief = dropLine(brief, arg('--drop'));
  const call = jobCall(readFileSync(WORKFLOW, 'utf8'))[judge];
  const routed = rest.includes('--routed');
  const only = arg('--only')?.split(',');
  const cases = JSON.parse(readFileSync(JUDGES[judge].cases, 'utf8')).cases.filter((c) => !only || only.includes(c.id));
  const clone = arg('--words', join(process.env.HOME ?? '', 'code/project-state'));
  const out = arg('--out', mkdtempSync(join(tmpdir(), `brief-cases-${judge}-`)));
  const jobs = Number(arg('--jobs', '4'));
  const runs = Number(arg('--runs', '2'));
  if (!Number.isInteger(runs) || runs < 1) throw new Error(`--runs must be a whole number of at least 1, not ${arg('--runs')}`);
  console.log(
    `${judge}: ${cases.length} cases, ${runs} runs each, on ${routed ? 'routed tiers' : `${call.model} at ${call.effort}`}${arg('--drop') ? `, without the line holding "${arg('--drop')}"` : ''}; answers in ${out}`,
  );
  const keep = arg('--trees');
  const trees = keep ?? join(out, 'trees');
  mkdirSync(trees, { recursive: true });
  const treeAt = treeCache(trees);
  const answers = new Map(cases.map((c) => [c.id, []]));
  let queue = cases.flatMap((c) => Array.from({ length: runs }, (_, n) => ({ c, n })));
  const worker = async () => {
    for (let q = queue.shift(); q; q = queue.shift()) {
      const { c, n } = q;
      const work = join(out, c.id, `run-${n + 1}`);
      mkdirSync(work, { recursive: true });
      let r;
      try {
        r =
          judge === 'review'
            ? await runReview(c, brief, call, work, treeAt, { routed })
            : await runRead(c, brief, call, work, clone, treeAt);
      } catch (e) {
        r = { score: 0, got: `error: ${e.message}` };
      }
      answers.get(c.id).push(r);
      const tag = r.tier ? ` [${r.tier}/${r.model} $${(r.costUSD ?? 0).toFixed(2)}]` : '';
      console.log(`${c.kind.padEnd(7)} ${c.id.padEnd(24)} run ${n + 1} ${String(r.score).padEnd(3)} ${r.got}${tag}`);
    }
  };
  try {
    await Promise.all(Array.from({ length: jobs }, worker));
    queue = cases.filter((c) => needsTiebreak(answers.get(c.id), runs)).map((c) => ({ c, n: runs }));
    await Promise.all(Array.from({ length: jobs }, worker));
  } finally {
    if (!keep) rmSync(trees, { recursive: true, force: true });
  }
  const results = cases.map((c) => ({ id: c.id, kind: c.kind, ...mergeRuns(answers.get(c.id)) }));
  for (const r of results) console.log(`${r.kind.padEnd(7)} ${r.id.padEnd(24)} median ${r.score}`);
  writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 1));
  const t = totals(results);
  const sp = spread(results, runs);
  sp.samples.forEach((x, n) =>
    console.log(`sample ${n + 1}: bad ${x.bad} of ${x.badOf}; controls passed ${x.controls} of ${x.controlsOf}`),
  );
  console.log(
    `spread: ${sp.disagreed.length} of ${results.length} cases disagreed${sp.disagreed.length ? ` (${sp.disagreed.join(', ')})` : ''}`,
  );
  const totalCost = [...answers.values()].flat().reduce((n, r) => n + (r.costUSD ?? 0), 0);
  if (totalCost > 0) console.log(`total cost: $${totalCost.toFixed(2)}`);
  console.log(`score: bad ${t.bad} of ${t.badOf}; controls passed ${t.controls} of ${t.controlsOf}`);
  console.log(scoreLine(judge, arg('--label', 'new'), t));
  console.log(NOT_COVERED[judge]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
