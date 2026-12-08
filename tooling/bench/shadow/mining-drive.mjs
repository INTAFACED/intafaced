#!/usr/bin/env node
// Draft load driver for svc-mining-pool (project-state#4572 feasibility): sends a request mix to a running service and
// prints p50/p99 per kind. Usage: node mining-drive.mjs --base http://127.0.0.1:PORT --n 2000 --concurrency 1
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The q-th quantile (0..1) of numbers, nearest rank; null for none. */
export function quantile(values, q) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))];
}

async function main() {
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const SVC = path.join(ROOT, 'services', 'svc-mining-pool');
  const req = createRequire(path.join(SVC, 'package.json'));
  const contracts = await import(pathToFileURL(req.resolve('@intafaced/contracts')).href);
  const pow = await import(pathToFileURL(path.join(SVC, 'dist', 'pow.js')).href);
  const auth = await import(
    pathToFileURL(createRequire(path.join(SVC, 'node_modules', '@intafaced', 'contracts', 'package.json')).resolve('@intafaced/auth')).href
  ).catch(() => null);

  const args = process.argv.slice(2);
  const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
  const BASE = new URL(opt('base', 'http://127.0.0.1:4023'));
  const N = Number(opt('n', '2000'));
  const CONC = Number(opt('concurrency', '1'));
  const EDGE = process.env.EDGE_PRINCIPAL_SECRET;
  const INTERNAL = process.env.INTERNAL_SERVICE_SECRET;
  const RUN = opt('run', String(Date.now()));
  const spec = {
    dimension: Number(process.env.MINING_POW_DIMENSION ?? 8),
    targetBits: Number(process.env.MINING_POW_TARGET_BITS ?? 8),
    testnet: true,
  };

  const USERS = Array.from({ length: 20 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
  const SCOPES = auth?.SCOPES ?? ['ledger:read', 'trade:write', 'admin:read'];
  function principalHeaders(user) {
    const raw = contracts.encodePrincipal({
      sub: user,
      userId: user,
      sid: '33333333-3333-4333-8333-333333333333',
      scopes: [...SCOPES],
      tier: 'full',
      mfa: true,
      expiresAt: new Date('2099-01-01T00:00:00Z'),
    });
    return {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': contracts.signPrincipalHeader(raw, EDGE, 'DE'),
      'x-intafaced-region': 'DE',
    };
  }

  const windowId = `bench-${RUN}`;
  function shareRequest(i) {
    const minerId = USERS[Math.floor(i / 10) % USERS.length];
    const workerName = `rig${i % 3}`;
    const header = pow.powHeader(windowId, minerId, workerName);
    const powNonce = pow.grindPow(spec, header, i * 4096);
    const body = JSON.stringify({ windowId, assetId: 'TEST', shares: [{ shareId: `${RUN}-${i}`, minerId, workerName, powNonce }] });
    return {
      kind: 'submitShare',
      method: 'POST',
      path: '/submitShare',
      body,
      headers: { ...contracts.serviceAuthHeadersForBody('svc-trade', INTERNAL, body), 'content-type': 'application/json' },
    };
  }
  function trpc(kind, proc, input, user) {
    const q = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
    return { kind, method: 'GET', path: `/trpc/${proc}${q}`, body: undefined, headers: principalHeaders(user) };
  }
  const KIND = opt('kind', null);
  const KIND_SLOT = { submitShare: 0, 'workers.mine': 6, 'shares.mine': 7, overview: 8, pow: 9, floor: 10 };
  function requestFor(i) {
    const user = USERS[(KIND === null ? Math.floor(i / 10) : i) % USERS.length];
    if (KIND === 'floor') return { kind: 'floor', method: 'GET', path: '/floor', body: undefined, headers: principalHeaders(user) };
    const slot = KIND === null ? i % 10 : KIND_SLOT[KIND];
    if (slot === 0) return shareRequest(i);
    switch (slot) {
      case 0:
      case 1:
      case 2:
      case 3:
      case 4:
      case 5:
        return shareRequest(i);
      case 6:
        return trpc('workers.mine', 'workers.mine', { windowMinutes: 60 }, user);
      case 7:
        return trpc('shares.mine', 'shares.mine', {}, user);
      case 8:
        return trpc('overview', 'overview', undefined, user);
      default:
        return trpc('pow', 'pow', undefined, user);
    }
  }

  const agent = new http.Agent({ keepAlive: true, maxSockets: CONC });
  function send(r) {
    return new Promise((resolve, reject) => {
      const t0 = performance.now();
      const q = http.request({ host: BASE.hostname, port: BASE.port, method: r.method, path: r.path, headers: r.headers, agent }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({ us: (performance.now() - t0) * 1000, status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }),
        );
      });
      q.on('error', reject);
      q.end(r.body);
    });
  }

  const reqs = Array.from({ length: N }, (_, i) => requestFor(i));
  for (let i = 0; i < Math.min(200, N); i += 1) await send(requestFor(N + 1000 + i)); // warm-up
  const out = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: CONC }, async () => {
      while (next < reqs.length) {
        const r = reqs[next++];
        const a = await send(r);
        out.push({ kind: r.kind, ...a });
      }
    }),
  );
  const q = quantile;
  const kinds = [...new Set(out.map((o) => o.kind)), 'ALL'];
  for (const k of kinds) {
    const v = out.filter((o) => k === 'ALL' || o.kind === k);
    const st = [...new Set(v.map((o) => o.status))].join(',');
    console.log(
      `${k.padEnd(14)} n=${String(v.length).padStart(5)} status=${st} p50=${q(
        v.map((o) => o.us),
        0.5,
      ).toFixed(0)}us p99=${q(
        v.map((o) => o.us),
        0.99,
      ).toFixed(0)}us`,
    );
  }
  if (process.env.SHOW) for (const k of kinds.slice(0, -1)) console.log(k, out.find((o) => o.kind === k).body.slice(0, 300));
  agent.destroy();
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
