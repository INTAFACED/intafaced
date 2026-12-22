// Temporary: which piece of a service's code does each of its tests run? One old set, every test on its own name. Never merged.
import { spawn, spawnSync, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync, readdirSync, chmodSync } from 'node:fs';
import { join, relative } from 'node:path';
import { cpus } from 'node:os';
const OUT = process.env.PM_OUT,
  ROOT = process.cwd(),
  HITS = '/tmp/pm-hits';
mkdirSync(OUT, { recursive: true });
const job = JSON.parse(process.env.PM_JOB);
const dirOf = (svc) => ['crates', 'services', 'packages'].map((d) => `${d}/${svc}`).find((d) => existsSync(d));
const sh = (c, o = {}) => execSync(c, { encoding: 'utf8', maxBuffer: 1 << 30, ...o });
const results = [];
const run = (cmd, args, o) =>
  new Promise((done) => {
    const c = spawn(cmd, args, o);
    let out = '';
    c.stdout?.on('data', (d) => (out += d));
    c.stderr?.on('data', (d) => (out += d));
    const t = setTimeout(() => c.kill('SIGKILL'), 180000);
    c.on('close', (code) => (clearTimeout(t), done({ code, out })));
  });
const pool = async (n, list, f) => {
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < list.length) await f(list[i++]);
    }),
  );
};

async function rust(svc, dir) {
  // Not a shell: dash drops CARGO_BIN_EXE_svc-x, whose name holds a dash.
  writeFileSync(
    '/tmp/wrap.sh',
    "#!/usr/bin/python3\nimport os,sys\nos.execvp(sys.argv[1], sys.argv[1:] + ['-C', 'instrument-coverage'])\n",
  );
  chmodSync('/tmp/wrap.sh', 0o755);
  spawnSync('rustup', ['component', 'add', 'llvm-tools'], { stdio: 'inherit' });
  const bin = `${sh('rustc --print sysroot').trim()}/lib/rustlib/x86_64-unknown-linux-gnu/bin`;
  const env = { ...process.env, RUSTC_WORKSPACE_WRAPPER: '/tmp/wrap.sh', LLVM_PROFILE_FILE: '/tmp/junk-%p.profraw' };
  const b = spawnSync('cargo', ['test', '-p', svc, '--locked', '--no-run', '--message-format=json'], {
    encoding: 'utf8',
    maxBuffer: 1 << 30,
    env,
  });
  const exes = [
    ...new Set(
      b.stdout
        .split('\n')
        .filter((l) => l.startsWith('{'))
        .map((l) => JSON.parse(l))
        .filter((m) => m.reason === 'compiler-artifact' && m.profile?.test && m.executable)
        .map((m) => m.executable),
    ),
  ];
  if (!exes.length || b.status !== 0) return { tail: b.stderr.slice(-2500) };
  const cwd = join(ROOT, dir),
    tenv = { ...env, CARGO_MANIFEST_DIR: cwd };
  const list = [];
  for (const exe of exes)
    for (const l of spawnSync(exe, ['--list', '--format', 'terse'], { cwd, env: tenv, encoding: 'utf8', maxBuffer: 1 << 28 }).stdout.split(
      '\n',
    ))
      if (l.endsWith(': test')) list.push({ exe, name: l.slice(0, -6) });
  const src = readdirSync(join(cwd, 'src'), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && f.name.endsWith('.rs'))
    .map((f) => join(f.parentPath, f.name));
  mkdirSync('/tmp/prof', { recursive: true });
  const points = new Map(),
    failed = [];
  let n = 0;
  const work = async (t) => {
    const i = list.indexOf(t),
      raw = `/tmp/prof/${i}`;
    const r = await run(t.exe, ['--exact', t.name, '--test-threads=1'], { cwd, env: { ...tenv, LLVM_PROFILE_FILE: `${raw}-%p.profraw` } });
    if (r.code !== 0) failed.push(t.name);
    const raws = readdirSync('/tmp/prof')
      .filter((f) => f.startsWith(`${i}-`))
      .map((f) => `/tmp/prof/${f}`);
    if (!raws.length) return;
    await run(`${bin}/llvm-profdata`, ['merge', '-sparse', '-o', `${raw}.profdata`, ...raws], {});
    const x = await run(
      `${bin}/llvm-cov`,
      ['export', '--format=text', '--skip-functions', `--instr-profile=${raw}.profdata`, t.exe, ...src],
      {
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    );
    for (const f of raws) rmSync(f, { force: true });
    rmSync(`${raw}.profdata`, { force: true });
    try {
      for (const f of JSON.parse(x.out).data[0].files)
        for (const [line, col, count, has, entry, gap] of f.segments)
          if (has && entry && !gap) {
            const k = `${relative(ROOT, f.filename)}:${line}:${col}`;
            let s = points.get(k);
            if (!s) points.set(k, (s = new Set()));
            if (count > 0) s.add(i);
          }
    } catch (e) {
      failed.push(`${t.name} (no coverage: ${String(e).slice(0, 80)})`);
    }
    if (++n % 200 === 0) console.log(new Date().toISOString(), n, 'of', list.length);
  };
  await pool(cpus().length, list, work);
  return { tests: list.map((t) => t.name), points, failed };
}

function plantTs(dir) {
  const { parseSync } = createRequire(join(ROOT, 'package.json'))('oxc-parser');
  const files = sh(`git ls-files ${dir}/src`)
    .trim()
    .split('\n')
    .filter((f) => /\.tsx?$/.test(f) && !/\.(test|spec)\.|\.d\.ts$|(^|\/)(test|tests|testing|__tests__|fixtures)\//.test(f));
  let n = 0;
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    let ast;
    try {
      ast = parseSync(file, text).program;
    } catch {
      continue;
    }
    const lines = [0];
    for (let i = 0; i < text.length; i++) if (text[i] === '\n') lines.push(i + 1);
    const at = (o) => {
      let a = 0,
        b = lines.length - 1;
      while (a < b) {
        const m = (a + b + 1) >> 1;
        if (lines[m] <= o) a = m;
        else b = m - 1;
      }
      return `${a + 1}:${o - lines[a] + 1}`;
    };
    const ins = [];
    const hit = (o) => (n++, `globalThis.__pm?.(${JSON.stringify(`${file}:${at(o)}`)})`);
    const wrap = (e) => {
      ins.push([e.start, 1, `(${hit(e.start)}, `], [e.end, 0, ')']);
    };
    const block = (s) => {
      if (!s) return;
      if (s.type === 'BlockStatement') {
        const d = s.body.filter((x) => x.directive).pop();
        ins.push([d ? d.end : s.start + 1, 1, `;${hit(s.start)};`]);
      } else if (s.type !== 'EmptyStatement') ins.push([s.start, 1, `{ ${hit(s.start)}; `], [s.end, 0, ' }']);
    };
    const walk = (x) => {
      if (!x || typeof x !== 'object') return;
      if (Array.isArray(x)) return x.forEach(walk);
      const t = x.type;
      if (
        typeof t === 'string' &&
        t.startsWith('TS') &&
        !/^TS(As|Satisfies|NonNull|Export|Module|Instantiation|Parameter|Enum|Type)/.test(t)
      )
        return;
      if (t === 'TSTypeAnnotation' || t === 'TSTypeAliasDeclaration') return;
      if (x.declare) return;
      if ((t === 'FunctionDeclaration' || t === 'FunctionExpression') && x.body?.type === 'BlockStatement') block(x.body);
      else if ((t === 'FunctionDeclaration' || t === 'FunctionExpression') && x.body?.type === 'FunctionBody')
        block({ ...x.body, type: 'BlockStatement' });
      else if (t === 'ArrowFunctionExpression') {
        if (x.expression) wrap(x.body.type === 'FunctionBody' ? x.body.body[0].expression : x.body);
        else block({ ...x.body, type: 'BlockStatement' });
      } else if (t === 'IfStatement') {
        block(x.consequent);
        if (x.alternate && x.alternate.type !== 'IfStatement') block(x.alternate);
      } else if (/^(For|ForIn|ForOf|While|DoWhile)Statement$/.test(t)) block(x.body);
      else if (t === 'CatchClause') block(x.body);
      else if (t === 'SwitchCase' && x.consequent.length) ins.push([x.consequent[0].start, 1, `${hit(x.start)}; `]);
      else if (t === 'ConditionalExpression') {
        wrap(x.consequent);
        wrap(x.alternate);
      } else if (t === 'LogicalExpression') wrap(x.right);
      for (const k of Object.keys(x))
        if (k !== 'type' && k !== 'typeAnnotation' && k !== 'returnType' && k !== 'typeArguments' && k !== 'typeParameters') walk(x[k]);
    };
    walk(ast.body);
    // At one spot: ends before starts; of two starts the outer one (planted first) goes first; of two ends the inner one first.
    const order = ins.map((v, i) => [...v, i]).sort((a, b) => a[0] - b[0] || a[1] - b[1] || (a[1] ? a[3] - b[3] : b[3] - a[3]));
    let out = '',
      last = 0;
    for (const [o, , s] of order) {
      out += text.slice(last, o) + s;
      last = o;
    }
    out += text.slice(last);
    const head = out.startsWith('#!') ? out.indexOf('\n') + 1 : 0;
    writeFileSync(file, out.slice(0, head) + DEF + out.slice(head));
    if (parseSync(file, readFileSync(file, 'utf8')).errors.length) {
      console.log('PMSKIP does not parse after planting:', file, parseSync(file, readFileSync(file, 'utf8')).errors[0]?.message);
      writeFileSync(file, text);
    }
  }
  return n;
}
const DEF = `;(globalThis as any).__pm ??= (() => { const fs = (process as any).getBuiltinModule('node:fs'); const f = '${HITS}/' + process.pid + '-' + Math.random().toString(36).slice(2) + '.txt'; const seen = new Set<string>(); const names = new Map<string, number>(); return (id: string) => { const w = (globalThis as any).__vitest_worker__; let c = w?.current; const t = (w?.filepath ?? '') + '|' + (c?.id ?? ''); const k = id + t; if (seen.has(k)) return; seen.add(k); let i = names.get(t); let s = ''; if (i === undefined) { i = names.size; names.set(t, i); let n = ''; while (c && c.name !== undefined && c.type) { n = c.name + (n ? ' > ' + n : ''); c = c.suite; } s = 'T\\t' + i + '\\t' + (w?.filepath ?? '') + '\\t' + n.replace(/[\\t\\n]/g, ' ') + '\\n'; } try { fs.appendFileSync(f, s + id + '\\t' + i + '\\n'); } catch {} }; })();`;
function ts(svc, dir) {
  const planted = plantTs(dir);
  rmSync(HITS, { recursive: true, force: true });
  mkdirSync(HITS, { recursive: true });
  const out = join(OUT, 'v.json');
  rmSync(out, { force: true });
  const r = spawnSync('pnpm', ['exec', 'vitest', 'run', '--reporter=json', `--outputFile=${out}`], {
    cwd: join(ROOT, dir),
    encoding: 'utf8',
    maxBuffer: 1 << 29,
  });
  if (!existsSync(out)) return { tail: (r.stdout + r.stderr).slice(-2500) };
  const j = JSON.parse(readFileSync(out, 'utf8')),
    failed = [];
  for (const f of j.testResults) {
    if (f.status !== 'passed' && !f.assertionResults.length)
      failed.push(`${relative(join(ROOT, dir), f.name)}: ${String(f.message).slice(0, 300)}`);
    for (const a of f.assertionResults)
      if (a.status === 'failed')
        failed.push(`${relative(join(ROOT, dir), f.name)}\t${a.fullName}: ${String(a.failureMessages?.[0]).slice(0, 200)}`);
  }
  const tests = [],
    ids = new Map(),
    points = new Map();
  for (const f of readdirSync(HITS)) {
    const mine = new Map();
    for (const l of readFileSync(join(HITS, f), 'utf8').split('\n')) {
      if (!l) continue;
      const p = l.split('\t');
      if (p[0] === 'T') {
        const name = relative(join(ROOT, dir), p[2]) + '\t' + p[3];
        if (!ids.has(name)) ids.set(name, tests.push(name) - 1);
        mine.set(p[1], ids.get(name));
      } else {
        let s = points.get(p[0]);
        if (!s) points.set(p[0], (s = new Set()));
        s.add(mine.get(p[1]));
      }
    }
  }
  return { tests, points, failed, planted, files: j.testResults.length };
}
for (const item of job.items) {
  const dir = dirOf(item.svc);
  if (!dir) {
    results.push({ svc: item.svc, set: job.set, error: 'gone' });
    continue;
  }
  const t = Date.now();
  const r = dir.startsWith('crates/') ? await rust(item.svc, dir) : ts(item.svc, dir);
  const o = {
    svc: item.svc,
    set: job.set,
    ref: job.ref,
    sec: Math.round((Date.now() - t) / 1000),
    planted: r.planted,
    total: r.tests?.length,
    failed: r.failed,
    tail: r.tail,
  };
  console.log('PMRESULT ' + JSON.stringify({ ...o, failed: r.failed?.length, some: r.failed?.slice(0, 5), points: r.points?.size }));
  results.push({ ...o, tests: r.tests, points: r.points && Object.fromEntries([...r.points].map(([k, v]) => [k, [...v]])) });
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results));
  spawnSync('git', ['checkout', '--', dir]);
}
