import { dateTimeFormatter, displayLocale } from '@intafaced/i18n/display';
import { dec, roundScaled, SCALE, str, times } from '../../../data/decimal';
import { num } from '../../../data';
import type { ApiResult } from '../../../shared/api';
import { useResource } from '../../../shared/resource';
import type { PersonalPayApi } from '../pay-api';
import type { ContractEscrowOffer, MethodSchema, Offer, Reputation } from '../schemas';
import { makerSummary, splitDuration } from '../personal/p2p-model';
import { p2pDepth } from '../personal/p2p-depth-copy';
import { windowParts } from '../personal/Settlement';
import { settlementCopy } from '../personal/settlement-copy';
import { boardCopy } from './board-copy';

type Read = ApiResult<Reputation> | null | undefined;

const CENT = SCALE / 100n;

export const priceNow = (offer: Offer): string | null => (offer.priceType === 'fixed' ? offer.price : (offer.resolvedPrice ?? null));

export function fiatLimits(offer: Offer): { min: string; max: string } | null {
  const price = dec(priceNow(offer));
  const min = dec(offer.minAmount);
  const max = dec(offer.maxAmount);
  if (price === null || min === null || max === null) return null;
  const least = times(min, price);
  const cut = roundScaled(least, 2, 'down');
  return { min: str(cut < least ? cut + CENT : cut), max: str(roundScaled(times(max, price), 2, 'down')) };
}

export const personName = (record: Read): string | null => (record?.ok && record.data.handle ? `@${record.data.handle}` : null);

export function initials(name: string): string {
  const parts = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const letters = parts.length > 1 ? parts.slice(0, 2).map((part) => [...part][0]) : [...(parts[0] ?? '')].slice(0, 2);
  return letters.join('').toUpperCase();
}

export function usePersonRecord() {
  const board = boardCopy.useCopy();
  const depth = p2pDepth.useCopy();
  return (record: Read, phone = false): string => {
    if (!record) return '';
    if (!record.ok) return depth.t('traderRecordOff');
    const summary = makerSummary(record.data);
    if (summary.kind === 'new') return depth.t('traderNew');
    const one = new Intl.PluralRules(depth.requestedLocale).select(summary.orders) === 'one';
    const orders = depth.t(one ? 'traderOrdersOne' : 'traderOrdersMany', { n: num.count(summary.orders) });
    if (summary.kind === 'unfinished') return depth.t('traderRecordOpen', { orders });
    const rate = num.share(String(summary.completionRate));
    if (summary.releaseSecs === null) return board.t('recordNoTime', { orders, rate });
    const { unit, major, minor } = splitDuration(summary.releaseSecs);
    const time =
      unit === 'seconds'
        ? depth.t('durSeconds', { s: major })
        : unit === 'minutes'
          ? depth.t('durMinutes', { m: major })
          : depth.t('durHours', { h: major, m: minor ?? 0 });
    return board.t(phone ? 'recordPhone' : 'record', { orders, rate, time });
  };
}

export function useEscrowNames(pay: PersonalPayApi, assets: readonly string[]): (asset: string) => string {
  const { t } = boardCopy.useCopy();
  const asked = [...new Set(assets)].sort();
  const { resource } = useResource(
    async (signal) => {
      const reads = await Promise.all(asked.map(async (asset) => [asset, await pay.contractEscrow(asset, signal)] as const));
      return { ok: true, data: new Map<string, ApiResult<ContractEscrowOffer>>(reads) };
    },
    `pay:p2p-escrow-names:${asked.join(',')}`,
  );
  return (asset) => {
    const read = resource.status === 'ready' ? resource.data.get(asset) : undefined;
    if (!read) return '';
    if (!read.ok || read.data.ledgerEscrow.available) return t('ledgerEscrow');
    return t(read.data.available ? 'contractEscrow' : 'noEscrow');
  };
}

export function useArrival() {
  const { t } = boardCopy.useCopy();
  const settlement = settlementCopy.useCopy();
  return (offer: Offer): string | null => {
    const slow = offer.nonInstantMethods ?? [];
    if (slow.length === 0) return null;
    const seconds = slow.map((entry) => entry.windowSeconds);
    if (seconds.includes(null)) return t('arrivesByDeadline');
    const { unit, count } = windowParts(Math.max(...seconds.map((value) => value ?? 0)));
    return t('arrives', { window: settlement.t(unit, { count: String(count) }) });
  };
}

export const methodNames = (methods: readonly MethodSchema[]): Map<string, string> =>
  new Map(methods.map((method) => [method.methodId, method.label]));

const DAY = { day: 'numeric', month: 'short' } as const;
const dayLocale = () => (displayLocale() === 'en' ? 'en-GB' : undefined);
export const shortDay = (at: string): string => dateTimeFormatter(DAY, dayLocale()).format(new Date(at));
const fullDay = (at: Date, month: 'short' | 'long' = 'short') =>
  dateTimeFormatter({ day: 'numeric', month, year: 'numeric', timeZone: 'UTC' }, dayLocale()).format(at);

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const isoDay = (at: Date) => at.toISOString().slice(0, 10);
const plain = (text: string) => text.trim().toLowerCase().replace(/[.,]/g, '').replace(/\s+/g, ' ');

export const dayText = (iso: string): string => fullDay(new Date(`${iso}T00:00:00.000Z`));

export function readDay(text: string): string | null {
  const iso = ISO_DAY.exec(text.trim());
  if (iso) {
    const at = new Date(`${iso[0]}T00:00:00.000Z`);
    return Number.isFinite(at.getTime()) && isoDay(at) === iso[0] ? iso[0] : null;
  }
  const asked = plain(text);
  const day = /^\d{1,2}/.exec(asked);
  const year = /\d{4}$/.exec(asked);
  if (!day || !year) return null;
  for (let month = 0; month < 12; month++) {
    const at = new Date(Date.UTC(Number(year[0]), month, Number(day[0])));
    if (at.getUTCMonth() === month && [plain(fullDay(at)), plain(fullDay(at, 'long'))].includes(asked.replace(/^0/, ''))) return isoDay(at);
  }
  return null;
}

export function useWindowLeft() {
  const { t } = p2pDepth.useCopy();
  return (milliseconds: number): string => {
    const seconds = Math.floor(milliseconds / 1000);
    const minutes = Math.floor(seconds / 60);
    if (minutes >= 60) return t('durHours', { h: String(Math.floor(minutes / 60)), m: String(minutes % 60) });
    return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
  };
}
