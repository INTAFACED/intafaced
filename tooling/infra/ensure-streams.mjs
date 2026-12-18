#!/usr/bin/env node
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const EVENTS = path.join(ROOT, 'packages', 'events');

export const TRANSIENT = new Set(['TIMEOUT', '503', '408', 'CONNECTION_REFUSED', 'CONNECTION_CLOSED', 'CONNECTION_TIMEOUT', 'DISCONNECT']);
export const RETRY_FOR_MS = 30_000;
const PAUSE_MS = 1_000;

export async function ensureAll({
  modules,
  connect,
  ensure,
  retryForMs = RETRY_FOR_MS,
  now = Date.now,
  pause = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  const until = now() + retryForMs;
  for (let tries = 1; ; tries++) {
    try {
      const nc = await connect();
      try {
        const jsm = await nc.jetstreamManager();
        for (const m of modules) await ensure(jsm, m);
      } finally {
        await nc.close().catch(() => {});
      }
      return tries;
    } catch (err) {
      if (!TRANSIENT.has(String(err?.code)) || now() >= until) throw err;
      console.error(`ensure-streams: try ${tries} failed (${err.code}: ${err.message}); trying again`);
      await pause(PAUSE_MS);
    }
  }
}

async function main() {
  const url = process.env.NATS_URL;
  if (!url) {
    console.error('ensure-streams: NATS_URL is unset');
    process.exit(2);
  }
  const { connect } = createRequire(path.join(EVENTS, 'package.json'))('nats');
  const { EVENT_CATALOG, ensureStream } = await import(pathToFileURL(path.join(EVENTS, 'dist', 'index.js')).href);

  const modules = [...new Set(Object.values(EVENT_CATALOG).map((d) => d.service))].sort();
  if (modules.length === 0) {
    console.error('ensure-streams: the event catalog declares no streams; nothing was made');
    process.exit(1);
  }
  const prefix = process.env.NATS_STREAM_PREFIX || undefined;
  try {
    await ensureAll({ modules, connect: () => connect({ servers: url }), ensure: (jsm, m) => ensureStream(jsm, m, prefix) });
  } catch (err) {
    console.error(`ensure-streams: ${err?.code ?? 'error'}: ${err?.message ?? err}`);
    process.exit(1);
  }
  console.log(modules.join(','));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
