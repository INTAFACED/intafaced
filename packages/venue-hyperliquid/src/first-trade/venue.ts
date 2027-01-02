import {
  VENUE_LANE_HEADER,
  decodeVenueWire,
  encodeVenueWire,
  readFillPages,
  userVenueReads,
  type PreparedVenueAction,
  type UserVenueCircleRoute,
  type UserVenueDescriptor,
  type UserVenueFillsPage,
  type UserVenueReads,
  type VenueIntent,
  type VenueSignature,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import type { RealMoneyAnswer } from '../http-server.js';

export class VenueSaidNo extends Error {
  /** `afterSeconds`: it only has no room for the question now, and will have by then. */
  constructor(
    message: string,
    readonly afterSeconds: number | null = null,
  ) {
    super(message);
  }
}
/** The venue counts its questions by the minute. One that had no room is asked again this often. */
const ROOM_TRIES = 3;

export interface RunningVenue extends UserVenueReads {
  readonly venue: UserVenueDescriptor;
  /** `order`: also whether the lock counted it, so that it has gone out or may have. */
  realMoney(order?: string): Promise<RealMoneyAnswer>;
  circleDeposit(): Promise<UserVenueCircleRoute | null>;
  submit(prepared: PreparedVenueAction, signature: VenueSignature): Promise<VenueSubmitOutcome>;
}

/** The very process that carries everybody's orders, asked as the app's service asks it. So the lock and its count are the same ones. */
export async function runningVenue(
  baseUrl: string,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
): Promise<RunningVenue> {
  /** Everything but `/submit`, which is never asked a second time: these ask or prepare, and nothing goes out by them. */
  const read = async <T>(path: string, body?: Record<string, unknown>, lane?: Lane): Promise<T> => {
    for (let tries = 1; ; tries += 1) {
      try {
        return await ask<T>(path, body, lane);
      } catch (error) {
        if (!(error instanceof VenueSaidNo) || error.afterSeconds === null || tries >= ROOM_TRIES) throw error;
        await wait((error.afterSeconds + 1) * 1_000);
      }
    }
  };
  const ask = async <T>(path: string, body?: Record<string, unknown>, lane: Lane = 'order'): Promise<T> => {
    const res = await fetch(new URL(path, baseUrl), {
      headers: { [VENUE_LANE_HEADER]: lane, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { method: 'POST', body: JSON.stringify(encodeVenueWire(body)) } : {}),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    const { words: refused, afterSeconds } = res.ok ? { words: null, afterSeconds: null } : refusalIn(text);
    // The venue's own no, given before anything went out.
    if (res.status === 422) throw new VenueSaidNo(refused ?? path, afterSeconds);
    if (!res.ok) throw new Error(refused ?? `${path}: HTTP ${res.status}`);
    // What the venue says about itself stays plain text, as its own service reads it.
    const answer: T = JSON.parse(text);
    return body ? decodeVenueWire<T>(answer) : answer;
  };
  const about = () => read<{ venue: UserVenueDescriptor; circleDeposit?: UserVenueCircleRoute | null }>('/venue');
  const { venue } = await about();
  return {
    ...userVenueReads((path, body) => read(path, body)),
    venue,
    prepare: (account, signer, intent, landBy) =>
      read<PreparedVenueAction>('/prepare', { account, signer, intent, landBy }, laneOf(intent)),
    fills: (account, since) =>
      readFillPages(
        venue.id,
        (from) => read<UserVenueFillsPage>('/fills', { account, since: from, past: false, opts: { fresh: true } }),
        since,
      ),
    realMoney: (order) => read<RealMoneyAnswer>(order === undefined ? '/real-money' : `/real-money/${order}`),
    circleDeposit: async () => (await about()).circleDeposit ?? null,
    submit: async (prepared, signature) => {
      try {
        return await ask<VenueSubmitOutcome>('/submit', { prepared, signature }, laneOf(prepared.intent));
      } catch (error) {
        if (error instanceof VenueSaidNo) throw error;
        // Nobody knows whether it went out. What became of it is read afterwards, and nothing is ever sent a second time.
        return { definite: false, reason: 'venue_error_after_send' };
      }
    },
  };
}

/**
 * Somebody waits for this with an open trade, so nothing queues behind what the venue reads for itself. What closes, cancels or ends the key has
 * room of its own, whatever was asked before it.
 */
type Lane = 'exit' | 'order';
const laneOf = (intent: VenueIntent): Lane =>
  intent.kind === 'cancel_orders' || intent.kind === 'revoke_agent' || (intent.kind === 'place_order' && intent.reduceOnly)
    ? 'exit'
    : 'order';

function refusalIn(text: string): { readonly words: string | null; readonly afterSeconds: number | null } {
  const nothing = { words: null, afterSeconds: null };
  try {
    const answer: unknown = JSON.parse(text);
    if (answer === null || typeof answer !== 'object') return nothing;
    const refusal: unknown = Reflect.get(answer, 'refusal');
    const isRefusal = refusal !== null && typeof refusal === 'object';
    const words: unknown = isRefusal ? Reflect.get(refusal, 'detail') : Reflect.get(answer, 'error');
    const after: unknown = isRefusal ? Reflect.get(refusal, 'retryAfterSeconds') : null;
    return {
      words: typeof words === 'string' ? words : null,
      afterSeconds: typeof after === 'number' && after > 0 && after <= 60 ? after : null,
    };
  } catch {
    return nothing;
  }
}
