#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');

export function quantile(values, q) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
}

export function differences(tsAnswers, rustAnswers) {
  const rust = new Map(rustAnswers.map((a) => [a.id, a]));
  const out = [];
  for (const ts of tsAnswers) {
    const rs = rust.get(ts.id);
    if (!rs) {
      out.push({ id: ts.id, field: 'missing', ts: 'answered', rust: null });
      continue;
    }
    for (const field of ['verdict', 'digest', 'recovered'])
      if ((ts[field] ?? null) !== (rs[field] ?? null)) out.push({ id: ts.id, field, ts: ts[field] ?? null, rust: rs[field] ?? null });
  }
  return out;
}

const round2 = (n) => (n === null ? null : Math.round(n * 100) / 100);

async function main() {
  const args = process.argv.slice(2);
  const opt = (name, fallback) => {
    const at = args.indexOf(`--${name}`);
    return at >= 0 ? args[at + 1] : fallback;
  };
  const file = opt('requests', null);
  if (!file) {
    console.error('usage: signer-shadow.mjs --requests <file.jsonl> [--rounds 5] [--json <report.json>]');
    process.exit(2);
  }
  const rounds = Number(opt('rounds', '5'));
  const trade = createRequire(path.join(ROOT, 'services/svc-trade/package.json'));
  const { hashTypedData, recoverAddress } = await import(pathToFileURL(trade.resolve('viem')).href);

  const requests = fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));

  async function check(r) {
    let recovered = null;
    let digest = null;
    try {
      digest = hashTypedData(r.typedData);
      if (digest.toLowerCase() === r.digest.toLowerCase())
        recovered = (await recoverAddress({ hash: digest, signature: r.signature })).toLowerCase();
    } catch {
      recovered = null;
    }
    return {
      verdict: recovered === r.signer.toLowerCase() ? 'accept' : 'signature_mismatch',
      digest: digest?.toLowerCase() ?? null,
      recovered,
    };
  }

  const tsAnswers = [];
  for (const r of requests) tsAnswers.push({ id: r.id, ...(await check(r)) });

  const record = opt('record', null);
  if (record) {
    fs.writeFileSync(record, requests.map((r, i) => JSON.stringify({ ...r, ts: tsAnswers[i] })).join('\n') + '\n');
    console.log(`recorded ${requests.length} requests with the TypeScript's answers to ${record}`);
    return;
  }

  const tsTimes = requests.map(() => []);
  for (let round = 0; round < rounds + 1; round++) {
    for (let i = 0; i < requests.length; i++) {
      const start = performance.now();
      await check(requests[i]);
      const ms = performance.now() - start;
      if (round > 0) tsTimes[i].push(ms * 1000);
    }
  }
  const tsUs = tsTimes.map((t) => quantile(t, 0.5));

  const cargo = spawnSync(
    'cargo',
    ['run', '--release', '-q', '-p', 'trade-signer', '--example', 'shadow', '--', path.resolve(file), String(rounds)],
    {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 1 << 30,
    },
  );
  if (cargo.status !== 0) {
    console.error(cargo.stderr);
    process.exit(1);
  }
  const lines = cargo.stdout
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  const timing = lines.pop().timing;
  const rustUs = timing.checkNs.map((ns) => ns / 1000);
  const diff = differences(tsAnswers, lines);

  const byGroup = (key) => {
    const groups = new Map();
    requests.forEach((r, i) => {
      const k = key(r);
      const g = groups.get(k) ?? { n: 0, ts: [], rust: [], differ: 0, accept: 0 };
      g.n++;
      g.ts.push(tsUs[i]);
      g.rust.push(rustUs[i]);
      if (tsAnswers[i].verdict === 'accept') g.accept++;
      groups.set(k, g);
    });
    for (const d of diff) {
      const r = requests.find((q) => q.id === d.id);
      const g = groups.get(key(r));
      if (g) g.differ++;
    }
    return [...groups].map(([name, g]) => ({
      name,
      n: g.n,
      tsAccepts: g.accept,
      differ: g.differ,
      tsP50us: round2(quantile(g.ts, 0.5)),
      tsP99us: round2(quantile(g.ts, 0.99)),
      rustP50us: round2(quantile(g.rust, 0.5)),
      rustP99us: round2(quantile(g.rust, 0.99)),
    }));
  };
  const differing = new Set(diff.map((d) => d.id));
  const report = {
    requests: requests.length,
    rounds,
    identical: requests.length - differing.size,
    differences: diff,
    all: {
      tsP50us: round2(quantile(tsUs, 0.5)),
      tsP99us: round2(quantile(tsUs, 0.99)),
      rustP50us: round2(quantile(rustUs, 0.5)),
      rustP99us: round2(quantile(rustUs, 0.99)),
    },
    clean: (() => {
      const ids = requests.map((r, i) => (r.fault === null ? i : -1)).filter((i) => i >= 0);
      return {
        n: ids.length,
        tsP50us: round2(
          quantile(
            ids.map((i) => tsUs[i]),
            0.5,
          ),
        ),
        tsP99us: round2(
          quantile(
            ids.map((i) => tsUs[i]),
            0.99,
          ),
        ),
        rustP50us: round2(
          quantile(
            ids.map((i) => rustUs[i]),
            0.5,
          ),
        ),
        rustP99us: round2(
          quantile(
            ids.map((i) => rustUs[i]),
            0.99,
          ),
        ),
      };
    })(),
    byFamily: byGroup((r) => r.family),
    byFault: byGroup((r) => r.fault ?? '(none)'),
  };
  const jsonOut = opt('json', null);
  if (jsonOut) fs.writeFileSync(jsonOut, `${JSON.stringify(report, null, 2)}\n`);
  const ratio = (a, b) => (a && b ? `${round2(a / b)}x` : 'n/a');
  console.log(`signer shadow: ${report.identical} of ${report.requests} requests identical (verdict, digest, recovered address)`);
  console.log(
    `all requests  TS p50 ${report.all.tsP50us} us, p99 ${report.all.tsP99us} us | Rust p50 ${report.all.rustP50us} us, p99 ${report.all.rustP99us} us | p99 ${ratio(report.all.tsP99us, report.all.rustP99us)}`,
  );
  console.log(
    `clean (${report.clean.n})  TS p50 ${report.clean.tsP50us} us, p99 ${report.clean.tsP99us} us | Rust p50 ${report.clean.rustP50us} us, p99 ${report.clean.rustP99us} us | p99 ${ratio(report.clean.tsP99us, report.clean.rustP99us)}`,
  );
  for (const g of [...report.byFamily, ...report.byFault])
    console.log(
      `  ${g.name.padEnd(24)} n ${String(g.n).padStart(5)}  TS accepts ${String(g.tsAccepts).padStart(5)}  differ ${g.differ}  TS p99 ${g.tsP99us} us  Rust p99 ${g.rustP99us} us`,
    );
  for (const d of diff.slice(0, 20)) console.log(`  differs: request ${d.id} ${d.field}: TS ${d.ts} | Rust ${d.rust}`);
  process.exit(diff.length ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
