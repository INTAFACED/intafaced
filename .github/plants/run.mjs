// MACHINE of MACHINES: takes every so many-th mistake, puts it in, and tells stories until it was caught three times or MOST stories are over.
import { execSync, spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { PLANTS } from './plants.mjs';
const { MACHINE, MACHINES, RUNNER_TEMP, GITHUB_WORKSPACE: root } = process.env,
  MOST = 1600,
  EACH = 25,
  WORKERS = 4;
const svc = `${root}/services/svc-trade`,
  out = `${RUNNER_TEMP}/plants`,
  TEST = 'src/quant/live-run/random-runs.pg.test.ts';
mkdirSync(out, { recursive: true });
const all = ['none', ...Object.keys(PLANTS).filter((n) => !['CTRL', 'M1a', 'M1b'].includes(n))];
// Those that 400 stories didn't meet, each on machines of its own.
const ROUND = readFileSync(new URL('./rare.txt', import.meta.url), 'utf8')
  .trim()
  .split('\n');
const mine = (ROUND[Number(MACHINE) - 1] ?? '').split(',').filter(Boolean),
  end = Date.now() + 44 * 60_000;
for (const name of mine) {
  execSync('git checkout -q -- services/svc-trade/src', { cwd: root });
  for (const [file, from, to] of PLANTS[name]?.edits ?? []) {
    const path = `${svc}/src/${file}`,
      text = readFileSync(path, 'utf8');
    if (!text.includes(from)) throw new Error(`${name}: not found in ${file}: ${from.slice(0, 90)}`);
    writeFileSync(
      path,
      text.replace(from, () => to),
    );
  }
  // Only seeds that nobody chose count for how often it is found.
  const story = readFileSync(`${svc}/${TEST}`, 'utf8')
    .replace(/const FAILED = \[[^\]]*\]/, 'const FAILED: number[] = []')
    // The repair for markets where only its own money stands behind a trade isn't in this commit.
    .replace('(seed % 4 === 0 ?', '(seed < 0 ?');
  writeFileSync(`${svc}/${TEST}`, story);
  let told = 0,
    red = 0;
  const why = new Map(),
    base = 5_000_000 + all.indexOf(name) * 100_000 + Number(MACHINE) * 10_000,
    from = Date.now();
  for (let round = 0; told < MOST && red < 3 && Date.now() < end; round += 1) {
    await Promise.all(
      Array.from({ length: WORKERS }, async (_, n) => {
        const seed = base + (round * WORKERS + n) * 100,
          log = `${out}/${name}.${seed}.log`;
        const env = { ...process.env, RUNS: String(EACH), SEED: String(seed), GO_ON: '1', MOST_MS: '240000', RUNS_LOG: log };
        let said = '';
        await new Promise((done) => {
          const p = spawn('../../node_modules/.bin/vitest', ['run', '--reporter=dot', TEST], { cwd: svc, env });
          p.stdout.on('data', (d) => (said += d));
          p.stderr.on('data', (d) => (said += d));
          p.on('close', done);
        });
        if (!existsSync(log)) {
          writeFileSync(`${log}.out`, said);
          // Found so often that the test ended itself.
          const found = /Error[^\n]*: seed (\d+): ([^\n]*)/.exec(said);
          told += EACH;
          if (found) red += 21;
          if (found) return void why.set(found[2].slice(0, 150), [Number(found[1])]);
          why.set('no word from the test', [...(why.get('no word from the test') ?? []), seed]);
          return;
        }
        const text = readFileSync(log, 'utf8'),
          head = JSON.parse(text.slice(0, text.indexOf('\n')));
        told += head.stories;
        red += head.failed;
        // Too few of what a story must do is a red of its own, without a seed.
        if (head.failed === 0 && /too rare|toBe|AssertionError/.test(said))
          why.set('red without a seed', [...(why.get('red without a seed') ?? []), seed]);
        if (/AssertionError/.test(said) && head.failed === 0) writeFileSync(`${log}.out`, said);
        for (const m of text.matchAll(/^seed (\d+): ([^\n]*)/gm)) {
          const w = m[2].replace(/\b[0-9a-f]{4}\b|0x[0-9a-f]+|-?\d+(\.\d+)?/g, '#').slice(0, 150);
          why.set(w, [...(why.get(w) ?? []), Number(m[1])]);
        }
      }),
    );
  }
  const line = JSON.stringify({
    name,
    told,
    red,
    minutes: Math.round((Date.now() - from) / 6000) / 10,
    why: Object.fromEntries(why),
    what: PLANTS[name]?.why,
  });
  console.log(line);
  appendFileSync(`${out}/sum.jsonl`, `${line}\n`);
}
