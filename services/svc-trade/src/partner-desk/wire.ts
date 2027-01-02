import { logLine } from '@intafaced/feature-kit';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import type { BuilderFeeShare, UserVenue } from '@intafaced/venue-contracts';
import type { Sql } from 'postgres';
import type { JobHost } from '../futures/job-host.js';
import type { UserVenueDoor } from '../venue/user-venue-door.js';
import { SqlLeaderPartOrders, finishLeaderParts } from './desk-orders.js';
import { tellDeskOfForgotten, type ForgottenOrder } from './forgotten-orders.js';
import { Groups } from './groups.js';
import { DeskUnavailable, LeaderParts, SqlLastKnownTerms, createPartnerDeskClient, sharesOf } from './desk-terms.js';

const EVERY_MS = 5_000;
const SAID_AGAIN_MS = 10 * 60_000;

/** Null while the switch is off (`TRADE_PARTNER_DESK_URL` is blank): then no order asks, carries or keeps anything about a desk. */
export function wirePartnerDesk(deps: {
  readonly url: string;
  readonly sql: Sql;
  readonly internalSecret: string;
  readonly s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined;
}) {
  const baseUrl = deps.url.trim();
  if (baseUrl === '') return null;
  const write = (level: 'warn' | 'error', msg: string, detail: Record<string, unknown>) =>
    process.stderr.write(logLine({ level, msg, ...detail }));
  const desk = createPartnerDeskClient({ baseUrl, internalSecret: deps.internalSecret, s2s: deps.s2s });
  const now = () => new Date();
  const orders = new SqlLeaderPartOrders(deps.sql);
  let saidAt = 0;
  const lastKnown = new SqlLastKnownTerms(deps.sql);
  const leaderParts = new LeaderParts({
    desk,
    lastKnown,
    now,
    warn: (msg, detail) => write('warn', msg, detail),
  });
  let awayUntil = 0;
  return {
    leaderParts,
    /** Who got parts of our fee on this account's orders at that moment. If nobody answers: by what was last said about it. */
    async sharesAt(owner: string, at: Date): Promise<readonly BuilderFeeShare[]> {
      if (Date.now() >= awayUntil)
        try {
          return sharesOf(await desk.terms(owner, at));
        } catch {
          awayUntil = Date.now() + 30_000;
        }
      return sharesOf(await lastKnown.read(owner.toLowerCase()));
    },
    /** After a comeback: orders of ours that the desk's service has forgotten as we have. */
    tellForgotten: (venue: UserVenue, forgotten: readonly ForgottenOrder[]) =>
      tellDeskOfForgotten(
        { desk, venue, alert: (alert, detail) => write('error', "a leader's part needs a person", { alert, ...detail }) },
        forgotten,
      ),
    groups: (door: UserVenueDoor) => new Groups({ desk, leaderParts, door }),
    schedule(host: JobHost, doors: readonly UserVenueDoor[]): void {
      host.every('venue.leader_parts', EVERY_MS, async () => {
        const venues = await Promise.all(doors.map((door) => door.venue()));
        try {
          await finishLeaderParts({
            orders,
            desk,
            venues,
            now,
            refusedByVenue: (terms) => leaderParts.refusedByVenue(terms),
            alert: (alert, detail) => write('error', "a leader's part needs a person", { alert, ...detail }),
          });
          saidAt = 0;
        } catch (error) {
          if (!(error instanceof DeskUnavailable)) throw error;
          if (Date.now() - saidAt < SAID_AGAIN_MS) return;
          saidAt = Date.now();
          write('error', "leaders' parts wait: the partner desk's service does not answer", {
            alert: 'trade.partner_desk_away',
            message: error.message,
          });
        }
      });
    },
  };
}
