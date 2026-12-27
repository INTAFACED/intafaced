#!/usr/bin/env node
/**
 * Single-V8-isolate host for INTAFACED's local test stack and beta.
 *
 * Runs the stack's TypeScript services and JS helper servers inside one Node.js
 * process so shared packages (fastify, zod, viem, postgres, nats, @intafaced/*)
 * are parsed and JIT-compiled once instead of 20+ times.
 *
 * Isolation guarantees:
 *  - Every hosted unit runs inside its own AsyncLocalStorage context with an
 *    isolated `process.env` object (both boot-time and post-startup reads).
 *  - Per-service ESM cache-busting (`?svc=<name>&gen=<N>`) reloads only
 *    `services/svc-<name>/dist/*` on restart while keeping `packages/*` and
 *    `node_modules/*` shared. In a one-file version (one-file.mjs) the files
 *    that hold a service's own code are the ones that load again.
 *  - Per-service `SIGTERM`/`SIGINT`/`beforeExit`, `process.exit`, timers,
 *    `net.Server` instances, and stdout/stderr logs (`STATE/logs/<name>.log`)
 *    are tracked and cleaned up independently per hosted unit.
 *  - All hosted service environments are passed in this process's OS `environ`
 *    at spawn time (`encodeHostSpawnEnv`) so `beta-host.mjs`'s `fundsCheck`
 *    audits every address via `/proc/<pid>/environ` and `/proc/<pid>/fd`.
 *
 * Never used in production deployments (each service keeps its standalone
 * `dist/index.js` entrypoint and its own DB role / boundary).
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { errorMonitor } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import { registerHooks } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import util from 'node:util';
import v8 from 'node:v8';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readKernelStart } from './local-test-state.mjs';
import { ownAddresses } from './one-file.mjs';

export const HOST_SCRIPT = fileURLToPath(import.meta.url);
const REPO = path.resolve(path.dirname(HOST_SCRIPT), '..', '..');

export const hostSocketPath = (stateDir) => path.join(stateDir, 'run', 'host.sock');
/** Where a host answers that loads beside the one in charge. Its own name: a socket's first path is unlinked when it closes. */
export const besideSocketPath = (stateDir, pid) => path.join(stateDir, 'run', `host-${pid}.sock`);
export const hostArgv = (stateDir, execPath = process.execPath) => [execPath, HOST_SCRIPT, stateDir];

export function isHostArgv(argv, repo, stateDir) {
  return (
    Array.isArray(argv) &&
    argv.length === 3 &&
    argv[1] === path.join(repo, 'tooling', 'scripts', 'local-test-host.mjs') &&
    argv[2] === stateDir
  );
}

const HELPER_FILES = {
  invitation: './local-test-site.mjs',
  apex: './local-test-site.mjs',
  'rail-statements': './local-test-rail-statements.mjs',
  'test-wallet-provider': './local-test-wallet-provider.mjs',
  'test-venue': './local-test-venue.mjs',
  'test-venue-b': './local-test-venue.mjs',
  chain: './local-test-chain.mjs',
};

const URL_RE = /\b[a-z][a-z0-9+.-]*:\/\//i;

/** Extracts all URL-bearing values from an env map so host spawn checks can prove `/proc/<pid>/environ` covers them. */
export function extractUrlValues(env) {
  const urls = new Set();
  for (const val of Object.values(env ?? {})) {
    const text = String(val ?? '');
    if (URL_RE.test(text)) urls.add(text);
  }
  return urls;
}

/** The addresses inside such values: one can stand alone, or in a longer text beside others. */
export const addressesIn = (values) => [...values].flatMap((text) => String(text).match(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'\\]+/gi) ?? []);

/**
 * Encodes all planned hosted service environments into the host's OS `execve()` environment
 * so `/proc/<hostPid>/environ` retains every address for `beta-host.mjs`'s `fundsCheck`.
 * Identical values across services are deduplicated once under `INTAFACED_HOST_SHARED__<KEY>`.
 */
export function encodeHostSpawnEnv(baseEnv, plannedUnits) {
  const out = { ...baseEnv };
  const byKey = new Map();
  for (const { name, env } of plannedUnits) {
    for (const [key, raw] of Object.entries(env ?? {})) {
      if (raw === undefined) continue;
      const val = String(raw);
      if (key in baseEnv && String(baseEnv[key]) === val) continue;
      const list = byKey.get(key) ?? [];
      list.push([name, val]);
      byKey.set(key, list);
    }
  }
  for (const [key, entries] of byKey) {
    const distinct = new Set(entries.map(([, val]) => val));
    if (entries.length > 1 && distinct.size === 1) {
      out[`INTAFACED_HOST_SHARED__${key}`] = entries[0][1];
    } else {
      for (const [name, val] of entries) {
        const tag = name.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
        out[`INTAFACED_HOST_ENV__${tag}__${key}`] = val;
      }
    }
  }
  return out;
}

/** Sends a JSON request over the host's mode-0600 Unix domain control socket. */
export function hostRequest(socketPath, method, pathname, body = null, timeoutMs = 60_000) {
  return new Promise((resolve, reject) => {
    const raw = body === null ? null : JSON.stringify(body);
    const req = http.request(
      {
        socketPath,
        // A connection of its own. A kept one is lost when the host loads services for longer than its 5 s keep-alive: it then
        // hangs up before it reads the request waiting there (#17458).
        agent: false,
        method,
        path: pathname,
        headers: raw === null ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(raw) },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          try {
            resolve({ status: res.statusCode ?? 0, body: JSON.parse(text) });
          } catch {
            resolve({ status: res.statusCode ?? 0, body: { ok: false, error: text.slice(0, 400) } });
          }
        });
      },
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`host control request ${method} ${pathname} timed out`)));
    req.on('error', reject);
    if (raw !== null) req.write(raw);
    req.end();
  });
}

class HostedServiceExit extends Error {
  constructor(code) {
    super(`hosted service exited with code ${code}`);
    this.name = 'HostedServiceExit';
    this.code = code;
  }
}

function createLogSink(logPath) {
  let fd = null;
  let ino = null;
  let lastStat = 0;

  const ensureFd = () => {
    const now = Date.now();
    if (fd !== null && now - lastStat < 1000) return fd;
    lastStat = now;
    try {
      const st = fs.statSync(logPath);
      if (fd !== null && st.ino === ino) return fd;
    } catch {
      // File rotated away or removed — reopen below.
    }
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
      fd = null;
      ino = null;
    }
    fs.mkdirSync(path.dirname(logPath), { recursive: true, mode: 0o700 });
    fd = fs.openSync(logPath, 'a', 0o600);
    try {
      ino = fs.fstatSync(fd).ino;
    } catch {
      ino = null;
    }
    return fd;
  };

  return {
    write(chunk, encoding) {
      try {
        const target = ensureFd();
        if (Buffer.isBuffer(chunk)) fs.writeSync(target, chunk);
        else fs.writeSync(target, String(chunk), undefined, typeof encoding === 'string' ? encoding : 'utf8');
      } catch {}
    },
    close() {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {}
        fd = null;
        ino = null;
      }
    },
  };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 8 * 1024 * 1024) {
        reject(new Error('request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function runHost(stateDir) {
  // A new version loads in a host beside the one that serves, and takes its place only once that one is gone (`/enter`).
  let sockPath = process.env.STACK_HOST_BESIDE ? besideSocketPath(stateDir, process.pid) : hostSocketPath(stateDir);
  delete process.env.STACK_HOST_BESIDE;
  const logsDir = path.join(stateDir, 'logs');
  const hostStartedAt = new Date().toISOString();
  const hostKernelStart = readKernelStart(process.pid) ?? undefined;
  const hostBaseEnv = { ...process.env };
  const bootUrlValues = [...extractUrlValues(hostBaseEnv)];
  const svcAls = new AsyncLocalStorage();

  // Save real OS process methods BEFORE installing per-service interceptors.
  const realProcessOn = process.on.bind(process);
  const realProcessOnce = process.once.bind(process);
  const realProcessOff = process.off.bind(process);
  const realProcessAddListener = process.addListener.bind(process);
  const realProcessRemoveListener = process.removeListener.bind(process);
  const realProcessPrependListener = process.prependListener.bind(process);
  const realProcessPrependOnceListener = process.prependOnceListener.bind(process);
  const realProcessExit = process.exit.bind(process);
  const realStdoutWrite = process.stdout.write.bind(process.stdout);
  const realStderrWrite = process.stderr.write.bind(process.stderr);
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const realListen = net.Server.prototype.listen;

  const hostLog = (msg) => realStderrWrite(`[local-test-host ${new Date().toISOString()}] ${msg}\n`);

  // 1. ALS-backed process.env isolation.
  Object.defineProperty(process, 'env', {
    configurable: true,
    enumerable: true,
    get() {
      return svcAls.getStore()?.env ?? hostBaseEnv;
    },
    set(val) {
      const store = svcAls.getStore();
      if (store) store.env = val;
    },
  });

  // 2. ALS-routed stdout & stderr to per-service log files.
  const wrapWrite = (realWrite) =>
    function wrappedWrite(chunk, encoding, callback) {
      const store = svcAls.getStore();
      if (!store) return realWrite(chunk, encoding, callback);
      const enc = typeof encoding === 'string' ? encoding : undefined;
      const cb = typeof encoding === 'function' ? encoding : callback;
      store.logSink.write(chunk, enc);
      if (typeof cb === 'function') process.nextTick(cb);
      return true;
    };
  process.stdout.write = wrapWrite(realStdoutWrite);
  process.stderr.write = wrapWrite(realStderrWrite);

  // 3. Per-service signal and exit interception.
  const CAPTURED_EVENTS = new Set(['SIGTERM', 'SIGINT', 'beforeExit']);
  const interceptListener = (realFn, { once = false, prepend = false } = {}) =>
    function wrappedListener(event, listener) {
      const store = svcAls.getStore();
      if (!store || !CAPTURED_EVENTS.has(event) || typeof listener !== 'function') {
        return realFn(event, listener);
      }
      const list = store.signals[event];
      const entry = { fn: listener, once };
      if (prepend) list.unshift(entry);
      else list.push(entry);
      return process;
    };
  const interceptRemove = (realFn) =>
    function wrappedRemove(event, listener) {
      const store = svcAls.getStore();
      if (!store || !CAPTURED_EVENTS.has(event)) return realFn(event, listener);
      const list = store.signals[event];
      const idx = list.findIndex((e) => e.fn === listener);
      if (idx >= 0) list.splice(idx, 1);
      return process;
    };

  process.on = interceptListener(realProcessOn);
  process.addListener = interceptListener(realProcessAddListener);
  process.once = interceptListener(realProcessOnce, { once: true });
  process.prependListener = interceptListener(realProcessPrependListener, { prepend: true });
  process.prependOnceListener = interceptListener(realProcessPrependOnceListener, { once: true, prepend: true });
  process.off = interceptRemove(realProcessOff);
  process.removeListener = interceptRemove(realProcessRemoveListener);

  process.exit = (code = 0) => {
    const store = svcAls.getStore();
    if (!store) return realProcessExit(code);
    store.exited = true;
    store.exitResolve(code ?? 0);
    throw new HostedServiceExit(code ?? 0);
  };

  // Swallow our own HostedServiceExit sentinel from detached async shutdown callbacks.
  realProcessOn('uncaughtException', (err) => {
    if (err instanceof HostedServiceExit) return;
    hostLog(`uncaughtException: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
  });
  realProcessOn('unhandledRejection', (reason) => {
    if (reason instanceof HostedServiceExit) return;
    hostLog(`unhandledRejection: ${reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)}`);
  });

  // 4. Per-service timer tracking (clears any un-cleared .unref() intervals on unit stop).
  const wrappedSetInterval = (fn, delay, ...args) => {
    const store = svcAls.getStore();
    const handle = realSetInterval(fn, delay, ...args);
    if (store) store.intervals.add(handle);
    return handle;
  };
  const wrappedClearInterval = (handle) => {
    const store = svcAls.getStore();
    if (store) store.intervals.delete(handle);
    return realClearInterval(handle);
  };
  const wrappedSetTimeout = (fn, delay, ...args) => {
    const store = svcAls.getStore();
    if (!store) return realSetTimeout(fn, delay, ...args);
    let handle;
    handle = realSetTimeout(
      (...cbArgs) => {
        store.timeouts.delete(handle);
        if (typeof fn === 'function') fn(...cbArgs);
      },
      delay,
      ...args,
    );
    store.timeouts.add(handle);
    return handle;
  };
  if (util.promisify.custom in realSetTimeout) {
    wrappedSetTimeout[util.promisify.custom] = realSetTimeout[util.promisify.custom];
  }
  const wrappedClearTimeout = (handle) => {
    const store = svcAls.getStore();
    if (store) store.timeouts.delete(handle);
    return realClearTimeout(handle);
  };
  globalThis.setInterval = wrappedSetInterval;
  globalThis.clearInterval = wrappedClearInterval;
  globalThis.setTimeout = wrappedSetTimeout;
  globalThis.clearTimeout = wrappedClearTimeout;

  // `fetch` keeps one set of connections for the whole process. Were its timers a service's own, stopping that service left its idle
  // connections open until the other side cut them, and a request sent at that moment was lost: a sign-in got a 502 (#17388).
  const realFetch = globalThis.fetch;
  globalThis.fetch = (...args) => svcAls.run(undefined, () => realFetch(...args));

  // 5. Track every net.Server / http.Server opened inside a hosted service.
  const openSockets = new WeakMap();
  net.Server.prototype.listen = function trackedListen(...args) {
    const store = svcAls.getStore();
    if (store) {
      store.servers.add(this);
      this.once('close', () => store.servers.delete(this));
      if (!openSockets.has(this)) {
        const sockets = new Set();
        openSockets.set(this, sockets);
        // On its own, a service ends when its port is taken. Here the host lives on, and its start was never answered (#19268).
        this.on(errorMonitor, (err) => {
          if (this.listenerCount('error') === 0) store.failStart(err);
        });
        this.on('connection', (socket) => {
          sockets.add(socket);
          socket.once('close', () => sockets.delete(socket));
        });
      }
    }
    return realListen.apply(this, args);
  };

  // 6. Per-service ESM cache-busting for `<repo>/services/svc-<name>/dist/*` only, or what holds it in a one-file version.
  const ownInOneFile = new Map();
  const servicePrefixes = new Map();
  const prefixFor = (name) => {
    if (!servicePrefixes.has(name)) {
      servicePrefixes.set(name, `${pathToFileURL(path.join(REPO, 'services', `svc-${name}`, 'dist')).href}/`);
    }
    return servicePrefixes.get(name);
  };
  /** Entries that load without running: their imports are done, their own first line waits until the unit is let in. */
  const held = new Map();
  const HOLD = 'intafacedHostHold';
  globalThis[HOLD] = (url) => {
    const { reached, letIn } = held.get(url);
    held.delete(url);
    reached();
    return letIn;
  };
  registerHooks({
    load(url, context, nextLoad) {
      const loaded = nextLoad(url, context);
      return held.has(url) ? { ...loaded, source: `await globalThis.${HOLD}(import.meta.url);${loaded.source}` } : loaded;
    },
    resolve(specifier, context, nextResolve) {
      const res = nextResolve(specifier, context);
      const parent = context.parentURL;
      if (!parent || !res?.url || res.url.includes('?')) return res;
      const qAt = parent.indexOf('?svc=');
      if (qAt < 0) return res;
      const query = parent.slice(qAt);
      const match = /^\?svc=([^&]+)&gen=\d+$/.exec(query);
      if (!match) return res;
      const svc = decodeURIComponent(match[1]);
      if (res.url.startsWith(prefixFor(svc)) || ownInOneFile.get(svc)?.has(res.url)) {
        return { ...res, url: `${res.url}${query}` };
      }
      return res;
    },
  });

  // Track live hosted units in insertion order.
  const units = new Map();
  let genCounter = 0;
  let otelOwner = null;
  let shuttingDown = false;
  let runGc = null;
  try {
    v8.setFlagsFromString('--expose_gc');
    const fn = vm.runInNewContext('typeof gc === "function" ? gc : null');
    if (typeof fn === 'function') runGc = fn;
  } catch {}
  let idleGcTimer = null;
  let settledGcTimer = null;
  const compactHeap = (passes = 1) => {
    if (!runGc || shuttingDown) return;
    try {
      for (let i = 0; i < passes; i++) runGc();
    } catch {}
  };
  const scheduleIdleGc = () => {
    if (!runGc || shuttingDown) return;
    if (idleGcTimer) realClearTimeout(idleGcTimer);
    idleGcTimer = realSetTimeout(() => {
      idleGcTimer = null;
      compactHeap(1);
    }, 2_000);
    idleGcTimer.unref?.();
    if (settledGcTimer) realClearTimeout(settledGcTimer);
    settledGcTimer = realSetTimeout(() => {
      settledGcTimer = null;
      compactHeap(2);
    }, 10_000);
    settledGcTimer.unref?.();
  };

  const helperModules = new Map();
  const loadHelperModule = (specifier) => {
    let pending = helperModules.get(specifier);
    if (!pending) {
      pending = import(specifier).catch((err) => {
        helperModules.delete(specifier);
        throw err;
      });
      helperModules.set(specifier, pending);
    }
    return pending;
  };

  function closeServer(server) {
    return new Promise((resolve) => {
      if (!server.listening) return resolve();
      try {
        server.closeAllConnections?.();
      } catch {}
      server.close(() => resolve());
      // `closeAllConnections` leaves upgraded ones: a single open desk's WebSocket kept the old host alive until it was killed (#17363).
      for (const socket of openSockets.get(server) ?? []) socket.destroy();
    });
  }

  /** A helper has started only once its port is its own: unanswered, a busy port left somebody else's server counted as ours (#17363). */
  function listening(server) {
    if (server.listening) return Promise.resolve(server);
    return new Promise((resolve, reject) => {
      server.once('listening', () => resolve(server));
      server.once('error', reject);
    });
  }

  async function stopUnit(name) {
    const ctx = units.get(name);
    if (!ctx) return 'not running';
    units.delete(name);
    ctx.stopping = true;

    const invokeHandlers = async (event) => {
      const list = ctx.signals[event].splice(0);
      for (const { fn } of list) {
        try {
          await svcAls.run(ctx, () => fn());
        } catch (err) {
          if (!(err instanceof HostedServiceExit)) {
            ctx.logSink.write(`host: ${name} ${event} handler error: ${err instanceof Error ? err.message : String(err)}\n`);
          }
        }
      }
    };

    try {
      if (ctx.customClose) {
        await svcAls.run(ctx, () => ctx.customClose());
      } else if (ctx.signals.SIGTERM.length > 0 || ctx.signals.SIGINT.length > 0) {
        // Drop idle keep-alive sockets before SIGTERM so Fastify app.close() does not stall for Node's 5s keepAliveTimeout while active requests finish.
        for (const server of ctx.servers) {
          try {
            server.closeIdleConnections?.();
          } catch {}
        }
        const sig = ctx.signals.SIGTERM.length > 0 ? 'SIGTERM' : 'SIGINT';
        void invokeHandlers(sig);
        await Promise.race([ctx.exitPromise, new Promise((resolve) => realSetTimeout(resolve, 8_000))]);
      }
      await invokeHandlers('beforeExit');
    } finally {
      for (const h of ctx.intervals) realClearInterval(h);
      ctx.intervals.clear();
      for (const h of ctx.timeouts) realClearTimeout(h);
      ctx.timeouts.clear();
      const openServers = [...ctx.servers];
      ctx.servers.clear();
      await Promise.all(openServers.map(closeServer));
      ctx.logSink.close();
      if (otelOwner === name) otelOwner = null;
    }
    scheduleIdleGc();
    return 'stopped';
  }

  function newUnit(name, env) {
    let exitResolve;
    const exitPromise = new Promise((resolve) => {
      exitResolve = resolve;
    });
    let failStart;
    const startFailed = new Promise((_, reject) => {
      failStart = reject;
    });
    startFailed.catch(() => {});
    return {
      name,
      gen: ++genCounter,
      env: { ...env },
      logSink: createLogSink(path.join(logsDir, `${name}.log`)),
      signals: { SIGTERM: [], SIGINT: [], beforeExit: [] },
      intervals: new Set(),
      timeouts: new Set(),
      servers: new Set(),
      customClose: null,
      stopping: false,
      exited: false,
      exitPromise,
      exitResolve,
      startFailed,
      failStart,
    };
  }
  const entryUrl = (ctx, entry) => {
    ownInOneFile.set(ctx.name, ownAddresses(entry));
    return `${pathToFileURL(entry).href}?svc=${encodeURIComponent(ctx.name)}&gen=${ctx.gen}`;
  };

  /** What `loadUnit` makes ready for `startUnit`: loaded, or still loading, and not running. */
  const waiting = new Map();

  /** Loads all that a unit imports, so that letting it in later costs only its own start. */
  async function loadUnit({ name, kind = 'service', entry, env = {} }) {
    if (!name || typeof name !== 'string') throw new Error('name is required');
    if (kind === 'helper') {
      if (HELPER_FILES[name]) await loadHelperModule(HELPER_FILES[name]);
      return { ok: true };
    }
    const ctx = newUnit(name, env),
      url = entryUrl(ctx, entry);
    let open;
    const letIn = new Promise((resolve) => {
      open = resolve;
    });
    const reached = new Promise((resolve) => held.set(url, { reached: resolve, letIn }));
    const ran = svcAls.run(ctx, () => import(url));
    ran.catch(() => {});
    const loaded = Promise.race([reached, ran]).then(() => ({ ctx, open, ran, asked: { entry, env } }));
    waiting.set(name, loaded);
    try {
      await loaded;
    } catch (err) {
      waiting.delete(name);
      held.delete(url);
      ctx.logSink.write(`host: ${name} failed to load: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
      ctx.logSink.close();
      throw err;
    }
    return { ok: true };
  }

  async function startUnit({ name, kind = 'service', entry, env = {}, helperArgs = {} }) {
    if (!name || typeof name !== 'string') throw new Error('name is required');
    if (env.OTEL_ENABLED === 'true') {
      if (otelOwner && otelOwner !== name) {
        throw new Error(`OTEL_ENABLED=true already owned by ${otelOwner}; cannot enable for ${name} in shared host`);
      }
      otelOwner = name;
    }
    if (units.has(name)) await stopUnit(name);

    const ahead = await waiting.get(name)?.catch(() => undefined);
    waiting.delete(name);
    // Its files may have looked at their settings while they loaded, so it is let in only with the very same ones.
    const loaded = ahead && util.isDeepStrictEqual(ahead.asked, { entry, env }) ? ahead : undefined;
    const ctx = loaded?.ctx ?? newUnit(name, env);
    ctx.env = { ...env };
    units.set(name, ctx);

    try {
      if (kind === 'service') {
        loaded?.open();
        await Promise.race([loaded?.ran ?? svcAls.run(ctx, () => import(entryUrl(ctx, entry))), ctx.startFailed]);
      } else if (kind === 'helper') {
        await svcAls.run(ctx, async () => {
          if (name === 'invitation' || name === 'apex') {
            const site = await loadHelperModule(HELPER_FILES[name]);
            const server = await listening(site.serveCustomer(helperArgs.port, site.SITES[name]));
            ctx.customClose = () => closeServer(server);
          } else if (name === 'rail-statements') {
            const rail = await loadHelperModule(HELPER_FILES[name]);
            const server = await listening(rail.serveRailStatements(helperArgs));
            ctx.customClose = () => closeServer(server);
          } else if (name === 'test-wallet-provider') {
            const wallet = await loadHelperModule(HELPER_FILES[name]);
            const started = await wallet.serveTestWalletProvider(helperArgs);
            ctx.customClose = () => closeServer(started.server);
          } else if (name === 'test-venue' || name === 'test-venue-b') {
            const venue = await loadHelperModule(HELPER_FILES[name]);
            const started = await venue.serveTestVenue(helperArgs);
            ctx.customClose = async () => {
              if (typeof started.close === 'function') await started.close();
              else if (started.server) await closeServer(started.server);
            };
          } else if (name === 'chain') {
            const chain = await loadHelperModule(HELPER_FILES[name]);
            const started = await chain.serveChain(env);
            ctx.customClose = () => started.close();
          } else {
            throw new Error(`unknown helper unit: ${name}`);
          }
        });
      } else {
        throw new Error(`unknown unit kind: ${kind}`);
      }
      if (ctx.exited) throw new Error(`${name} exited during startup`);
      scheduleIdleGc();
      return {
        ok: true,
        pid: process.pid,
        argv: hostArgv(stateDir),
        startedAt: hostStartedAt,
        kernelStart: hostKernelStart,
      };
    } catch (err) {
      const msg = err instanceof Error ? (err.stack ?? err.message) : String(err);
      ctx.logSink.write(`host: ${name} failed to start: ${msg}\n`);
      await stopUnit(name);
      throw err;
    }
  }

  let controlServer;
  async function shutdownHost() {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      // Drain edge first so in-flight requests finish before upstreams close.
      if (units.has('edge')) await stopUnit('edge');
      const remaining = [...units.keys()].reverse();
      await Promise.all(remaining.map((name) => stopUnit(name)));
    } finally {
      if (controlServer) await closeServer(controlServer);
      try {
        fs.rmSync(sockPath, { force: true });
      } catch {}
      realProcessExit(0);
    }
  }

  realProcessOn('SIGTERM', () => void shutdownHost());
  realProcessOn('SIGINT', () => void shutdownHost());

  fs.mkdirSync(path.dirname(sockPath), { recursive: true, mode: 0o700 });
  try {
    fs.rmSync(sockPath, { force: true });
  } catch {}

  controlServer = http.createServer(async (req, res) => {
    const send = (status, payload) => {
      const body = JSON.stringify(payload);
      res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
      res.end(body);
    };
    try {
      const url = new URL(req.url ?? '/', 'http://host.local');
      if (req.method === 'GET' && url.pathname === '/health') {
        return send(200, {
          ok: true,
          pid: process.pid,
          argv: hostArgv(stateDir),
          startedAt: hostStartedAt,
          kernelStart: hostKernelStart,
          units: [...units.keys()],
          bootUrlValues,
          memory: process.memoryUsage(),
        });
      }
      if (req.method === 'POST' && url.pathname === '/load') {
        return send(200, await loadUnit(await readJsonBody(req)));
      }
      if (req.method === 'POST' && url.pathname === '/enter') {
        fs.renameSync(sockPath, hostSocketPath(stateDir));
        sockPath = hostSocketPath(stateDir);
        return send(200, { ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/start') {
        const payload = await readJsonBody(req);
        const result = await startUnit(payload);
        return send(200, result);
      }
      if (req.method === 'POST' && url.pathname === '/stop') {
        const payload = await readJsonBody(req);
        const status = await stopUnit(payload.name);
        return send(200, { ok: true, status });
      }
      if (req.method === 'POST' && url.pathname === '/shutdown') {
        send(200, { ok: true });
        setImmediate(() => void shutdownHost());
        return;
      }
      send(404, { ok: false, error: 'not_found' });
    } catch (err) {
      send(500, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  controlServer.listen(sockPath, () => {
    try {
      fs.chmodSync(sockPath, 0o600);
    } catch {}
    process.stdout.write(`host ready pid=${process.pid}\n`);
  });
}

function runningAsCli() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return fs.realpathSync(entry) === fs.realpathSync(HOST_SCRIPT);
  } catch {
    return false;
  }
}

if (runningAsCli()) {
  const stateDir = process.argv[2];
  if (!stateDir || !path.isAbsolute(stateDir)) {
    process.stderr.write('usage: local-test-host.mjs <absolute-state-dir>\n');
    process.exit(2);
  }
  runHost(stateDir);
}
