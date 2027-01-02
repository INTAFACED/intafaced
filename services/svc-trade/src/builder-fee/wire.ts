import { hostOnly } from '@intafaced/feature-kit';
import type { FastifyBaseLogger } from 'fastify';
import type { Sql } from 'postgres';
import { env } from '../env.js';
import { noteJobIdle, wakeJob, type JobHost } from '../futures/job-host.js';
import { AccountPace, AccountReadPace, accountPaceSetting } from '../venue/account-pace.js';
import { SqlPreparedActionStore, signedActionsEpoch } from '../venue/prepared-action-store.js';
import { parseBuilderFee, type UserVenueDoor } from '../venue/user-venue-door.js';
import { UnsupportedVenueCapabilities, isNotOfferedError } from '../venue/venue-capabilities.js';
import type { BuilderFeeShare, UserVenue, UserVenueAccount } from '@intafaced/venue-contracts';
import { missedLeaderParts } from '../partner-desk/desk-orders.js';
import type { ForgottenOrder } from '../partner-desk/forgotten-orders.js';
import { collectBuilderFees, type BuilderFeeClaimReader } from './builder-fee-collect.js';
import { bringClaimsOver, claimOwnFees, type OwnFundsClaimRun, type OwnFundsMoveRun } from './own-funds-claim.js';
import { SqlOwnFundsSweepStore } from './own-funds-sweep-store.js';
import { bookForgottenSweeps, sweepOwnFunds, type OwnFundsSweepDeps } from './own-funds-sweep.js';
import { apartAtVenue, apartInWallet, ownMoneyTroubles, putInOf, saysApart, walletReader, type OwnMoneyTrouble } from './own-money.js';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { postBuilderFees, type BuilderFeePosterDeps } from './builder-fee-poster.js';
import { bookFoundFees, forgottenOrders } from './builder-fee-found.js';
import { builderFeeRecon, type BuilderFeeReconDeps, type BuilderFeeReconLine } from './builder-fee-recon.js';
import { SqlBuilderFeeStore } from './builder-fee-store.js';
import { checkBuilderModes, parseAlertContact, type BuilderModeDeps } from './builder-mode.js';
import { SqlBuilderModeAlertStore } from './builder-mode-store.js';
import { BuilderRecovery, SqlBuilderRecoveryStore } from './builder-recovery.js';
import { BUILDER_MODE_ALERTS_LISTED } from '@intafaced/contracts/trade-builder-mode-procedures';

export function wireBuilderFees(deps: {
  sql: Sql;
  ledger: BuilderFeePosterDeps['ledger'] & BuilderFeeReconDeps['ledger'] & OwnFundsSweepDeps['ledger'];
  userVenue: UserVenueDoor | null;
  userVenueDoors: readonly UserVenueDoor[];
  /** Who got parts of the fee on an account's orders at that moment. Absent: nobody does. */
  leadersSharesAt?: ((owner: string, at: Date) => Promise<readonly BuilderFeeShare[]>) | undefined;
  /** Tells the leaders' desk of orders that a lost database took from both of us. */
  tellForgotten?: ((venue: UserVenue, forgotten: readonly ForgottenOrder[]) => Promise<number>) | undefined;
  log: Pick<FastifyBaseLogger, 'error' | 'warn'> & Partial<Pick<FastifyBaseLogger, 'info'>>;
}) {
  const { sql, ledger, userVenue, userVenueDoors, leadersSharesAt, tellForgotten, log } = deps;
  const cameBackAt = env.TRADE_CAME_BACK_AT ?? null;
  const unsupportedCapabilities = new UnsupportedVenueCapabilities();
  const builderFeeStore = new SqlBuilderFeeStore(sql);
  const venueActions = new SqlPreparedActionStore(sql);
  const builderModeAlerts = new SqlBuilderModeAlertStore(sql);
  const builderMode: BuilderModeDeps = {
    doors: userVenueDoors,
    builder: parseBuilderFee(env.TRADE_USER_VENUE_BUILDER_ADDRESS, env.TRADE_USER_VENUE_BUILDER_FEE_BPS)?.address ?? null,
    contact: parseAlertContact(env.TRADE_BUILDER_MODE_ALERT_CONTACT),
    store: builderModeAlerts,
    onOpened: (alert) =>
      log.error(
        {
          alert: 'trade.builder_mode_not_collected',
          escalatedTo: alert.contact,
          venueId: alert.venueId,
          builder: alert.builder,
          mode: alert.modeSeen,
          required: alert.requiredMode,
        },
        'builder fees not collected: our builder address left the mode the venue requires',
      ),
    onCleared: (alert) =>
      log.warn(
        {
          job: 'venue.builder_mode',
          cleared: 'trade.builder_mode_not_collected',
          venueId: alert.venueId,
          builder: alert.builder,
          mode: alert.clearedMode,
        },
        'builder mode alert cleared: our builder address is in the required mode again',
      ),
    now: () => new Date(),
  };
  const recovery = new BuilderRecovery({ builder: builderMode.builder, store: new SqlBuilderRecoveryStore(sql), now: () => new Date() });
  const builderFees = {
    recovery,
    ofUser: (userId: string, account: UserVenueAccount, since: Date) => builderFeeStore.ofUser(userId, account, since),
    recon: (from: Date, to: Date, readPace?: AccountReadPace) =>
      builderFeeRecon(
        {
          ...(readPace ? { readPace } : {}),
          venue: userVenue ? () => userVenue.venue() : null,
          ledger,
          store: builderFeeStore,
          missedParts: (venueId, until) => missedLeaderParts(sql, venueId, until),
          routedOrders: (venueId, ids) => venueActions.builderFeeOrders(venueId, ids),
          ourOrders: (venueId, account, ids) => venueActions.builderFeeSharesOf(venueId, account, ids),
          ...(leadersSharesAt && cameBackAt
            ? { forgottenShares: async ({ owner }, orderedAt) => (orderedAt < cameBackAt ? leadersSharesAt(owner, orderedAt) : []) }
            : {}),
          cameBackAt,
          builder: parseBuilderFee(env.TRADE_USER_VENUE_BUILDER_ADDRESS, env.TRADE_USER_VENUE_BUILDER_FEE_BPS)?.address ?? null,
          now: () => new Date(),
        },
        from,
        to,
      ),
    accountMode: async () => {
      wakeJob('venue.builder_mode');
      const check = await checkBuilderModes(builderMode);
      return { ...check, asOf: new Date(), alerts: await builderModeAlerts.recent(BUILDER_MODE_ALERTS_LISTED) };
    },
  };

  const troubles = ownMoneyTroubles(sql);
  /** Written down for the founders' bell at every look, and into the log at the first one. `says` null: it is well. */
  const tell = async (
    venueId: string,
    kind: OwnMoneyTrouble,
    alert: string,
    says: string | null | undefined,
    line: object = {},
  ): Promise<void> => {
    if (await troubles.note(venueId, kind, says)) log.error({ alert, kind, says, ...line, venueId }, 'our own money does not add up');
  };

  /** A practice exchange pays in play money: none of it is ours, so none of it reaches our books. */
  const paysUs = async (door: UserVenueDoor): Promise<boolean> => (await door.venue()).venue.practice !== true;

  function scheduleJobs(host: JobHost): void {
    if (userVenueDoors.length > 0 && builderMode.builder !== null) {
      let lastModeSig = '';
      host.every('venue.builder_mode', env.TRADE_BUILDER_MODE_CHECK_INTERVAL_MS, async () => {
        const activeDoors = userVenueDoors.filter(
          (door) => door.connectedVenueId === null || !unsupportedCapabilities.isAbsent(door.connectedVenueId, 'builderAccountMode'),
        );
        if (activeDoors.length === 0) {
          noteJobIdle(30_000);
          return;
        }
        const check = await checkBuilderModes({ ...builderMode, doors: activeDoors });
        for (const v of check.venues) {
          if (v.mode.status === 'unknown' && v.mode.code === 'not_offered') {
            if (unsupportedCapabilities.markAbsent(v.venueId, 'builderAccountMode')) {
              log.info?.(
                { job: 'venue.builder_mode', venueId: v.venueId, capability: 'builderAccountMode' },
                'builder mode: venue does not support builderAccountMode; stopping background check on this venue',
              );
            }
          }
        }
        const sig = check.venues.map((v) => `${v.venueId}:${v.verdict}:${v.mode.status === 'read' ? v.mode.mode : v.mode.code}`).join('|');
        if (sig === lastModeSig) {
          noteJobIdle(30_000);
        } else {
          lastModeSig = sig;
        }
        if (check.alerting.status === 'refused' && check.venues.some((v) => v.verdict === 'not_collected')) {
          log.warn(
            {
              job: 'venue.builder_mode',
              reason: check.alerting.code,
              venues: check.venues.filter((v) => v.verdict === 'not_collected').map((v) => v.venueId),
            },
            'builder fees not collected, and no alert contact is named',
          );
        }
      });
    }
    if (userVenueDoors.length > 0 && env.TRADE_BUILDER_FEE_POSTER === 'on') {
      const perMinute = accountPaceSetting(
        env.TRADE_BUILDER_FEE_POSTER_ACCOUNTS_PER_MINUTE,
        'TRADE_BUILDER_FEE_POSTER_ACCOUNTS_PER_MINUTE',
      );
      const paces = new Map(userVenueDoors.map((door) => [door, perMinute === null ? null : new AccountPace(perMinute, () => new Date())]));
      const IDLE_BUILDER_POSTER_MS = 30_000;
      let posterIdleUntil = 0;
      let posterIdleEpoch = -1;
      host.every('venue.builder_fees', env.TRADE_BUILDER_FEE_POSTER_INTERVAL_MS, async () => {
        const epoch = signedActionsEpoch(sql);
        if (epoch === posterIdleEpoch && Date.now() < posterIdleUntil) {
          noteJobIdle(IDLE_BUILDER_POSTER_MS);
          return;
        }
        const stopped: unknown[] = [];
        let allEmpty = true;
        for (const door of userVenueDoors) {
          const pace = paces.get(door) ?? null;
          try {
            if (!(await paysUs(door))) continue;
            const run = await postBuilderFees({
              ...(pace ? { pace } : {}),
              venue: () => door.venue(),
              ledger,
              store: builderFeeStore,
              ourOrders: (venueId, account, ids) => venueActions.builderFeeSharesOf(venueId, account, ids),
              onStop: (stop) =>
                log.error(
                  { alert: 'trade.builder_fee_poster_stopped', job: 'venue.builder_fees', ...stop, message: hostOnly(stop.message) },
                  'builder-fee poster stopped',
                ),
              now: () => new Date(),
            });
            if (run.accounts > 0 || run.posted > 0 || run.refused > 0 || run.unread.length > 0) allEmpty = false;
            if (run.refused > 0 || run.unread.length > 0) {
              log.error(
                { job: 'venue.builder_fees', ...run },
                'builder fees the ledger refused, or accounts the venue would not read, stay unposted',
              );
            }
            if (run.notOurOrder > 0) {
              log.warn(
                { job: 'venue.builder_fees', venueId: run.venueId, notOurOrder: run.notOurOrder },
                'builder fees on orders not ours, not posted',
              );
            }
          } catch (error) {
            allEmpty = false;
            stopped.push(error);
          }
        }
        if (allEmpty && stopped.length === 0) {
          posterIdleEpoch = epoch;
          posterIdleUntil = Date.now() + IDLE_BUILDER_POSTER_MS;
          noteJobIdle(IDLE_BUILDER_POSTER_MS);
        }
        if (stopped.length > 0) throw stopped[0];
      });
    }
    const builder = parseBuilderFee(env.TRADE_USER_VENUE_BUILDER_ADDRESS, env.TRADE_USER_VENUE_BUILDER_FEE_BPS)?.address ?? '';
    if (userVenueDoors.length > 0 && env.TRADE_BUILDER_FEE_COLLECT === 'on') {
      const IDLE_BUILDER_COLLECT_MS = 30_000;
      let collectIdleUntil = 0;
      let collectIdleEpoch = -1;
      host.every('venue.builder_fee_collect', env.TRADE_BUILDER_FEE_COLLECT_INTERVAL_MS, async () => {
        const epoch = signedActionsEpoch(sql);
        if (epoch === collectIdleEpoch && Date.now() < collectIdleUntil) {
          noteJobIdle(IDLE_BUILDER_COLLECT_MS);
          return;
        }
        const stopped: unknown[] = [];
        let allIdle = true;
        for (const door of userVenueDoors) {
          try {
            if (!(await paysUs(door))) continue;
            const venue = await door.venue();
            if (unsupportedCapabilities.isAbsent(venue.venue.id, 'builderClaims')) continue;
            const run = await collectBuilderFees({
              reader: claimReader(venue, unsupportedCapabilities),
              builder,
              ledger,
            });
            if (unsupportedCapabilities.isAbsent(venue.venue.id, 'builderClaims')) {
              log.info?.(
                { job: 'venue.builder_fee_collect', venueId: venue.venue.id, capability: 'builderClaims' },
                'builder fees: venue does not support builderClaims; stopping collect on this venue',
              );
              continue;
            }
            if (run.status === 'waiting') {
              allIdle = false;
              log.warn({ job: 'venue.builder_fee_collect', reason: run.reason }, 'builder fees: nothing collected');
            } else {
              if (run.read > 0 || run.refused.length > 0) allIdle = false;
              if (run.refused.length > 0) {
                log.error({ job: 'venue.builder_fee_collect', ...run }, 'builder fee claims the ledger refused stay uncollected');
              }
            }
          } catch (error) {
            allIdle = false;
            stopped.push(error);
          }
        }
        if (allIdle && stopped.length === 0) {
          collectIdleEpoch = epoch;
          collectIdleUntil = Date.now() + IDLE_BUILDER_COLLECT_MS;
          noteJobIdle(IDLE_BUILDER_COLLECT_MS);
        }
        if (stopped.length > 0) throw stopped[0];
      });
    }
    const sweep = ownFundsSweepSettings(env);
    if (userVenueDoors.length > 0 && sweep.intervalMs !== null) {
      const store = new SqlOwnFundsSweepStore(sql);
      const IDLE_OWN_FUNDS_MS = 30_000;
      let sweepIdleUntil = 0;
      let sweepIdleEpoch = -1;
      const settled = new Map(userVenueDoors.map((door) => [door, new Set<string>()]));
      const findForgotten = async (door: UserVenueDoor, venue: UserVenue): Promise<void> => {
        const run = await bookForgottenSweeps({
          venue,
          builder,
          wallet: sweep.wallet,
          store,
          ledger,
          settled: settled.get(door) ?? new Set(),
        });
        const line = { job: 'venue.own_funds_sweep', venueId: venue.venue.id, ...run };
        if (run.status === 'booked') log.warn(line, 'own funds: withdrawals our books had forgotten are booked from the venue’s list');
        const lost = run.status === 'unexplained' ? run.withdrawals.map(({ nonce, reason }) => `${nonce} ${reason}`).join(', ') : null;
        await tell(venue.venue.id, 'withdrawal_unexplained', 'trade.own_funds_withdrawal_unexplained', lost, line);
      };
      /** Both places against our books. A place that can't be read or compared now ends no trouble: nobody knows whether it is over. */
      const compareOurs = async (venue: UserVenue): Promise<void> => {
        const venueId = venue.venue.id;
        const atVenue = await apartAtVenue({ venue, builder, store, ledger, putIn: sweep.putInVenue });
        await tell(venueId, 'venue_apart', 'trade.own_funds_apart_at_venue', saysApart(atVenue));
        const { wallet, holds } = sweep;
        if (wallet === null) return;
        const unread = (why: string | null) => tell(venueId, 'wallet_unread', 'trade.own_funds_wallet_unread', why);
        if (holds === null) return unread('nobody set where our wallet is read');
        const held = await holds().catch(async (error: unknown) => {
          await unread(error instanceof Error ? error.message : 'no answer');
          throw error;
        });
        await unread(null);
        const inWallet = await apartInWallet({ venueId, store, ledger, wallet, there: held, putIn: sweep.putInWallet });
        await tell(venueId, 'wallet_apart', 'trade.own_funds_apart_in_wallet', saysApart(inWallet));
      };
      /** Answers whether anything stood at the venue for us. What goes wrong here never holds back what can leave already. */
      const bringIn = async (venue: UserVenue): Promise<boolean> => {
        let any = false;
        const waits: (OwnFundsClaimRun | OwnFundsMoveRun)[] = [];
        for (const step of [claimOwnFees, bringClaimsOver]) {
          const run = await step({ venue, builder, signer: sweep.signer, ledger });
          if (run.status === 'nothing_to_claim' || run.status === 'nothing_to_move') continue;
          any = true;
          const line = { job: 'venue.own_funds_sweep', venueId: venue.venue.id, ...inWords(run) };
          if (run.status === 'claimed' || run.status === 'moved') log.info?.(line, `own funds: ${run.status} at the venue`);
          else waits.push(run);
        }
        const why = waits.map((run) => ('reason' in run ? run.reason : 'code' in run ? run.code : run.status)).join(', ') || null;
        await tell(venue.venue.id, 'claim_waits', 'trade.own_funds_claim_waiting', why, { runs: waits.map(inWords) });
        return any;
      };
      host.every('venue.own_funds_sweep', sweep.intervalMs, async () => {
        const epoch = signedActionsEpoch(sql);
        if (epoch === sweepIdleEpoch && Date.now() < sweepIdleUntil) {
          noteJobIdle(IDLE_OWN_FUNDS_MS);
          return;
        }
        const stopped: unknown[] = [];
        let allZero = true;
        for (const door of userVenueDoors) {
          try {
            if (!(await paysUs(door))) continue;
            const venue = await door.venue();
            const goOn = (error: unknown) => {
              stopped.push(error);
              return true;
            };
            await findForgotten(door, venue).catch(goOn);
            // Before new fees are claimed: those stand in our books a little later than at the venue.
            await compareOurs(venue).catch(goOn);
            if (await bringIn(venue).catch(goOn)) allZero = false;
            const run = await sweepOwnFunds({
              venue,
              builder,
              signer: sweep.signer,
              float: sweep.float,
              wallet: sweep.wallet,
              store,
              ledger,
            });
            if (run.status !== 'nothing_above_float' || run.held !== 0n) allZero = false;
            const waits =
              run.status === 'waiting' || run.status === 'held'
                ? run.reason
                : run.status === 'refused'
                  ? run.code
                  : run.status === 'pending' || run.status === 'resent'
                    ? run.status
                    : null;
            await tell(venue.venue.id, 'sweep_waits', 'trade.own_funds_sweep_waiting', waits, { job: 'venue.own_funds_sweep' });
          } catch (error) {
            allZero = false;
            stopped.push(error);
          }
        }
        if (allZero && stopped.length === 0) {
          sweepIdleEpoch = epoch;
          sweepIdleUntil = Date.now() + IDLE_OWN_FUNDS_MS;
          noteJobIdle(IDLE_OWN_FUNDS_MS);
        }
        if (stopped.length > 0) throw stopped[0];
      });
    } else if (userVenueDoors.length > 0) {
      log.warn({ job: 'venue.own_funds_sweep', reason: 'trade.own_funds_schedule_unset' }, 'own funds: no schedule, nothing is swept');
    }
    if (userVenue) {
      const reconPerMinute = accountPaceSetting(
        env.TRADE_BUILDER_FEE_RECON_ACCOUNTS_PER_MINUTE,
        'TRADE_BUILDER_FEE_RECON_ACCOUNTS_PER_MINUTE',
      );
      host.every('venue.builder_fee_recon', env.TRADE_BUILDER_FEE_RECON_INTERVAL_MS, async () => {
        if (!(await paysUs(userVenue))) return;
        const to = new Date();
        const readPace = reconPerMinute === null ? undefined : new AccountReadPace(reconPerMinute, () => new Date());
        const read = await builderFees.recon(new Date(to.getTime() - 86_400_000), to, readPace);
        for (const v of read.venues) {
          if (v.state === 'unknown') {
            log.warn({ job: 'venue.builder_fee_recon', code: v.code }, 'builder-fee recon: the venue could not be read');
            continue;
          }
          const breaks = v.lines.filter((l) => l.status !== 'matched' && l.status !== 'not_our_order').length;
          const totals = v.venueTotals.state === 'known' ? v.venueTotals.rows.filter((r) => !r.earnedMatched || !r.owedMatched) : [];
          const says = v.verdict === 'break' ? `${breaks} fees, ${totals.length} totals` : null;
          await tell(v.venueId, 'fees_apart', 'trade.builder_fee_recon_break', says, { job: 'venue.builder_fee_recon', breaks, totals });
          if (v.verdict === 'break') {
            if (env.TRADE_BUILDER_FEE_POSTER === 'on') {
              const tellLeadersDesk = async (lines: readonly BuilderFeeReconLine[]) => {
                await tellForgotten?.(await userVenue.venue(), forgottenOrders(v.venueId, lines));
              };
              const found = await bookFoundFees({ ledger, store: builderFeeStore, now: () => new Date(), cameBackAt, tellLeadersDesk }, v);
              if (found.late + found.forgotten > 0)
                log.warn(
                  { job: 'venue.builder_fee_recon', venueId: v.venueId, ...found },
                  'builder-fee recon: fees the venue charged for us and our books lacked are booked',
                );
            }
          } else if (v.verdict === 'totals_unknown') {
            log.warn(
              { job: 'venue.builder_fee_recon', venueId: v.venueId, totals: v.venueTotals },
              "builder-fee recon: the venue's own totals are not known",
            );
          }
        }
      });
    }
  }

  return { builderFees, scheduleJobs, unsupportedCapabilities };
}

const inWords = (run: OwnFundsClaimRun | OwnFundsMoveRun) => ({
  ...run,
  ...('amount' in run ? { amount: formatAmount(run.amount) } : {}),
  ...('owed' in run ? { owed: run.owed.map(({ asset, amount }) => ({ asset, amount: formatAmount(amount) })) } : {}),
});

function ownFundsSweepSettings(e: {
  TRADE_OWN_FUNDS_FLOAT: string;
  TRADE_OWN_FUNDS_SWEEP_INTERVAL_MS: string;
  TRADE_OWN_FUNDS_WALLET: string;
  TRADE_OWN_FUNDS_WALLET_RPC_URL: string;
  TRADE_OWN_FUNDS_WALLET_COIN: string;
  TRADE_OWN_FUNDS_PUT_IN_VENUE: string;
  TRADE_OWN_FUNDS_PUT_IN_WALLET: string;
  TRADE_BUILDER_KEY_SEED: string;
}) {
  const floatText = e.TRADE_OWN_FUNDS_FLOAT.trim();
  const float = /^\d+(\.\d+)?$/.test(floatText) ? parseAmount(floatText) : null;
  const ms = Number(e.TRADE_OWN_FUNDS_SWEEP_INTERVAL_MS.trim());
  const intervalMs = e.TRADE_OWN_FUNDS_SWEEP_INTERVAL_MS.trim() !== '' && Number.isSafeInteger(ms) && ms >= 1_000 ? ms : null;
  const m = /^([a-z0-9][a-z0-9_-]*:[a-z0-9][a-z0-9_-]*)=(0x[0-9a-fA-F]{40})$/.exec(e.TRADE_OWN_FUNDS_WALLET.trim());
  const wallet = m ? { walletId: m[1]!, address: m[2]!.toLowerCase() } : null;
  const seed = e.TRADE_BUILDER_KEY_SEED.trim();
  let signer: OwnFundsSweepDeps['signer'] = null;
  if (seed !== '') {
    const account = builderKeyFor(seed);
    signer = {
      address: account.address.toLowerCase(),
      sign: (typedData) => account.signTypedData(typedData as Parameters<typeof account.signTypedData>[0]),
    };
  }
  const holds = wallet && walletReader(e.TRADE_OWN_FUNDS_WALLET_RPC_URL, e.TRADE_OWN_FUNDS_WALLET_COIN, wallet.address);
  const putInVenue = putInOf(e.TRADE_OWN_FUNDS_PUT_IN_VENUE, 'TRADE_OWN_FUNDS_PUT_IN_VENUE');
  const putInWallet = putInOf(e.TRADE_OWN_FUNDS_PUT_IN_WALLET, 'TRADE_OWN_FUNDS_PUT_IN_WALLET');
  return { float, intervalMs, wallet, signer, holds, putInVenue, putInWallet };
}

function builderKeyFor(seed: string) {
  return privateKeyToAccount(keccak256(toHex(`intafaced builder key\u0000${seed}`)));
}

export function claimReader(venue: UserVenue, unsupported?: UnsupportedVenueCapabilities): BuilderFeeClaimReader | null {
  const read = venue.builderClaims?.bind(venue);
  if (!read || unsupported?.isAbsent(venue.venue.id, 'builderClaims')) return null;
  return {
    venueId: venue.venue.id,
    claims: async (builder) => {
      if (unsupported?.isAbsent(venue.venue.id, 'builderClaims')) return [];
      try {
        return (await read(builder)).value.map((c) => ({
          claimId: c.claimId,
          builder: c.builder,
          assetId: c.asset,
          amount: c.amount,
          claimedAt: c.claimedAt,
        }));
      } catch (err) {
        if (unsupported && isNotOfferedError(err)) {
          unsupported.markAbsent(venue.venue.id, 'builderClaims');
          return [];
        }
        throw err;
      }
    },
  };
}
