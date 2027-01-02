/**
 * How much of an open trade its stops really close, decided here for every screen. A stop for a part is told as a part, with what it leaves open: "has a
 * stop" alone sounds like all of it, and somebody walks away from a trade of which most can go.
 */
import type { Dec, Draft, Exit, Known, Position } from '../plug.ts';
import { cmp, div, isDec, mul, plain, round, sub, toAtoms, toStep } from './dec.ts';
import { stopCap, stopNoun } from './stop-words.ts';

type Of = Pick<Position, 'size' | 'stop' | 'fired' | 'guardsRead' | 'guards'>;
export type Cover =
  /** `at`: the one the price meets first. */
  | { readonly is: 'whole'; readonly at: Dec }
  /** `one`: what covers it stands at one price, so the rest can be covered there too. */
  | { readonly is: 'part'; readonly at: Dec; readonly covered: Dec; readonly bare: Dec; readonly one: boolean }
  /** It stands, and the exchange closes the trade by force before it is reached. */
  | { readonly is: 'late'; readonly at: Dec }
  /** It would close all of it, and nobody can count on that (`Exit.unsure`). Never told as protected. */
  | { readonly is: 'unsure'; readonly at: Dec; readonly why: NonNullable<Exit['unsure']> }
  | { readonly is: 'fired' }
  | { readonly is: 'none' }
  /** Nobody may say that it has none. */
  | { readonly is: 'unread' };

/** Count distinct armed prices at the exchange: one that our server holds is named by itself. Two orders at 123 and 123.0 stand at one price. */
export function several(p: Pick<Position, 'guards'> | null | undefined, kind: 'stop' | 'target' = 'stop'): number {
  const prices = new Set(
    p?.guards?.filter((g) => g.kind === kind && g.state === 'armed' && g.rests !== 'ours').map((g) => plain(g.trigger)),
  );
  return prices.size > 1 ? prices.size : 0;
}
/** Our server holds a stop of it. What is set in the app goes to the exchange, so it neither moves that one nor takes its place. */
export const heldByUs = (p: Pick<Position, 'guards'> | null | undefined): boolean =>
  !!p?.guards?.some((g) => g.kind === 'stop' && g.state === 'armed' && g.rests === 'ours');
/** Whether the stop lies past the liquidation, or ahead of it by no more than this share of it, in hundredths of a percent. */
const within = (side: Position['side'], stop: Dec, liquidation: Dec, bps: bigint): boolean => {
  const [at, end] = [toAtoms(stop), toAtoms(liquidation)];
  return (side === 'long' ? at - end : end - at) <= (end * bps) / 10_000n;
};
/** The exchange can come first: past it, at it, or within 0.1%. The same rule as `forcedFirst` in `@intafaced/venue-contracts`; `cover.test.ts` holds them together. */
export const behindEnd = (side: Position['side'], stop: Dec, liquidation: Dec): boolean => within(side, stop, liquidation, 10n);
/** The exchange closes this position before its stop is reached: such a stop protects nothing. Unread or ruled out liquidation says nothing. */
export const comesLate = (p: Pick<Position, 'side' | 'liquidation' | 'unread'>, stop: Dec | null | undefined): boolean =>
  !!stop && p.liquidation != null && !p.unread?.includes('liquidation') && behindEnd(p.side, stop, p.liquidation);
/** What a day of fees can move the liquidation by, at the least: what "Can I walk away?" reckons with (`holdShare`). In hundredths of a percent. */
export const DAY_OF_FEES = 62n;
/** Counts now, and a day of fees can bring the liquidation in front of it. Money and "Can I walk away?" say so too. */
export const comesClose = (p: Pick<Position, 'side' | 'liquidation' | 'unread'>, stop: Dec | null | undefined): boolean =>
  !!stop &&
  p.liquidation != null &&
  !p.unread?.includes('liquidation') &&
  !behindEnd(p.side, stop, p.liquidation) &&
  within(p.side, stop, p.liquidation, DAY_OF_FEES);
/** Where a stop stands that the liquidation threatens, in a trader's words. Null: nothing threatens it. */
export function endSays(
  p: Pick<Position, 'side' | 'liquidation' | 'unread'>,
  stop: Dec | null | undefined,
): 'Below liq. price' | 'Above liq. price' | 'Too close to liq. price' | 'Close to liq. price' | null {
  const late = comesLate(p, stop);
  if (!late && !comesClose(p, stop)) return null;
  const past = cmp(stop!, p.liquidation!) * (p.side === 'long' ? 1 : -1) <= 0;
  return late ? (!past ? 'Too close to liq. price' : p.side === 'long' ? 'Below liq. price' : 'Above liq. price') : 'Close to liq. price';
}
/** "Stop loss below liq. price": what a stop is called that the liquidation comes before. */
export const lateSays = (p: Pick<Position, 'side' | 'liquidation' | 'unread' | 'stop'>): string =>
  `${stopCap(p.side)} ${(endSays(p, p.stop?.trigger) ?? 'Past liq. price').toLowerCase()}`;
/** The stop nearest to where it stands that a day of fees doesn't threaten. Null: the price is past that already, or the liquidation isn't known. */
export function clearOfEnd(p: Pick<Position, 'side' | 'liquidation' | 'unread' | 'mark'>, step: (near: Dec) => Dec): Dec | null {
  if (p.liquidation == null || p.unread?.includes('liquidation')) return null;
  const long = p.side === 'long',
    at = mul(p.liquidation, long ? '1.0075' : '0.9925', long ? 'ceil' : 'floor'),
    stop = toStep(at, step(at), long ? 'ceil' : 'floor');
  return !comesLate(p, stop) && !comesClose(p, stop) && cmp(stop, p.mark) * (long ? 1 : -1) < 0 ? stop : null;
}
/** It is for all of it: whether that protects is another question (`coverOf`). */
export const forAll = ({ covers }: Pick<Exit, 'covers'>): boolean => covers == null || cmp(covers, '1') >= 0;
/** What an exit leaves open of a trade: nothing, unless it closes only a part of it. */
export const bareOf = (exit: Pick<Exit, 'covers' | 'bare'>, size: Dec): Dec =>
  forAll(exit) ? '0' : (exit.bare ?? sub(size, round(mul(exit.covers!, size, 'half-up'), 8, 'half-up')));
export function coverOf({ size, stop, fired, guardsRead, guards }: Of): Cover {
  if (!stop) return fired ? { is: 'fired' } : guardsRead === 'known' ? { is: 'none' } : { is: 'unread' };
  const at = stop.trigger;
  if (forAll(stop)) {
    // Nobody read it, so nobody may say that it protects.
    if (guardsRead !== 'known' && guardsRead !== 'old') return { is: 'unread' };
    return stop.unsure ? { is: 'unsure', at, why: stop.unsure } : { is: 'whole', at };
  }
  const bare = bareOf(stop, size);
  if (cmp(bare, size) >= 0) return { is: 'late', at };
  const armed = guards?.filter((g) => g.kind === 'stop' && g.state === 'armed') ?? [];
  return { is: 'part', at, covered: sub(size, bare), bare, one: armed.every((g) => cmp(g.trigger, at) === 0) };
}
/** Why nobody can count on a stop that would close all of it: the end of a sentence. */
export const unsureSays = ({ why }: Extract<Cover, { is: 'unsure' }>, guard: string): string =>
  why === 'server'
    ? `the ${guard} waits on our server and not at the exchange`
    : why === 'limit'
      ? `a fast move can jump over the ${guard}`
      : `the ${guard} may come after the liquidation`;
/** What its sentence says of a trade that isn't covered (`unprotectedLine`). */
export const saidAs = (cover: Cover | undefined): 'no-stop' | 'late-stop' | 'part-stop' | 'unsure-stop' | 'server-stop' =>
  cover?.is === 'late'
    ? 'late-stop'
    : cover?.is === 'part'
      ? 'part-stop'
      : cover?.is === 'unsure'
        ? cover.why === 'server'
          ? 'server-stop'
          : 'unsure-stop'
        : 'no-stop';
/** "BTC stop loss waits on our server and not at the exchange." `names`: one coin, or several in one phrase. */
export const onOurServer = (names: string, many = false): string =>
  many
    ? `${names} ${stopNoun()}es wait on our server and not at the exchange.`
    : `${names} ${stopNoun()} waits on our server and not at the exchange.`;
/**
 * A sentence made from the exchange's list alone: "Your BTC trade has no stop loss, so up to $600.60 stays behind it." Whoever made it knows of no stop that
 * our server holds, and with one it isn't true. Every amount in it stays, because nobody can count on that stop.
 */
export function knowingOurs(words: string, cover: Cover | undefined): string {
  if (cover?.is === 'unsure' && cover.why === 'server')
    return words
      .replace(/^(\S+) has no stop loss\./, (_, coin: string) => onOurServer(coin))
      .replace(/^The (\S+) stop loss(?:es)? covers? only \S+ of \S+\.(?= |$)/, (_, coin: string) => onOurServer(`Part of the ${coin}`))
      .replace(/ has no stop loss(?=, so up to )/, ' has its stop loss on our server and not at the exchange')
      .replace(/ has a stop loss for only a part of it(?=, so up to )/, ' has part of its stop loss on our server and not at the exchange');
  const has =
    cover?.is === 'unread'
      ? 'no stop loss at the exchange'
      : cover?.is === 'part'
        ? 'a stop loss for only a part of it'
        : cover?.is === 'late'
          ? 'a stop loss that doesn’t clear liquidation'
          : null;
  return has === null ? words : words.replace(/ has no stop loss(?=\.|, so up to )/, ` has ${has}`);
}
/** "122.39 of 130.34 ANT": what has no stop, out of all of it. `size` writes an amount the way the screen does. */
export const openPart = ({ bare }: Extract<Cover, { is: 'part' }>, whole: Dec, coin: string, size: (x: Dec) => string): string =>
  `${size(bare)} of ${size(whole)} ${coin}`;
/** An action at an existing stop needs the latest position, even while an older row is still on screen. */
export function currentPosition(positions: Known<readonly Position[]>, market: Position['market'] | null): Position | undefined {
  return positions.is === 'known' ? positions.value.find((p) => p.market === market) : undefined;
}
/** A proposed stop is a shortcut to review, unlike a price a person enters in the editor. */
export function canOfferFix(positions: Known<readonly Position[]>, fix: Draft): boolean {
  return fix.do !== 'protect' || currentPosition(positions, fix.market)?.guardsRead === 'known';
}
/** This repair is that press: the price stays, and the trade is covered to its end. */
export function coversRest(p: (Of & Pick<Position, 'market'>) | undefined, fix: Draft): boolean {
  const all = p && fix.do === 'protect' && fix.market === p.market && fix.target === 'keep' ? coverAll(p) : null;
  return all?.do === 'protect' && fix.do === 'protect' && isDec(fix.stop) && isDec(all.stop) && cmp(all.stop, fix.stop) === 0;
}
/** Some of it can go although a stop stands there. */
export const isPart = (p: Of): boolean => coverOf(p).is === 'part';
/** It has a stop, and not one that protects all of it for sure. */
export const isWeak = (p: Of): boolean => /part|late|unsure/.test(coverOf(p).is);
/** "6%" of it has a stop. Rounded down, so it never says more than there is. */
export function shareCovered({ covered }: Extract<Cover, { is: 'part' }>, size: Dec): string {
  const [whole = '0'] = mul(div(covered, size, 'floor'), '100', 'floor').split('.');
  return whole === '0' ? 'under 1%' : `${whole}%`;
}
/**
 * What one press sends to cover all of it: the stop at the price where it stands already, for the whole trade. Null: there is no such price, because
 * its stops stand at several, follow the price, or come after the liquidation. Then somebody has to say where.
 */
export function coverAll(p: Of & Pick<Position, 'market'>): Draft | null {
  if (p.guardsRead !== 'known') return null;
  const c = coverOf(p);
  return c.is === 'part' && c.one && !p.stop?.trail ? { do: 'protect', market: p.market, stop: c.at, target: 'keep' } : null;
}
