import { useMemo } from 'react';
import { useRunning } from '../../../shared/running';
import { useSession } from '../../session';
import { createVenueAccountApi, usePolled } from '../../protocol';
import {
  readAllVenueOrders,
  useEventTime,
  useTradingAddress,
  useVenueApi,
  watchAccountMoves,
  watchOrderSettled,
  venueConvertApi,
} from '../../trade';
import type { VenueUp } from '../../trade';
import { useActivity } from './deps';
import type { Refused } from '../../../data/types';
import { usePreferences, type Preferences } from '../../../shared/preferences';
import type { ActivityFilters } from './activity-filter';
import {
  fundingLines,
  oneList,
  partnerAccount,
  partnerLines,
  venueLines,
  venueTransferLines,
  venueWithdrawalLines,
  type SourceKind,
  type SourceLine,
  type VenueOrderHistoryRead,
} from './activity-sources';
import { sourcesCopy } from './activity-sources-copy';
import { dayOf } from './activity-time';
import { answered, coveredOn, namesOf, useWalletTransfers, type Covered, type TransfersOn } from './wallet-transfers';

const READ_EVERY_MS = 15_000;
const FUNDING_DAYS = 31;
const DAY = 24 * 60 * 60 * 1000;
const ALL_FILLS_SINCE = new Date(0).toISOString();

const NO_LINES: SourceLine[] = [];
const NO_ORDERS: readonly VenueOrderHistoryRead[] = [];

type Read<D> = { data: D | null; failure: unknown };
export type Part =
  | { state: 'reading' }
  | { state: 'unread' }
  | ({ state: 'refused' } & Refused)
  | { state: 'off' }
  | {
      state: 'read';
      lines: SourceLine[];
      note: string;
      missing?: boolean;
      /** The wallet's networks that failed to answer just now. */
      failed?: readonly string[];
      /** The wallet's networks nothing here reads, so what moved there is not in the list. */
      elsewhere?: readonly string[];
      covered?: readonly Covered[];
    };

function partOf<D>(read: Read<D>, lines: (data: D) => { lines: SourceLine[]; note: string; missing?: boolean }): Part {
  if (read.data) return { state: 'read', ...lines(read.data) };
  return read.failure ? { state: 'unread' } : { state: 'reading' };
}

function walletPartOf(
  networks: readonly TransfersOn[],
  lines: SourceLine[],
  t: ReturnType<typeof sourcesCopy.useCopy>['t'],
  zone: Preferences['timeZone'],
): Exclude<Part, { state: 'refused' }> {
  if (networks.some(({ state }) => state === 'reading')) return { state: 'reading' };
  const failed = namesOf(networks, 'unread');
  if (failed.length > 0 && !networks.some(({ state }) => state === 'read')) return { state: 'unread' };
  const note = networks.map(({ name, state, height, only }) =>
    state === 'unread'
      ? t('Wallet unread on', { network: name })
      : state === 'unlisted'
        ? t('Wallet unlisted on', { network: name })
        : only
          ? t('Wallet coins read on', { coins: only.coins, network: name, day: dayOf(only.since, zone), height: String(height) })
          : networks.length > 1
            ? t('Wallet read on', { network: name, height: String(height) })
            : t('Wallet read', { height: String(height) }),
  );
  for (const { name, partly } of networks) if (partly) note.push(t('Wallet read partly', { asset: partly, network: name }));
  if (networks.some(({ state }) => state === 'read')) note.push(t('Wallet fees'));
  return {
    state: 'read',
    lines,
    note: note.join(' '),
    missing: failed.length > 0,
    failed,
    elsewhere: namesOf(networks, 'unlisted'),
    covered: coveredOn(networks),
  };
}

const says = (read: { ok: boolean; code?: string; message?: string }, word: string) =>
  !read.ok && `${read.code ?? ''} ${read.message ?? ''}`.includes(word);

export function useActivityReading({
  status,
  chainId,
  owner: given,
  filters,
  source = null,
  includeOrders = true,
}: {
  status: VenueUp | null;
  chainId: number;
  owner?: string | null;
  filters: Pick<ActivityFilters, 'accountId' | 'year' | 'sort'>;
  source?: SourceKind | null;
  includeOrders?: boolean;
}) {
  const { t } = sourcesCopy.useCopy();
  const readTime = useEventTime();
  const { timeZone } = usePreferences();
  const held = useTradingAddress();
  const owner = given === undefined ? held : given;
  const { api } = useSession();
  const venueAccount = useMemo(() => createVenueAccountApi(api), [api]);
  const converts = useMemo(() => venueConvertApi(api), [api]);
  const venue = useVenueApi();
  const venueOn = status !== null;
  const venueName = status?.venue.displayName ?? '';

  const wallet = useWalletTransfers(owner, chainId, READ_EVERY_MS);
  const venueRead = usePolled(
    async (signal) => {
      if (!owner || !venueOn) return null;
      const [fills, deposits, arrivals, withdrawals, conversions, orders, funding] = await Promise.all([
        answered(venue.fills(owner, ALL_FILLS_SINCE, signal), signal),
        answered(venueAccount.deposits(owner, signal), signal),
        answered(venue.arrivals(owner, signal), signal),
        answered(venueAccount.withdrawals(owner, signal), signal),
        answered(converts.history(owner, signal), signal),
        includeOrders ? answered(readAllVenueOrders(venue, owner, signal), signal) : { ok: true as const, data: [] },
        includeOrders
          ? answered(venue.fundingPayments(owner, new Date(Date.now() - FUNDING_DAYS * DAY).toISOString(), signal), signal)
          : { ok: true as const, data: null },
      ]);
      const depositsOffered = !says(deposits, 'not_offered');
      const unread = [
        !fills.ok,
        !deposits.ok && depositsOffered,
        !arrivals.ok && !says(arrivals, 'not_offered'),
        !withdrawals.ok,
        !conversions.ok && !says(conversions, 'venue_convert_unwired'),
        !orders.ok,
        !funding.ok,
      ];
      if (!fills.ok && !deposits.ok && !orders.ok) return fills;
      return {
        ok: true as const,
        data: {
          fills: fills.ok ? fills.data.value : [],
          deposits: deposits.ok ? deposits.data.value : [],
          depositsOffered,
          arrivals: arrivals.ok ? arrivals.data.value : says(arrivals, 'not_offered') ? [] : null,
          withdrawals: withdrawals.ok ? withdrawals.data.value : null,
          conversions: conversions.ok ? conversions.data.conversions : [],
          orders: orders.ok ? orders.data : [],
          funding: funding.ok ? (funding.data?.value ?? []) : [],
          missing: unread.some(Boolean),
          asOf: fills.ok ? fills.data.asOf : new Date().toISOString(),
        },
      };
    },
    `activity:venue:${(venueOn && owner) || 'none'}:${includeOrders ? 'orders' : 'records'}`,
    READ_EVERY_MS,
    'foreground',
  );
  const reloadVenue = venueRead.reload;
  useRunning(
    useMemo(() => {
      if (!owner || !venueOn) return { start: () => undefined, stop: () => undefined };
      const who = owner.toLowerCase();
      let stopMoves = () => undefined as void;
      let stopSettled = () => undefined as void;
      return {
        start: () => {
          stopMoves = watchAccountMoves((movedOwner) => {
            if (movedOwner.toLowerCase() === who) reloadVenue();
          });
          stopSettled = watchOrderSettled((settledOwner) => {
            if (settledOwner.toLowerCase() === who) reloadVenue();
          });
        },
        stop: () => {
          stopMoves();
          stopSettled();
        },
      };
    }, [owner, venueOn, reloadVenue]),
  );
  const bank = useActivity({
    accountId: partnerAccount(filters.accountId),
    year: /^\d{4}$/.test(filters.year) ? Number(filters.year) : undefined,
  });

  const walletRows = wallet.lines;
  const venueRows = useMemo(() => {
    const read = venueRead.data;
    if (!read) return [];
    return [
      ...venueLines(read.fills, read.deposits, venueName, read.conversions, read.orders, { includeOrders }),
      ...venueTransferLines(read.arrivals ?? [], venueName),
      ...venueWithdrawalLines(read.withdrawals ?? [], venueName),
      ...fundingLines(read.funding, venueName),
    ];
  }, [venueRead.data, venueName, includeOrders]);
  const partnerItems = bank.status === 'ready' ? bank.data.items : null;
  const partner = useMemo(() => partnerLines(partnerItems ?? []), [partnerItems]);

  const walletPart: Part = owner ? walletPartOf(wallet.networks, walletRows, t, timeZone) : { state: 'off' };
  const venuePart: Part = !owner
    ? { state: 'off' }
    : !venueOn
      ? { state: 'unread' }
      : partOf(venueRead, (read) => ({
          lines: venueRows,
          missing: read.missing,
          note: [
            t('Venue read', { name: venueName, time: readTime(read.asOf) }),
            read.depositsOffered ? null : t('Venue no deposit list', { name: venueName }),
            read.arrivals ? null : t('Venue transfers unread', { name: venueName }),
            read.withdrawals ? null : t('Venue withdrawals unread', { name: venueName }),
          ]
            .filter((sentence) => sentence !== null)
            .join(' '),
        }));
  const partnerPart: Part =
    bank.status === 'loading'
      ? { state: 'reading' }
      : bank.status === 'refused'
        ? { state: 'refused', code: bank.code, gap: bank.gap }
        : bank.status === 'error'
          ? { state: 'unread' }
          : partner.length > 0
            ? { state: 'read', lines: partner, note: t('Partner read', { name: partner[0]!.sourceName }) }
            : { state: 'off' };

  const parts = { wallet: walletPart, venue: venuePart, partner: partnerPart } as const;
  const asked: Part[] = source ? [parts[source]] : [walletPart, venuePart, partnerPart];
  const shown = (part: Part, rows: SourceLine[]) => (asked.includes(part) && part.state === 'read' ? rows : NO_LINES);
  const [walletShown, venueShown, partnerShown] = [shown(walletPart, walletRows), shown(venuePart, venueRows), shown(partnerPart, partner)];
  const lines = useMemo(
    () => oneList([...walletShown, ...venueShown, ...partnerShown], filters.sort),
    [walletShown, venueShown, partnerShown, filters.sort],
  );
  const retry = () => {
    wallet.reload();
    venueRead.reload();
    if (bank.status === 'error') bank.retry();
  };
  return {
    owner,
    venueName,
    walletChainIds: wallet.networks.map((network) => network.chainId),
    parts,
    asked,
    lines,
    bank,
    retry,
    asOf: venueRead.data?.asOf ?? null,
    venueOrders: venueRead.data?.orders ?? NO_ORDERS,
  };
}
