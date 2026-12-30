// node .faults/run.mjs <sites.json> <out.json> <parallel> <test paths...>: plants each alone and runs the tests named
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const [sitesFile, out, parallel, ...paths] = process.argv.slice(2);
const repo = process.cwd(), app = `${repo}/apps/customer`, work = `${process.env.RUNNER_TEMP ?? '/var/tmp/fix-19352'}/work`;
mkdirSync(work, { recursive: true });
const all = [...(process.env.CLEAN ? [{ id: 'clean' }] : []), ...JSON.parse(readFileSync(sitesFile, 'utf8'))], done = [];
let clean = null;
const one = (s) => new Promise((ok) => {
  const f = `${work}/${s.id}`; if (s.file) writeFileSync(`${f}.json`, JSON.stringify(s));
  const t = Date.now();
  const p = spawn(`${app}/node_modules/.bin/vitest`, ['run', '--config', `${repo}/.faults/vitest.config.mjs`, '--reporter=json', `--outputFile=${f}.out`, ...paths], { cwd: app, env: { ...process.env, ...(s.file ? { FAULT: `${f}.json` } : {}), HIT: `${f}.hit`, DUMP: `${f}.dump` }, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = ''; p.stdout.on('data', (d) => (said += d)); p.stderr.on('data', (d) => (said += d));
  const stop = setTimeout(() => p.kill('SIGKILL'), 400_000);
  p.on('exit', (code) => {
    clearTimeout(stop);
    let failed = []; try { failed = JSON.parse(readFileSync(`${f}.out`, 'utf8')).testResults.flatMap((r) => r.status === 'failed' ? [...r.assertionResults.filter((a) => a.status === 'failed').map((a) => ({ file: r.name.split('/').pop(), title: a.title, why: a.failureMessages.join('\n').slice(0, 700) })), ...(r.message ? [{ file: r.name.split('/').pop(), title: '(file)', why: r.message.slice(0, 700) }] : [])] : []); } catch { failed = [{ title: '(no result)', why: said.slice(-900) }]; }
    const dump = (id) => { try { return JSON.parse(readFileSync(`${work}/${id}.dump`, 'utf8')); } catch { return null; } };
    const mine = dump(s.id); let seenIn = null;
    if (s.file && mine) { clean ??= dump('clean'); if (clean) { const was = new Map(clean.map(([a, b, c]) => [a + '|' + b, c])); seenIn = []; for (const [a, b, c] of mine) { const o = was.get(a + '|' + b); if (!o) { seenIn.push([a, b, 'new', '']); continue; } if (JSON.stringify(o) !== JSON.stringify(c)) { const k = c.findIndex((x, i) => x !== o[i]); seenIn.push([a, b, (o[k] ?? '').slice(0, 90), (c[k] ?? '').slice(0, 90)]); } } } }
    const r = { ...s, seen: seenIn?.length ?? null, seenIn: seenIn?.slice(0, 5), caught: code !== 0, hit: existsSync(`${f}.hit`), s: Math.round((Date.now() - t) / 100) / 10, failed };
    done.push(r); console.log(r.id, r.caught ? 'CAUGHT' : 'missed', r.hit ? 'reached' : 'NOT reached', 'differs in', r.seen, r.s, 's', s.file ? `${s.op} ${s.file.slice(9)}:${s.line}` : '', failed.slice(0, 4).map((x) => `${x.file}: ${x.title.slice(0, 50)}`).join(' | '));
    writeFileSync(out, JSON.stringify(done, null, 1)); ok();
  });
});
if (process.env.CLEAN) await one(all.shift());
const queue = [...all]; await Promise.all(Array.from({ length: Number(parallel) }, async () => { while (queue.length) await one(queue.shift()); }));
const real = done.filter((r) => r.file); console.log(`${real.filter((r) => r.caught).length} of ${real.length} caught; reached ${real.filter((r) => r.hit).length}`);
