import { formatAmount, refusedWith, type Amount } from '@intafaced/ledger-client';
import type { RecipePoster } from '@intafaced/ledger-client/post-recipe';
import { splitBuilderFee, VenueRefusalError, type UserVenue, type UserVenueAccount, type UserVenueFill } from '@intafaced/venue-contracts';
import type { AccountPace } from '../venue/account-pace.js';
import type { BuilderFeeSharesByOrder } from '../venue/prepared-action-store.js';
import { builderFeeVenueAccount, type BuilderFeeStop, type BuilderFeeStore, type LoggedBuilderFee } from './builder-fee-store.js';

export type OurOrders = (
  venueId: string,
  account: UserVenueAccount,
  venueClientOrderIds: readonly string[],
) => Promise<BuilderFeeSharesByOrder>;

/** What is ours of one fill's fee, by the order it belongs to. Null: not an order of ours. */
export function ourPartOf(fill: Pick<UserVenueFill, 'builderFee' | 'venueClientOrderId'>, ours: BuilderFeeSharesByOrder): Amount | null {
  const shares = fill.venueClientOrderId === null ? undefined : ours.get(fill.venueClientOrderId);
  return shares ? splitBuilderFee(fill.builderFee, shares).kept : null;
}

export interface BuilderFeePosterDeps {
  readonly venue: () => Promise<UserVenue>;
  readonly ledger: RecipePoster;
  readonly store: BuilderFeeStore;
  /** The orders of ours among these, each with the parts of its fee that the venue credits to others: only what is left is booked. */
  readonly ourOrders: OurOrders;
  readonly onStop?: (stop: BuilderFeeStop) => void;
  readonly now: () => Date;
  readonly pace?: AccountPace;
}

export interface BuilderFeePosterRun {
  readonly venueId: string;
  readonly accounts: number;
  readonly posted: number;
  readonly refused: number;
  readonly notOurOrder: number;
  readonly unread: readonly { readonly owner: string; readonly subAccount: string | null; readonly code: string }[];
  readonly read: number;
  readonly complete: boolean;
}

/** What is refused for this one booking alone, so the ones after it go on. */
const FILL_REFUSALS: ReadonlySet<string> = new Set(['ledger.asset_unknown', 'ledger.recipe_input_invalid', 'ledger.posting_reversed']);

export function ledgerRefusalCode(error: unknown): string | null {
  if (refusedWith(error, ['ledger.invalid_entry'])) return 'ledger.invalid_entry';
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && FILL_REFUSALS.has(code) ? code : null;
}

class BuilderFeePosterStopped extends Error {
  constructor(
    readonly stop: BuilderFeeStop,
    options: { cause: unknown },
  ) {
    super(
      `builder-fee poster stopped on ${stop.venueId}` +
        (stop.venueAccount ? ` at account ${stop.venueAccount}` : '') +
        (stop.fillId ? `, fill ${stop.fillId}` : '') +
        `: ${stop.code}: ${stop.message}`,
      options,
    );
    this.name = 'BuilderFeePosterStopped';
  }
}

function stopCode(error: unknown): string {
  if (error instanceof VenueRefusalError) return `venue.${error.refusal.code}`;
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && code.length > 0 ? code : 'unknown';
}

/** Books what is ours of one fill and writes it down. A refusal is written down too and tried again; any other failure stops the run. */
export async function bookFee(
  deps: Pick<BuilderFeePosterDeps, 'ledger' | 'store' | 'now'>,
  fee: Omit<LoggedBuilderFee, 'status' | 'refusalCode' | 'ledgerTxId'>,
): Promise<'posted' | 'refused'> {
  const { venueId, fillId, assetId, userId } = fee;
  try {
    const tx = await deps.ledger.postRecipe({
      recipe: 'builderFeeEarn',
      input: { venueId, venueAccount: builderFeeVenueAccount(fee.account), fillId, assetId, amount: formatAmount(fee.amount), userId },
    });
    await deps.store.record({ ...fee, status: 'posted', refusalCode: null, ledgerTxId: tx.id }, deps.now());
    return 'posted';
  } catch (error) {
    const code = ledgerRefusalCode(error);
    if (code === null) throw error;
    await deps.store.record({ ...fee, status: 'refused', refusalCode: code, ledgerTxId: null }, deps.now());
    return 'refused';
  }
}

const FAR_FUTURE = new Date('9999-12-31T00:00:00.000Z');

export async function postBuilderFees(deps: BuilderFeePosterDeps): Promise<BuilderFeePosterRun> {
  const at: { venueId: string | null; venueAccount: string | null; fillId: string | null } = {
    venueId: null,
    venueAccount: null,
    fillId: null,
  };
  try {
    const { run, completeAt } = await postAll(deps, at);
    if (completeAt) await deps.store.markComplete(run.venueId, completeAt);
    return run;
  } catch (error) {
    deps.pace?.spoilRound();
    const stop: BuilderFeeStop = {
      venueId: at.venueId ?? 'unknown',
      venueAccount: at.venueAccount,
      fillId: at.fillId,
      code: stopCode(error),
      message: error instanceof Error ? error.message : String(error),
    };
    if (at.venueId !== null) {
      try {
        await deps.store.markStopped(stop, deps.now());
      } catch {}
    }
    deps.onStop?.(stop);
    throw new BuilderFeePosterStopped(stop, { cause: error });
  }
}

async function postAll(
  deps: BuilderFeePosterDeps,
  at: { venueId: string | null; venueAccount: string | null; fillId: string | null },
): Promise<{ run: BuilderFeePosterRun; completeAt: Date | null }> {
  const venue = await deps.venue();
  const venueId = venue.venue.id;
  at.venueId = venueId;
  const accounts = await deps.store.accounts(venueId);
  const taken = deps.pace?.take(accounts, (a) => builderFeeVenueAccount(a.account)) ?? null;
  const due = taken ? taken.due : accounts;
  let posted = 0;
  let refused = 0;
  let notOurOrder = 0;
  const unread: { owner: string; subAccount: string | null; code: string }[] = [];
  for (const { userId, account, since } of due) {
    const venueAccount = builderFeeVenueAccount(account);
    at.venueAccount = venueAccount;
    at.fillId = null;
    let fills;
    try {
      fills = (await venue.fills(account, since)).value;
    } catch (error) {
      if (!(error instanceof VenueRefusalError) || error.refusal.code === 'venue_down') throw error;
      unread.push({ owner: account.owner, subAccount: account.subAccount, code: `venue.${error.refusal.code}` });
      continue;
    }
    const done = new Set(
      (await deps.store.inPeriod(venueId, since, FAR_FUTURE))
        .filter((r) => r.status === 'posted' && r.account.owner === account.owner && r.account.subAccount === account.subAccount)
        .map((r) => r.fillId),
    );
    const todo = fills.filter((fill) => fill.builderFee > 0n && !done.has(fill.fillId));
    const clientIds = [...new Set(todo.map((f) => f.venueClientOrderId).filter((id): id is string => id !== null))];
    const ours = await deps.ourOrders(venueId, account, clientIds);
    for (const fill of todo) {
      at.fillId = fill.fillId;
      const base = {
        venueId,
        fillId: fill.fillId,
        userId,
        account,
        assetId: fill.feeAsset,
        filledAt: fill.filledAt,
      };
      const amount = ourPartOf(fill, ours);
      if (amount === null) {
        await deps.store.record(
          { ...base, amount: fill.builderFee, status: 'not_our_order', refusalCode: null, ledgerTxId: null },
          deps.now(),
        );
        notOurOrder += 1;
        continue;
      }
      if ((await bookFee(deps, { ...base, amount })) === 'posted') posted += 1;
      else refused += 1;
    }
  }
  if (unread.length > 0) deps.pace?.spoilRound();
  const complete = taken === null ? unread.length === 0 : taken.round.ends && (deps.pace?.roundIsClean ?? false);
  const completeAt = complete ? (taken === null ? deps.now() : taken.round.began) : null;
  return {
    run: { venueId, accounts: accounts.length, read: due.length, posted, refused, notOurOrder, unread, complete },
    completeAt,
  };
}
