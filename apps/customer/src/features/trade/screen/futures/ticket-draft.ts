import { useRef, useState } from 'react';
import { isRecord } from '@intafaced/contracts/guards';
import type { VenueTimeInForce } from '@intafaced/contracts/trade-venue-door';
import type { LadderDraft } from './ladder-plan';
import type { LeverageDraft } from './MarginStep';
import { isEntryKind, type EntryKind } from '../../venue/waiting-entry';

const SIZE_UNITS = ['base', 'quote', 'share'] as const;
export type SizeUnit = (typeof SIZE_UNITS)[number];
export const EXIT_UNITS = ['price', 'percent', 'money'] as const;
export type ExitUnit = (typeof EXIT_UNITS)[number];

export interface ExitEntry {
  readonly unit: ExitUnit;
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
}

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
  };
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;
type Kept = readonly (readonly [string, unknown])[];

const MOST_KEPT = 40;
const LONGEST_TEXT = 64;
const nameOf = (owner: string) => `if.venue.ticket.${owner.toLowerCase()}`;
const memory = new Map<string, Kept>();

function tabStore(): Store | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

function keptOf(owner: string, store: Store | null): Kept {
  const name = nameOf(owner);
  try {
    if (store === null) return memory.get(name) ?? [];
    const raw = store.getItem(name);
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((one): one is [string, unknown] => Array.isArray(one) && one.length === 2 && typeof one[0] === 'string')
      : [];
  } catch {
    return memory.get(name) ?? [];
  }
}

const isText = (x: unknown): x is string => typeof x === 'string' && x.length <= LONGEST_TEXT;
const isUnit = (x: unknown): x is SizeUnit => SIZE_UNITS.some((unit) => unit === x);
const isExitUnit = (x: unknown): x is ExitUnit => EXIT_UNITS.some((unit) => unit === x);
const isExit = (x: unknown): x is ExitEntry => isRecord(x) && isExitUnit(x.unit) && isText(x.text);

type KeptDraft = Omit<TicketDraft, 'entersOn' | 'triggerPrice'> & Partial<Pick<TicketDraft, 'entersOn' | 'triggerPrice'>>;

function readable(raw: unknown): raw is KeptDraft {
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
    (leverage.mode === null || leverage.mode === 'isolated' || leverage.mode === 'cross')
  );
}

export function readDraft(owner: string, market: string, store: Store | null = tabStore()): TicketDraft | null {
  const found = keptOf(owner, store).find(([at]) => at === market)?.[1];
  if (!readable(found)) return null;
  const kept = { ...found, entersOn: found.entersOn ?? null, triggerPrice: found.triggerPrice ?? '' };
  return kept.priceTyped && kept.price !== '' ? kept : { ...kept, price: '', priceTyped: false };
}

export function writeDraft(owner: string, market: string, draft: TicketDraft | null, store: Store | null = tabStore()): void {
  const name = nameOf(owner);
  const others = keptOf(owner, store).filter(([at]) => at !== market);
  const next: Kept = draft === null ? others : [...others, [market, draft] as const].slice(-MOST_KEPT);
  memory.set(name, next);
  try {
    store?.setItem(name, JSON.stringify(next));
  } catch {}
}

const sameDraft = (a: TicketDraft, b: TicketDraft): boolean => JSON.stringify(a) === JSON.stringify(b);
const withoutBookPrice = (draft: TicketDraft): TicketDraft => (draft.priceTyped ? draft : { ...draft, price: '' });

export function useTicketDraft(owner: string, market: string, blank: TicketDraft, offers: (draft: TicketDraft) => boolean) {
  const [draft, setDraft] = useState<TicketDraft>(() => {
    const kept = readDraft(owner, market);
    return kept && offers(kept) ? kept : blank;
  });
  const [start] = useState(blank);
  const latest = useRef(draft);
  const lastSent = useRef<TicketDraft | null>(null);
  const edit = (change: Partial<TicketDraft>) => {
    const next = { ...latest.current, ...change };
    latest.current = next;
    const alreadySent = lastSent.current !== null && sameDraft(withoutBookPrice(next), lastSent.current);
    writeDraft(owner, market, alreadySent || sameDraft(next, start) ? null : next);
    setDraft(next);
  };
  const sent = (whole: boolean) => {
    if (whole) {
      latest.current = { ...latest.current, ...NOTHING_ASKED };
      setDraft(latest.current);
    }
    lastSent.current = withoutBookPrice(latest.current);
    writeDraft(owner, market, null);
  };
  return { draft, edit, sent, touched: !sameDraft(draft, start) };
}

const SIDES = 'if.venue.ticket-sides';
type Side = 'buy' | 'sell';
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

export function useMarketSides(): [(market: string) => Side, (market: string, side: Side) => void] {
  const [sides, setSides] = useState(keptSides);
  const latest = useRef(sides);
  return [
    (market) => (Object.hasOwn(sides, market) ? (sides[market] ?? 'buy') : 'buy'),
    (market, side) => {
      if (latest.current[market] === side) return;
      latest.current = { ...latest.current, [market]: side };
      keepSides(latest.current);
      setSides(latest.current);
    },
  ];
}
