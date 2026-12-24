import { useMemo, useRef, useState } from 'react';
import { isRecord } from '@intafaced/contracts/guards';
import type { VenueTimeInForce } from '@intafaced/contracts/trade-venue-door';
import { useRunning } from '../../../../shared/running';
import type { LadderDraft } from './ladder-plan';
import type { LeverageDraft } from './MarginStep';
import { isEntryKind, type EntryKind } from '../../venue/waiting-entry';
import type { StandingOrder } from '../perps/ticket-defaults';

const SIZE_UNITS = ['base', 'quote', 'share'] as const;
export type SizeUnit = (typeof SIZE_UNITS)[number];
export const EXIT_UNITS = ['price', 'percent', 'money'] as const;
export type ExitUnit = (typeof EXIT_UNITS)[number];

export interface ExitEntry {
  /** 'r' comes only from a typed line: a target as a multiple of what the stop loses, fees included. */
  readonly unit: ExitUnit | 'r';
  readonly text: string;
}

export interface TicketDraft {
  readonly type: 'limit' | 'market';
  readonly entersOn: EntryKind | null;
  readonly triggerPrice: string;
  readonly ladder: boolean;
  readonly ladderDraft: LadderDraft;
  readonly unit: SizeUnit | null;
  readonly typedIn: SizeUnit;
  readonly size: string;
  readonly value: string;
  readonly share: string;
  readonly fromRisk: boolean;
  readonly risk: string;
  readonly price: string;
  readonly priceTyped: boolean;
  readonly adjustPrice: boolean;
  readonly marginAsset: string;
  readonly exitUnit: ExitUnit;
  readonly takeProfit: ExitEntry;
  readonly stopLoss: ExitEntry;
  readonly reduceOnly: boolean;
  readonly label: string;
  readonly tif: VenueTimeInForce | null;
  readonly leverage: LeverageDraft;
  readonly sizeTyped: boolean;
  readonly typeChosen: boolean;
}

export const TYPED_AS = { base: 'size', quote: 'value', share: 'share' } as const satisfies Record<SizeUnit, keyof TicketDraft>;
const SIZE_FIELDS = Object.values(TYPED_AS);

export const NO_EXIT: ExitEntry = { unit: 'price', text: '' };

export const NOTHING_ASKED = {
  ladderDraft: { start: '', end: '', count: '' },
  typedIn: 'base',
  size: '',
  value: '',
  share: '',
  risk: '',
  price: '',
  priceTyped: false,
  triggerPrice: '',
  takeProfit: NO_EXIT,
  stopLoss: NO_EXIT,
  label: '',
  sizeTyped: false,
} as const satisfies Partial<TicketDraft>;

export function blankDraft(type: 'limit' | 'market', marginAsset: string): TicketDraft {
  return {
    type,
    entersOn: null,
    triggerPrice: '',
    ladder: false,
    ladderDraft: { start: '', end: '', count: '' },
    unit: null,
    typedIn: 'base',
    size: '',
    value: '',
    share: '',
    fromRisk: false,
    risk: '',
    price: '',
    priceTyped: false,
    adjustPrice: false,
    marginAsset,
    exitUnit: 'price',
    takeProfit: NO_EXIT,
    stopLoss: NO_EXIT,
    reduceOnly: false,
    label: '',
    tif: null,
    leverage: { times: null, mode: null },
    sizeTyped: false,
    typeChosen: false,
  };
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;
type Kept = readonly (readonly [string, unknown])[];

const MOST_KEPT = 40;
const LONGEST_TEXT = 64;
const DRAFT_FLUSH_MS = 250;
const nameOf = (owner: string) => `if.venue.ticket.${owner.toLowerCase()}`;
const memory = new Map<string, Kept>();
const parsedCache = new Map<string, { store: Store; raw: string | null; kept: Kept }>();
const pendingWrites = new Map<string, { store: Store; beforeRaw: string | null; kept: Kept; timer: ReturnType<typeof setTimeout> }>();
let flushWired = false;

function tabStore(): Store | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

function flushWrite(name: string): void {
  const pending = pendingWrites.get(name);
  if (!pending) return;
  clearTimeout(pending.timer);
  pendingWrites.delete(name);
  try {
    const raw = JSON.stringify(pending.kept);
    pending.store.setItem(name, raw);
    parsedCache.set(name, { store: pending.store, raw, kept: pending.kept });
  } catch {}
}

function flushAllPending(): void {
  for (const name of Array.from(pendingWrites.keys())) flushWrite(name);
}

function ensureFlushOnHide(): void {
  if (flushWired || typeof window === 'undefined') return;
  flushWired = true;
  window.addEventListener('pagehide', flushAllPending);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushAllPending();
    });
  }
}

function keptOf(owner: string, store: Store | null): Kept {
  const name = nameOf(owner);
  try {
    if (store === null) return memory.get(name) ?? [];
    const pending = pendingWrites.get(name);
    if (pending && pending.store === store) {
      const currentRaw = store.getItem(name);
      if (currentRaw === pending.beforeRaw) return pending.kept;
      clearTimeout(pending.timer);
      pendingWrites.delete(name);
    }
    const raw = store.getItem(name);
    const cached = parsedCache.get(name);
    if (cached && cached.store === store && cached.raw === raw) return cached.kept;
    if (raw === null) {
      parsedCache.set(name, { store, raw: null, kept: [] });
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    const kept: Kept = Array.isArray(parsed)
      ? parsed.filter((one): one is [string, unknown] => Array.isArray(one) && one.length === 2 && typeof one[0] === 'string')
      : [];
    parsedCache.set(name, { store, raw, kept });
    return kept;
  } catch {
    return memory.get(name) ?? [];
  }
}

const isText = (x: unknown): x is string => typeof x === 'string' && x.length <= LONGEST_TEXT;
const isUnit = (x: unknown): x is SizeUnit => SIZE_UNITS.some((unit) => unit === x);
const isExitUnit = (x: unknown): x is ExitUnit => EXIT_UNITS.some((unit) => unit === x);
const isExit = (x: unknown): x is ExitEntry => isRecord(x) && (isExitUnit(x.unit) || x.unit === 'r') && isText(x.text);

type LaterField = 'entersOn' | 'triggerPrice' | 'sizeTyped' | 'typeChosen';
type SavedDraft = Omit<TicketDraft, LaterField> & Partial<Pick<TicketDraft, LaterField>>;

function readable(raw: unknown): raw is SavedDraft {
  if (!isRecord(raw) || !isRecord(raw.ladderDraft) || !isRecord(raw.leverage)) return false;
  const { ladderDraft, leverage } = raw;
  return (
    (raw.type === 'limit' || raw.type === 'market') &&
    (raw.entersOn == null || isEntryKind(raw.entersOn)) &&
    (raw.triggerPrice === undefined || isText(raw.triggerPrice)) &&
    [raw.ladder, raw.fromRisk, raw.priceTyped, raw.adjustPrice, raw.reduceOnly].every((x) => typeof x === 'boolean') &&
    [raw.size, raw.value, raw.share, raw.risk, raw.price, raw.marginAsset, raw.label].every(isText) &&
    [ladderDraft.start, ladderDraft.end, ladderDraft.count].every(isText) &&
    (raw.unit === null || isUnit(raw.unit)) &&
    isUnit(raw.typedIn) &&
    isExitUnit(raw.exitUnit) &&
    isExit(raw.takeProfit) &&
    isExit(raw.stopLoss) &&
    (raw.tif === null || raw.tif === 'GTC' || raw.tif === 'IOC' || raw.tif === 'ALO') &&
    (leverage.times === null || isText(leverage.times)) &&
    (leverage.mode === null || leverage.mode === 'isolated' || leverage.mode === 'cross') &&
    [raw.sizeTyped, raw.typeChosen].every((x) => x === undefined || typeof x === 'boolean')
  );
}

export function readDraft(owner: string, market: string, store: Store | null = tabStore()): TicketDraft | null {
  const found = keptOf(owner, store).find(([at]) => at === market)?.[1];
  if (!readable(found)) return null;
  const kept = {
    ...found,
    entersOn: found.entersOn ?? null,
    triggerPrice: found.triggerPrice ?? '',
    sizeTyped: found.sizeTyped ?? SIZE_FIELDS.some((field) => found[field] !== ''),
    typeChosen: found.typeChosen ?? true,
  };
  return kept.priceTyped && kept.price !== '' ? kept : { ...kept, price: '', priceTyped: false };
}

export function writeDraft(owner: string, market: string, draft: TicketDraft | null, store: Store | null = tabStore()): void {
  const name = nameOf(owner);
  const others = keptOf(owner, store).filter(([at]) => at !== market);
  const next: Kept = draft === null ? others : [...others, [market, draft] as const].slice(-MOST_KEPT);
  memory.set(name, next);
  const pending = pendingWrites.get(name);
  if (pending) {
    clearTimeout(pending.timer);
    pendingWrites.delete(name);
  }
  if (!store) return;
  try {
    const raw = JSON.stringify(next);
    store.setItem(name, raw);
    parsedCache.set(name, { store, raw, kept: next });
  } catch {}
}

function writeDraftDeferred(owner: string, market: string, draft: TicketDraft): void {
  const store = tabStore();
  if (!store) return writeDraft(owner, market, draft, null);
  const name = nameOf(owner);
  const others = keptOf(owner, store).filter(([at]) => at !== market);
  const next: Kept = [...others, [market, draft] as const].slice(-MOST_KEPT);
  memory.set(name, next);
  const existing = pendingWrites.get(name);
  const beforeRaw = existing && existing.store === store ? existing.beforeRaw : store.getItem(name);
  if (existing) clearTimeout(existing.timer);
  ensureFlushOnHide();
  const timer = setTimeout(() => flushWrite(name), DRAFT_FLUSH_MS);
  pendingWrites.set(name, { store, beforeRaw, kept: next, timer });
}

export function sameDraft(a: TicketDraft, b: TicketDraft): boolean {
  if (a === b) return true;
  return (
    a.type === b.type &&
    a.entersOn === b.entersOn &&
    a.triggerPrice === b.triggerPrice &&
    a.ladder === b.ladder &&
    a.ladderDraft.start === b.ladderDraft.start &&
    a.ladderDraft.end === b.ladderDraft.end &&
    a.ladderDraft.count === b.ladderDraft.count &&
    a.unit === b.unit &&
    a.typedIn === b.typedIn &&
    a.size === b.size &&
    a.value === b.value &&
    a.share === b.share &&
    a.fromRisk === b.fromRisk &&
    a.risk === b.risk &&
    a.price === b.price &&
    a.priceTyped === b.priceTyped &&
    a.adjustPrice === b.adjustPrice &&
    a.marginAsset === b.marginAsset &&
    a.exitUnit === b.exitUnit &&
    a.takeProfit.unit === b.takeProfit.unit &&
    a.takeProfit.text === b.takeProfit.text &&
    a.stopLoss.unit === b.stopLoss.unit &&
    a.stopLoss.text === b.stopLoss.text &&
    a.reduceOnly === b.reduceOnly &&
    a.label === b.label &&
    a.tif === b.tif &&
    a.leverage.times === b.leverage.times &&
    a.leverage.mode === b.leverage.mode &&
    a.sizeTyped === b.sizeTyped &&
    a.typeChosen === b.typeChosen
  );
}
const withoutBookPrice = (draft: TicketDraft): TicketDraft => (draft.priceTyped ? draft : { ...draft, price: '' });

type Standing = Pick<StandingOrder, 'type' | 'size'>;
const NOTHING_STANDS: Standing = { type: null, size: null };

export function standingSize(draft: TicketDraft, standing: Standing): Standing['size'] {
  return draft.sizeTyped || draft.ladder || draft.fromRisk || draft.reduceOnly ? null : standing.size;
}

function withStanding(draft: TicketDraft, standing: Standing): TicketDraft {
  const type = draft.typeChosen || draft.ladder || draft.entersOn !== null ? draft.type : (standing.type ?? draft.type);
  if (standing.size === null) return { ...draft, type };
  const typedUnit = draft.sizeTyped && draft.typedIn !== 'share' ? draft.typedIn : standing.size.unit;
  const unit = draft.unit ?? typedUnit;
  const size = standingSize(draft, standing);
  if (size === null) return { ...draft, type, unit };
  return { ...draft, type, unit, typedIn: size.unit, size: '', value: '', share: '', [TYPED_AS[size.unit]]: size.amount };
}

export function useHeldWhile<T>(held: boolean, now: T): T {
  const kept = useRef(now);
  if (!held) kept.current = now;
  return kept.current;
}

export interface TicketDraftPlace {
  readonly owner: string;
  readonly market: string;
  readonly blank: TicketDraft;
  readonly offers: (draft: TicketDraft) => boolean;
  readonly standing?: Standing;
}

export function useTicketDraft({ owner, market, blank, offers, standing = NOTHING_STANDS }: TicketDraftPlace) {
  useRunning(useMemo(() => ({ start: () => {}, stop: () => flushWrite(nameOf(owner)) }), [owner]));
  const [draft, setDraft] = useState<TicketDraft>(() => {
    const kept = readDraft(owner, market);
    return kept && offers(kept) ? kept : blank;
  });
  const [start] = useState(blank);
  const asked = (one: TicketDraft): TicketDraft => ({
    ...one,
    sizeTyped: one.sizeTyped && standing.size !== null,
    typeChosen: one.typeChosen && standing.type !== null,
  });
  const same = (a: TicketDraft, b: TicketDraft) => sameDraft(asked(a), asked(b));
  const latest = useRef(draft);
  const lastSent = useRef<TicketDraft | null>(null);
  const edit = (change: Partial<TicketDraft>) => {
    const before = latest.current;
    const next = {
      ...before,
      ...(SIZE_FIELDS.some((field) => field in change) ? { sizeTyped: true } : {}),
      ...('type' in change || change.entersOn || change.priceTyped ? { type: withStanding(before, standing).type, typeChosen: true } : {}),
      ...change,
    };
    latest.current = next;
    const alreadySent = lastSent.current !== null && same(withoutBookPrice(next), lastSent.current);
    if (alreadySent || same(next, start)) writeDraft(owner, market, null);
    else writeDraftDeferred(owner, market, next);
    setDraft(next);
  };
  const sent = (whole: boolean) => {
    if (whole) {
      const { entersOn } = latest.current;
      latest.current = { ...latest.current, ...NOTHING_ASKED, entersOn: standing.type === null ? entersOn : null, typeChosen: false };
      setDraft(latest.current);
    }
    lastSent.current = withoutBookPrice(latest.current);
    writeDraft(owner, market, null);
  };
  return { typed: asked(draft), draft: withStanding(draft, standing), edit, sent, touched: !same(draft, start) };
}

const SIDES = 'if.venue.ticket-sides';
type Side = 'buy' | 'sell';

/** What a person typed into a ticket. The stop they picked on the chart and the risk it sized are not in it: the next pick replaces those. */
export interface HandTyped {
  readonly side: Side;
  /** Their own limit price. Null when the order goes at the market or at the book's price. */
  readonly price: string | null;
  readonly size: { readonly in: SizeUnit; readonly text: string } | null;
  /** Why the order takes no stop from the chart. */
  readonly noStop: 'ladder' | 'waits' | 'reduce' | null;
}

export function handTyped(draft: TicketDraft, side: Side): HandTyped | null {
  const size = draft.fromRisk ? '' : draft[TYPED_AS[draft.typedIn]].trim();
  const price = draft.priceTyped ? draft.price.trim() : '';
  const noStop = draft.ladder ? 'ladder' : draft.entersOn !== null ? 'waits' : draft.reduceOnly ? 'reduce' : null;
  const exits = [draft.takeProfit, ...(draft.fromRisk ? [] : [draft.stopLoss])];
  const others = [draft.label, ...exits.map((exit) => exit.text)];
  if (size === '' && price === '' && noStop === null && others.every((text) => text.trim() === '')) return null;
  return {
    side,
    price: draft.type === 'limit' && price !== '' ? price : null,
    size: size === '' ? null : { in: draft.typedIn, text: size },
    noStop,
  };
}
type Sides = Readonly<Record<string, Side>>;
let sidesInMemory: Sides = {};

function keptSides(): Sides {
  try {
    const store = tabStore();
    if (store === null) return sidesInMemory;
    const raw = store.getItem(SIDES);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed)
      ? Object.fromEntries(Object.entries(parsed).filter((one): one is [string, Side] => one[1] === 'buy' || one[1] === 'sell'))
      : {};
  } catch {
    return sidesInMemory;
  }
}

function keepSides(sides: Sides): void {
  sidesInMemory = sides;
  try {
    tabStore()?.setItem(SIDES, JSON.stringify(sides));
  } catch {}
}

const sideIn = (sides: Sides, market: string): Side => (Object.hasOwn(sides, market) ? (sides[market] ?? 'buy') : 'buy');

/** The order a person has typed in the ticket of a market, read where the ticket keeps it. */
export function typedOrder(owner: string, place: string, symbol: string): HandTyped | null {
  const draft = readDraft(owner, place);
  return draft && handTyped(draft, sideIn(keptSides(), symbol));
}

export function useMarketSides(): [(market: string) => Side, (market: string, side: Side) => void] {
  const [sides, setSides] = useState(keptSides);
  const latest = useRef(sides);
  return [
    (market) => sideIn(sides, market),
    (market, side) => {
      if (latest.current[market] === side) return;
      latest.current = { ...latest.current, [market]: side };
      keepSides(latest.current);
      setSides(latest.current);
    },
  ];
}
