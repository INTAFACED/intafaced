import { logLine } from '@intafaced/feature-kit';
import type { Sql } from 'postgres';
import { z } from 'zod';
import type { EventBus, PayloadOf } from '@intafaced/events';
import { compare, parseAmount } from '@intafaced/ledger-client/money';
import { VenueRefusalError, type PreparedVenueAction } from '@intafaced/venue-contracts';
import { engineActor } from './protections.js';
import type { UserVenueDoor } from './user-venue-door.js';

/**
 * Automatic top-up is no longer in the app. This ends every one that was switched on, and nothing here can sign or send: a transfer that
 * was under way is only looked up, never sent again. Its tables stay as they are, as the record of what was added.
 */

/** A process of the version before may still be sending while this one starts, and what was sent lands within a minute. */
const STILL_ON_ITS_WAY_MS = 5 * 60_000;
/** After an action's own end the exchange's clock may still be behind ours. */
const AFTER_ITS_END_MS = 10 * 60_000;
const EVERY_MS = 60_000;

const SendingRow = z.object({
  setting_id: z.string(),
  sequence: z.number().int(),
  user_id: z.string(),
  venue_id: z.string(),
  owner: z.string(),
  symbol: z.string(),
  amount: z.string(),
  change_key: z.string(),
  created_at: z.date(),
});
type Sending = z.infer<typeof SendingRow>;
const EnabledRow = z.object({ id: z.string(), user_id: z.string(), symbol: z.string(), run: z.number().int() });
type Enabled = z.infer<typeof EnabledRow>;

type Became = { readonly state: 'added' } | { readonly state: 'refused'; readonly why: string } | 'on its way' | 'never told';

export interface AutoTopUpEndedDeps {
  readonly sql: Sql;
  readonly door: Pick<UserVenueDoor, 'stored' | 'withdrawUnsent' | 'venue'>;
  readonly tell: (notice: PayloadOf<'venueAutoTopUpEnded'>) => Promise<void>;
  readonly now: () => Date;
}

export const busAutoTopUpEnded =
  (bus: Pick<EventBus, 'publish'>): AutoTopUpEndedDeps['tell'] =>
  async (notice) => {
    await bus.publish('venueAutoTopUpEnded', notice, { idempotencyKey: notice.endKey });
  };

export class AutoTopUpEnded {
  private readonly startedAt: number;

  constructor(private readonly deps: AutoTopUpEndedDeps) {
    this.startedAt = deps.now().getTime();
  }

  /** `left`: how many are not ended yet, or have a transfer whose answer can still be found out. */
  async tick(): Promise<{ readonly left: number }> {
    const { sql } = this.deps;
    // A key that signed only for top-ups signs nothing any more. The one of the stops is the stops' own.
    await sql`
      UPDATE trade.server_venue_agent_keys SET status = 'stopped', stopped_reason = 'feature_ended', stopped_at = ${this.deps.now()}
      WHERE kind = 'auto-top-up' AND status <> 'stopped'`;
    let left = 0;
    const onTheirWay = new Set<string>();
    const neverTold = new Map<string, number[]>();
    const sending = SendingRow.array().parse(
      await sql`
        SELECT setting_id, sequence, user_id, venue_id, owner, symbol, amount, change_key, created_at
        FROM trade.user_venue_auto_top_up_adds WHERE state = 'sending' ORDER BY created_at, setting_id, sequence`,
    );
    for (const row of sending) {
      const became = await this.guarded(row.setting_id, () => this.settle(row));
      if (became === undefined || became === 'on its way') {
        left += 1;
        // Told only once nothing more can arrive in this trade.
        if (became === undefined || this.mayStillLand(row)) onTheirWay.add(row.setting_id);
      }
      if (became === 'on its way' || became === 'never told') {
        neverTold.set(row.setting_id, [...(neverTold.get(row.setting_id) ?? []), row.sequence]);
      }
    }
    const enabled = EnabledRow.array().parse(
      await sql`SELECT id, user_id, symbol, run FROM trade.user_venue_auto_top_ups WHERE enabled ORDER BY created_at, id`,
    );
    for (const one of enabled) {
      const ended = !onTheirWay.has(one.id) && (await this.guarded(one.id, () => this.end(one, neverTold.get(one.id) ?? [])));
      if (!ended) left += 1;
    }
    return { left };
  }

  private async guarded<T>(setting: string, run: () => Promise<T>): Promise<T | undefined> {
    try {
      return await run();
    } catch (err) {
      process.stderr.write(
        logLine({
          level: 'warn',
          msg: 'trade.auto_top_up_ended.failed',
          setting,
          message: err instanceof Error ? err.message : String(err),
        }),
      );
      return undefined;
    }
  }

  private mayStillLand({ created_at }: Sending): boolean {
    return this.deps.now().getTime() - Math.max(this.startedAt, created_at.getTime()) < STILL_ON_ITS_WAY_MS;
  }

  private async settle(row: Sending): Promise<Became> {
    const became = await this.became(row);
    if (typeof became === 'object') {
      await this.deps.sql`
        UPDATE trade.user_venue_auto_top_up_adds
        SET state = ${became.state}, refusal = ${became.state === 'refused' ? became.why : null}, updated_at = ${this.deps.now()}
        WHERE setting_id = ${row.setting_id} AND sequence = ${row.sequence} AND state = 'sending'`;
    }
    return became;
  }

  private async became(row: Sending): Promise<Became> {
    const actor = engineActor(row.user_id, 'none');
    // Under the same claim as sending: whoever would sign it later finds it withdrawn.
    const unsent = await this.deps.door.withdrawUnsent(actor, row.change_key);
    if (unsent === 'withdrawn' || unsent === 'refused') return { state: 'refused', why: 'feature_ended' };
    if (unsent === 'busy') return 'on its way';
    if (unsent === 'absent') return this.mayStillLand(row) ? 'on its way' : { state: 'refused', why: 'feature_ended' };
    const stored = await this.deps.door.stored(actor, row.change_key);
    if (!stored) return 'on its way';
    const last = stored.lastOutcome;
    if (last?.definite) return last.accepted ? { state: 'added' } : { state: 'refused', why: last.refusal.detail };
    // Asked for the time first: what isn't there after its end can't arrive any more.
    const { expiresAtMs } = stored.prepared;
    const over = expiresAtMs !== undefined && this.deps.now().getTime() >= expiresAtMs + AFTER_ITS_END_MS;
    const there = await this.isThere(row, stored.prepared);
    if (there) return { state: 'added' };
    if (!over) return 'on its way';
    return there === false ? { state: 'refused', why: 'never_arrived' } : 'never told';
  }

  /** Null: this exchange keeps no record of it that can be read. */
  private async isThere(row: Sending, { nonce }: PreparedVenueAction): Promise<boolean | null> {
    const venue = await this.deps.door.venue();
    if (venue.venue.id !== row.venue_id || !venue.marginChange) return null;
    try {
      const change = (await venue.marginChange({ venueId: row.venue_id, owner: row.owner, subAccount: null }, nonce)).value;
      if (change === null) return false;
      if (change.symbol !== row.symbol || change.direction !== 'add' || compare(change.amount, parseAmount(row.amount)) !== 0) {
        throw new Error(`the venue's margin change under nonce ${nonce} is not top-up ${row.change_key}; nothing is settled`);
      }
      return true;
    } catch (err) {
      if (err instanceof VenueRefusalError && err.refusal.code === 'not_offered') return null;
      throw err;
    }
  }

  /** Told before it is written down as ended, so a stop in between tells it again under the same key and the person still reads it once. */
  private async end(one: Enabled, neverTold: readonly number[]): Promise<boolean> {
    const { sql, tell, now } = this.deps;
    return sql.begin(async (tx) => {
      // The version before claims a transfer behind the same lock, and then finds this switched off.
      const [on] = await tx`SELECT run FROM trade.user_venue_auto_top_ups WHERE id = ${one.id} AND enabled AND run = ${one.run} FOR UPDATE`;
      if (!on) return false;
      const since = await tx`
        SELECT 1 FROM trade.user_venue_auto_top_up_adds
        WHERE setting_id = ${one.id} AND state = 'sending' AND NOT (sequence = ANY(${[...neverTold]}::int[])) LIMIT 1`;
      if (since.length > 0) return false;
      const at = now();
      await tell({
        endKey: `auto-top-up-ended:${one.id}:${one.run}`,
        userId: one.user_id,
        symbol: one.symbol,
        unanswered: neverTold.length > 0,
        endedAt: at.toISOString(),
      });
      await tx`UPDATE trade.user_venue_auto_top_ups SET enabled = false, armed = false, updated_at = ${at} WHERE id = ${one.id}`;
      return true;
    });
  }
}

/** Looks now and then every minute, and stops for good once everything is ended. */
export function endAutoTopUps(ended: Pick<AutoTopUpEnded, 'tick'>): void {
  let busy = false;
  const look = () => {
    if (busy) return;
    busy = true;
    ended
      .tick()
      .then(({ left }) => {
        if (left === 0) clearInterval(again);
      })
      .catch((err: unknown) =>
        process.stderr.write(logLine({ level: 'warn', msg: 'trade.auto_top_up_ended.tick_failed', message: String(err) })),
      )
      .finally(() => {
        busy = false;
      });
  };
  const again = setInterval(look, EVERY_MS).unref();
  look();
}
