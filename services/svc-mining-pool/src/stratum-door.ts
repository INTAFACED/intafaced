import { createHash } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';
import type { Sql } from 'postgres';
import { publishedText, publishedInt, publishedPort, STRATUM_ASSET_PATTERN, WORKER_PATTERN_MAX } from './env.js';
import { MiningError } from './errors.js';
import { requireMinerSecret } from './miner-credential.js';
import { POW_INVALID, POW_SPEC_UNSET, powHeader, publishedPowSpec } from './pow.js';
import { ingestRigShare } from './submit-share.js';
import { DEFAULT_WORKER, WORKER_NAME, WORKER_NAME_INVALID } from './window-store.js';

const STRATUM_UNSET = 'mining.stratum_unset';
const STRATUM_MALFORMED = 'mining.stratum_malformed';
const STRATUM_UNAUTHORIZED = 'mining.stratum_unauthorized';
const STRATUM_METHOD_UNKNOWN = 'mining.stratum_method_unknown';
const ACCOUNT_INVALID = 'mining.account_invalid';
const JOB_STALE = 'mining.job_stale';
const STRATUM_INVALID_LIMIT = 'mining.stratum_invalid_limit';

const LINE_MAX = 4_096;
const PENDING_MAX = 16;
const INVALID_SHARES_MAX = 32;
const WINDOW_SECONDS_MIN = 60;
const WINDOW_SECONDS_MAX = 2_678_400;
const ACCOUNT = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export type StratumTerms = { readonly port: number; readonly windowSeconds: number; readonly assetId: string };

export function readStratumTerms(env: NodeJS.ProcessEnv): StratumTerms {
  const port = publishedPort(env.MINING_STRATUM_LISTEN_PORT);
  const windowSeconds = publishedInt(env.MINING_STRATUM_WINDOW_SECONDS, WINDOW_SECONDS_MIN, WINDOW_SECONDS_MAX);
  const assetId = publishedText(env.MINING_STRATUM_ASSET_ID, 32, false);
  if (port === null || port === 'invalid' || windowSeconds === null || windowSeconds === 'invalid' || assetId === null) {
    throw new MiningError('The miner door is not published', STRATUM_UNSET);
  }
  if (assetId === 'invalid' || !STRATUM_ASSET_PATTERN.test(assetId))
    throw new MiningError('The miner door is not published', STRATUM_UNSET);
  return { port: Number(port), windowSeconds, assetId };
}

function stratumWindowId(windowSeconds: number, nowMs: number): string {
  return `stratum:${windowSeconds}:${Math.floor(nowMs / 1000 / windowSeconds)}`;
}

const DOOR_WINDOW = /^stratum:([1-9]\d{0,7}):(\d{1,12})$/;

export function stratumWindowEndsAt(windowId: string): number | null {
  const match = DOOR_WINDOW.exec(windowId);
  if (!match) return null;
  return (Number(match[2]) + 1) * Number(match[1]) * 1000;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseRigUser(raw: unknown, env: NodeJS.ProcessEnv): { minerId: string; workerName: string } {
  if (typeof raw !== 'string' || raw.length > 300) throw new MiningError('The account id is not an account', ACCOUNT_INVALID);
  const dot = raw.indexOf('.');
  const minerId = dot === -1 ? raw : raw.slice(0, dot);
  const worker = dot === -1 ? '' : raw.slice(dot + 1);
  if (!ACCOUNT.test(minerId)) throw new MiningError('The account id is not an account', ACCOUNT_INVALID);
  if (dot === -1) return { minerId, workerName: DEFAULT_WORKER };
  const pattern = publishedText(env.MINING_WORKER_NAME_PATTERN, WORKER_PATTERN_MAX, false);
  let name = worker;
  if (typeof pattern === 'string' && pattern.includes('{worker}')) {
    const match = new RegExp(`^${pattern.split('{worker}').map(escapeRegExp).join('(.+)')}$`).exec(worker);
    if (!match || match.slice(2).some((part) => part !== match[1])) {
      throw new MiningError('The worker name does not fit the published pattern', WORKER_NAME_INVALID);
    }
    name = match[1]!;
  }
  if (!WORKER_NAME.test(name)) throw new MiningError('The worker name is not a rig name', WORKER_NAME_INVALID);
  return { minerId, workerName: name };
}

type Rig = { minerId: string; workerName: string; user: string };
type Reply = { id: unknown; result: unknown; error: { code: string; message: string } | null };

export type StratumDoorDeps = {
  readonly sql: Sql;
  readonly env: NodeJS.ProcessEnv;
  readonly terms: StratumTerms;
  readonly now?: () => number;
};

function refusal(error: unknown): { code: string; message: string } {
  if (error instanceof MiningError) return { code: error.code, message: error.message };
  const code = error instanceof Error && /^[a-z_]+(\.[a-z_]+)*$/.test(error.message) ? error.message : 'mining.submitShare_failed';
  return { code, message: 'The share was not kept' };
}

function stratumSession(deps: StratumDoorDeps, send: (line: string) => void, close: () => void = () => {}) {
  const now = deps.now ?? Date.now;
  let invalid = 0;
  let closed = false;
  const session = createHash('sha256').update(`${now()}:${Math.random()}`).digest('hex').slice(0, 16);
  const rigs = new Map<string, Rig & { jobId: string }>();

  const reply = (body: Reply) => send(JSON.stringify(body));
  const notify = (rig: Rig) => {
    const spec = publishedPowSpec(deps.env);
    if (!spec) throw new MiningError('Proof-of-work parameters are not published', POW_SPEC_UNSET);
    const jobId = stratumWindowId(deps.terms.windowSeconds, now());
    rigs.set(rig.user, { ...rig, jobId });
    const header = powHeader(jobId, rig.minerId, rig.workerName).toString('hex');
    send(JSON.stringify({ id: null, method: 'mining.notify', params: [jobId, header, spec.dimension, spec.targetBits, spec.testnet] }));
  };

  const renew = () => {
    if (closed) return;
    const current = stratumWindowId(deps.terms.windowSeconds, now());
    for (const rig of rigs.values()) if (rig.jobId !== current) notify(rig);
  };

  const handle = async function handle(line: string): Promise<void> {
    if (closed) return;
    let request: { id: unknown; method: unknown; params: unknown };
    try {
      request = JSON.parse(line) as typeof request;
      if (!request || typeof request !== 'object' || typeof request.method !== 'string' || !Array.isArray(request.params)) {
        throw new Error();
      }
    } catch {
      reply({ id: null, result: null, error: { code: STRATUM_MALFORMED, message: 'One JSON request a line' } });
      return;
    }
    const { id, method } = request;
    const params = request.params as unknown[];
    try {
      if (method === 'mining.subscribe') {
        reply({ id, result: [['mining.notify', session]], error: null });
        return;
      }
      if (method === 'mining.authorize') {
        const rig = parseRigUser(params[0], deps.env);
        await requireMinerSecret(deps.sql, rig.minerId, params[1]);
        if (!publishedPowSpec(deps.env)) throw new MiningError('Proof-of-work parameters are not published', POW_SPEC_UNSET);
        reply({ id, result: true, error: null });
        notify({ ...rig, user: params[0] as string });
        return;
      }
      if (method === 'mining.submit') {
        const rig = typeof params[0] === 'string' ? rigs.get(params[0]) : undefined;
        if (!rig) throw new MiningError('Authorize this worker on this connection first', STRATUM_UNAUTHORIZED);
        const current = stratumWindowId(deps.terms.windowSeconds, now());
        if (params[1] !== rig.jobId || rig.jobId !== current) {
          reply({ id, result: null, error: { code: JOB_STALE, message: 'The job is not the current one' } });
          if (rig.jobId !== current) notify(rig);
          return;
        }
        try {
          await ingestRigShare(deps.sql, deps.env, {
            windowId: rig.jobId,
            assetId: deps.terms.assetId,
            minerId: rig.minerId,
            workerName: rig.workerName,
            powNonce: params[2],
          });
        } catch (error) {
          if (!(error instanceof MiningError && error.code === POW_INVALID)) throw error;
          invalid += 1;
          reply({ id, result: null, error: refusal(error) });
          if (invalid >= INVALID_SHARES_MAX) {
            closed = true;
            reply({ id: null, result: null, error: { code: STRATUM_INVALID_LIMIT, message: 'Too many shares failed the check' } });
            close();
          }
          return;
        }
        reply({ id, result: true, error: null });
        return;
      }
      reply({ id, result: null, error: { code: STRATUM_METHOD_UNKNOWN, message: 'Unknown method' } });
    } catch (error) {
      reply({ id, result: null, error: refusal(error) });
    }
  };
  return Object.assign(handle, { renew });
}

export function startStratumDoor(deps: StratumDoorDeps, host: string): Server {
  const now = deps.now ?? Date.now;
  const server = createServer((socket: Socket) => {
    socket.setEncoding('utf8');
    const handle = stratumSession(
      deps,
      (line) => {
        if (!socket.destroyed && !socket.writableEnded) socket.write(`${line}\n`);
      },
      () => socket.end(() => socket.destroy()),
    );
    let buffered = '';
    let queue = Promise.resolve();
    let pending = 0;
    let boundary: NodeJS.Timeout | undefined;
    const atNextWindow = () => {
      const windowMs = deps.terms.windowSeconds * 1000;
      boundary = setTimeout(
        () => {
          queue = queue.then(() => {
            try {
              handle.renew();
            } catch {
            }
          });
          atNextWindow();
        },
        Math.min(windowMs - (now() % windowMs), 2_147_483_647),
      );
      boundary.unref();
    };
    atNextWindow();
    socket.on('data', (chunk: string) => {
      buffered += chunk;
      let at = buffered.indexOf('\n');
      while (at !== -1) {
        const line = buffered.slice(0, at).trim();
        buffered = buffered.slice(at + 1);
        if (Buffer.byteLength(line) > LINE_MAX) {
          socket.destroy();
          return;
        }
        if (line) {
          pending += 1;
          if (pending >= PENDING_MAX) socket.pause();
          queue = queue
            .then(() => handle(line))
            .then(() => {
              pending -= 1;
              if (pending < PENDING_MAX && !socket.destroyed) socket.resume();
            });
        }
        at = buffered.indexOf('\n');
      }
      if (Buffer.byteLength(buffered) > LINE_MAX) socket.destroy();
    });
    socket.on('close', () => clearTimeout(boundary));
    socket.on('error', () => socket.destroy());
  });
  server.listen(deps.terms.port, host);
  return server;
}
