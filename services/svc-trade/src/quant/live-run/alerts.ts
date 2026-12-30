import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { SignalStore, Target } from './signal-store.js';
import type { LiveRunStore } from './store.js';

/** Where alerts arrive, as the front door calls it, and as this service does. */
export const ALERT_PATH = '/api/trade/hooks/strategy-alert';
const OWN_PATH = ALERT_PATH.replace('/api/trade', '');
/** A sender that is refused for a moment comes back within seconds. Whatever is older than this was held back by somebody. */
const LASTS_MS = 10 * 60_000;
const AHEAD_MS = 10_000;
const MOST_BYTES = 2_048;
/** So many of the newest signals are looked at to tell an alert that was sent again from one that comes too late. */
const KNOWN = 200;

const sha256 = (key: string): string => createHash('sha256').update(key).digest('hex');

/** 256 bits by chance. It stands in the alert itself, because the senders of alerts can't sign one or add a header. */
export function newAlertKey(): { readonly key: string; readonly sha256: string } {
  const key = randomBytes(32).toString('base64url');
  return { key, sha256: sha256(key) };
}

/** What a person puts into the message of an alert of a TradingView strategy, which fills in the two names in double braces when it fires. */
export const alertMessage = (key: string): string => JSON.stringify({ key, want: '{{strategy.market_position}}', at: '{{timenow}}' });

const alertSchema = z.object({
  key: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'is not a key of a run'),
  want: z.enum(['long', 'short', 'flat'], 'is long, short or flat'),
  /** When it fired. That is what makes an alert one of its kind, so that the same one sent again counts once. */
  at: z.iso.datetime('is the time at which the alert fired, as 2026-12-30T09:30:00Z'),
});

export type AlertAnswer =
  | { readonly status: 200; readonly took: 'new' | 'again'; readonly want: Target }
  | { readonly status: 400 | 401 | 409 | 410; readonly code: string; readonly message: string };

const no = (status: 400 | 401 | 409 | 410, code: string, message: string): AlertAnswer => ({
  status,
  code: `trade.alert_${code}`,
  message,
});

/**
 * Takes in what an alert from outside wants. The key names the run, and all it can do is to say long, short or flat to that one: the size, the
 * stop and every limit stand with the run, and whatever opens goes through them like any other signal.
 */
export async function takeAlert(
  { runs, store, now }: { readonly runs: Pick<LiveRunStore, 'find'>; readonly store: SignalStore; readonly now: () => Date },
  body: unknown,
): Promise<AlertAnswer> {
  const read = alertSchema.safeParse(body);
  if (!read.success) {
    const [issue] = read.error.issues;
    return no(400, 'unreadable', `${issue?.path.join('.') || 'the message'} ${issue?.path.length ? issue.message : 'has to be JSON'}`);
  }
  const { key, want, at } = read.data;
  const run = await store.runOfAlertKey(sha256(key));
  if (!run) return no(401, 'key_unknown', 'no run listens to this key. It may have been ended, or a newer one took its place');
  const state = (await runs.find(run.userId, run.runId))?.state;
  if (state === 'signing') return no(409, 'not_started', 'the run waits for its person to sign, so it does not trade yet');
  if (state !== 'running' && state !== 'unknown') return no(410, 'run_over', 'the run is over and takes no more alerts');
  const fired = Math.floor(Date.parse(at) / 1000) * 1000;
  const age = now().getTime() - fired;
  if (age < -AHEAD_MS) return no(400, 'ahead', 'at lies in the future');
  if (age > LASTS_MS) return no(409, 'late', 'this alert fired more than ten minutes ago, so nothing was done');
  // An entry that something newer has overtaken is never carried out, so it isn't taken in either. A way out always is.
  if (want !== 'flat') {
    const known = await store.signals(run, KNOWN);
    const isKnown = known.some(({ candle, target }) => candle.getTime() === fired && target === want);
    if (!isKnown && known.some(({ candle }) => candle.getTime() > fired))
      return no(409, 'overtaken', 'something newer came in before this alert, so nothing was done');
  }
  const put = (ms: number) => store.putSignal(run, { candle: new Date(ms), target: want }, now());
  let is = await put(fired);
  // Two alerts of one second that disagree: the way out is never lost, and nothing else takes the place of the first.
  if (is === 'different' && want === 'flat') is = await put(fired + 1);
  if (is === 'different') return no(409, 'disagrees', 'another alert of the same second wanted something else, and the first one counts');
  return { status: 200, took: is === 'new' ? 'new' : 'again', want };
}

/** Stands only where strategies may run. It answers at once: whatever follows from an alert happens in the run, on its next look. */
export function registerAlertDoor(app: FastifyInstance, deps: Parameters<typeof takeAlert>[0] | null): void {
  if (!deps) return;
  app.post(OWN_PATH, { bodyLimit: MOST_BYTES }, async (req, reply) => {
    const { status, ...answer } = await takeAlert(deps, req.body);
    return reply.code(status).header('cache-control', 'no-store').send(answer);
  });
}
