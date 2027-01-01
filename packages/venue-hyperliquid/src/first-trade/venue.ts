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
  type VenueSignature,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import type { RealMoneyAnswer } from '../http-server.js';

export class VenueSaidNo extends Error {}

export interface RunningVenue extends UserVenueReads {
  readonly venue: UserVenueDescriptor;
  realMoney(): Promise<RealMoneyAnswer>;
  circleDeposit(): Promise<UserVenueCircleRoute | null>;
  submit(prepared: PreparedVenueAction, signature: VenueSignature): Promise<VenueSubmitOutcome>;
}

/** The very process that carries everybody's orders, asked as the app's service asks it. So the lock and its count are the same ones. */
export async function runningVenue(baseUrl: string): Promise<RunningVenue> {
  const read = async <T>(path: string, body?: Record<string, unknown>): Promise<T> => {
    const res = await fetch(new URL(path, baseUrl), {
      // Somebody waits for this with an open trade, so it never queues behind what the venue reads for itself.
      headers: { [VENUE_LANE_HEADER]: 'order', ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { method: 'POST', body: JSON.stringify(encodeVenueWire(body)) } : {}),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    const refused = res.ok ? null : refusedText(text);
    // The venue's own no, given before anything went out.
    if (res.status === 422) throw new VenueSaidNo(refused ?? path);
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
    fills: (account, since) =>
      readFillPages(
        venue.id,
        (from) => read<UserVenueFillsPage>('/fills', { account, since: from, past: false, opts: { fresh: true } }),
        since,
      ),
    realMoney: () => read<RealMoneyAnswer>('/real-money'),
    circleDeposit: async () => (await about()).circleDeposit ?? null,
    submit: async (prepared, signature) => {
      try {
        return await read<VenueSubmitOutcome>('/submit', { prepared, signature });
      } catch (error) {
        if (error instanceof VenueSaidNo) throw error;
        // Nobody knows whether it went out. What became of it is read afterwards, and nothing is ever sent a second time.
        return { definite: false, reason: 'venue_error_after_send' };
      }
    },
  };
}

function refusedText(text: string): string | null {
  try {
    const answer: unknown = JSON.parse(text);
    if (answer === null || typeof answer !== 'object') return null;
    const refusal: unknown = Reflect.get(answer, 'refusal');
    const from: unknown = refusal !== null && typeof refusal === 'object' ? Reflect.get(refusal, 'detail') : Reflect.get(answer, 'error');
    return typeof from === 'string' ? from : null;
  } catch {
    return null;
  }
}
