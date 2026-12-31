import { enter, poolOf, scanConditionWords, scanReading } from '@intafaced/conditions/scan-match';
import type { Row } from '@intafaced/conditions/scan';
import type { ScanAsk } from '@intafaced/contracts/scan-rules';
import type { NotifyService } from '../notify-service.js';
import { coinName } from '../alerts/watches.js';
import type { LookReader, MarketLook } from './market-look.js';
import type { KeptScan, ScanMessage, ScanState, ScanStore } from './store.js';

/**
 * A saved scan that is watched also with the app closed. Every minute each is worked out as the desk's scanner works it out. A market that newly matches
 * is told once, several together in one message, and a scan that never comes to rest is told less often.
 */
export const SCAN_LOOK_EVERY_MS = 60_000;
const DAY_MS = 86_400_000;
/** Between two messages of one scan. What matches in between stands in the next one, if it still does. */
const REST_MS = 5 * 60_000;
/** After this many in a day an hour lies between them. */
const BUSY_AFTER = 12;
const BUSY_REST_MS = 60 * 60_000;
/** More names than this don't fit on a phone. */
const NAMED = 4;

export const SCAN_MATCHED = { kind: 'alert.scan.matched', sourceSubject: 'intafaced.notify.alert.scan.matched' } as const;

/** Whose markets are looked through when it isn't everybody's. Null: that can't be read now. */
export interface OwnMarkets {
  watchlist(userId: string): Promise<ReadonlySet<string> | null>;
  held(userId: string): Promise<ReadonlySet<string> | null>;
}

const mayTell = (rings: readonly number[], now: number): boolean => {
  const last = rings.at(-1);
  return last === undefined || now - last >= (rings.length >= BUSY_AFTER ? BUSY_REST_MS : REST_MS);
};

export function scanMessage({ name, ask, id, rev }: Pick<KeptScan, 'name' | 'ask' | 'id' | 'rev'>, entered: readonly Row[]): ScanMessage {
  const names = entered.map((row) => coinName(row.id)),
    more = names.length - NAMED,
    markets = more > 0 ? `${names.slice(0, NAMED).join(', ')} +${more}` : names.join(', '),
    [first] = entered;
  return {
    key: `${id}:${rev}`,
    titleKey: 'notify.alert.scan.matched.title',
    bodyKey: entered.length === 1 ? 'notify.alert.scan.matched.one.body' : 'notify.alert.scan.matched.many.body',
    params: {
      scan: name,
      markets,
      count: String(names.length),
      reading: first ? ask.when.map((one) => scanReading(first, one, ask.span)).join(', ') : '',
      condition: ask.when.map((one) => scanConditionWords(one, ask.span)).join(', '),
    },
    href: `/trade/futures?symbol=${encodeURIComponent(first?.id ?? 'BTC-PERP')}`,
  };
}

/** What one look makes of one scan. */
export function lookAt(scan: KeptScan, look: MarketLook, mine: ReadonlySet<string> | null): ScanState {
  const { ask, state } = scan,
    now = look.at,
    rings = state.rings.filter((at) => now - at < DAY_MS),
    pool = poolOf(look.rows(ask.span, mine !== null), ask, mine),
    { entered, seen } = enter(pool, ask.when, { ...state, now, mayTell: mayTell(rings, now) });
  if (!entered.length) return { ...state, ...seen, rings };
  return {
    ...seen,
    rings: [...rings, now],
    rang: { at: now, symbols: entered.map((row) => row.id) },
    unsent: scanMessage(scan, entered),
  };
}

export type ScanLooks = { readonly looked: number; readonly told: number; readonly unread: number };

export class ScanWatch {
  private readonly store: ScanStore;
  private readonly notify: Pick<NotifyService, 'create'>;
  private readonly read: LookReader | null;
  private readonly own: OwnMarkets;
  private readonly most: number;
  constructor(uses: {
    readonly store: ScanStore;
    readonly notify: Pick<NotifyService, 'create'>;
    /** Null: nobody can read the markets here. */
    readonly read: LookReader | null;
    readonly own: OwnMarkets;
    readonly most: number;
  }) {
    this.store = uses.store;
    this.notify = uses.notify;
    this.read = uses.read;
    this.own = uses.own;
    this.most = uses.most;
  }

  get kept(): boolean {
    return this.read !== null;
  }
  list(userId: string) {
    return this.store.list(userId);
  }
  watch(userId: string, scan: { readonly scanId: string; readonly name: string; readonly ask: ScanAsk }) {
    return this.store.put({ userId, ...scan }, this.most);
  }
  setActive(userId: string, id: string, active: boolean) {
    return this.store.setActive(userId, id, active);
  }
  remove(userId: string, id: string) {
    return this.store.remove(userId, id);
  }

  async look(): Promise<ScanLooks> {
    const count = { looked: 0, told: 0, unread: 0 };
    if (!this.read) return count;
    const scans = await this.store.active();
    if (!scans.length) return count;
    // First what a stop left behind. Its name is the one it had then, so nobody is told twice.
    for (const scan of scans) if (scan.state.unsent) await this.send(scan, scan.state.unsent);
    const look = await this.read(scans.map((one) => one.ask));
    if (!look) return { ...count, unread: scans.length };
    const mine = new Map<string, ReadonlySet<string> | null>();
    for (const scan of scans) {
      const { which } = scan.ask;
      let markets: ReadonlySet<string> | null = null;
      if (which === 'list' || which === 'held') {
        const key = `${which} ${scan.userId}`;
        if (!mine.has(key)) mine.set(key, await (which === 'list' ? this.own.watchlist(scan.userId) : this.own.held(scan.userId)));
        markets = mine.get(key) ?? null;
        if (!markets) {
          count.unread += 1;
          continue;
        }
      }
      const next = lookAt({ ...scan, state: { ...scan.state, unsent: null } }, look, markets);
      count.looked += 1;
      // Kept before it is told: whoever paused or removed it a moment ago hears nothing.
      if (!(await this.store.looked(scan, next, new Date(look.at))) || !next.unsent) continue;
      await this.send(scan, next.unsent);
      count.told += 1;
    }
    return count;
  }

  private async send({ userId }: KeptScan, { key, titleKey, bodyKey, params, href }: ScanMessage): Promise<void> {
    await this.notify.create({ userId, ...SCAN_MATCHED, titleKey, bodyKey, params, href, sourceIdempotencyKey: key });
  }
}
