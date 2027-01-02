#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const EVENTS = path.join(ROOT, 'packages', 'events');

const TRANSIENT = new Set(['TIMEOUT', '503', '408', 'CONNECTION_REFUSED', 'CONNECTION_CLOSED', 'CONNECTION_TIMEOUT', 'DISCONNECT']);
const RETRY_FOR_MS = 30_000;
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
        await Promise.all(modules.map((m) => ensure(jsm, m)));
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

export async function ensureLocalStreams({ url, prefix, monitorUrl } = {}) {
  if (!url) throw new Error('NATS_URL is unset');
  const { EVENT_CATALOG, busAddress, ensureStream, streamName } = await import(pathToFileURL(path.join(EVENTS, 'dist', 'index.js')).href);
  const modules = [...new Set(Object.values(EVENT_CATALOG).map((d) => d.service))].sort();
  if (modules.length === 0) throw new Error('the event catalog declares no streams; nothing was made');
  const resolvedPrefix = prefix || undefined;
  if (monitorUrl) {
    try {
      const res = await fetch(`${monitorUrl.replace(/\/$/, '')}/jsz?streams=true`, { signal: AbortSignal.timeout(1500) });
      if (res.status === 200) {
        const body = await res.json();
        const existing = new Set();
        for (const acc of body.account_details ?? []) {
          for (const st of acc.stream_detail ?? []) {
            if (st?.name) existing.add(st.name);
          }
        }
        const wanted = modules.map((m) => streamName(m, resolvedPrefix));
        if (wanted.every((name) => existing.has(name))) return modules;
      }
    } catch {}
  }
  const { connect } = createRequire(path.join(EVENTS, 'package.json'))('nats');
  await ensureAll({
    modules,
    connect: () => connect(busAddress(url)),
    ensure: (jsm, m) => ensureStream(jsm, m, resolvedPrefix),
  });
  return modules;
}

/** The same in a process of its own, which reads every file anew. */
export async function streamsAnew({ url, prefix }, file = fileURLToPath(import.meta.url)) {
  const env = { ...process.env, NATS_URL: url, NATS_STREAM_PREFIX: prefix ?? '' };
  try {
    const { stdout } = await promisify(execFile)(process.execPath, [file], { env, timeout: 60_000 });
    return stdout.trim().split(',');
  } catch (err) {
    throw new Error(`again in a new process: ${String(err.stderr || err.message).trim()}`);
  }
}

async function main() {
  const url = process.env.NATS_URL;
  if (!url) {
    console.error('ensure-streams: NATS_URL is unset');
    process.exit(2);
  }
  try {
    const modules = await ensureLocalStreams({ url, prefix: process.env.NATS_STREAM_PREFIX || undefined });
    console.log(modules.join(','));
  } catch (err) {
    console.error(`ensure-streams: ${err?.code ?? 'error'}: ${err?.message ?? err}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
