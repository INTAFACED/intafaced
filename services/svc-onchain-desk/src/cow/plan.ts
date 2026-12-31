import { lowerHex } from '@intafaced/feature-kit';
import { NETWORK, type CowOrderWire } from '@intafaced/onchain-desk-contract';
import {
  decodeRepeat,
  decodeStop,
  encodeRepeat,
  encodeStop,
  orderOf,
  type PlanParams,
  type RepeatTerms,
  type StopTerms,
} from '@intafaced/onchain-desk-contract/signed';
import { getAddress, type Address } from 'viem';
import type { RepeatOrder } from '../app.js';
import { DOLLARS, tokenAt, type Token } from '../chain/network.js';
import { ONE } from '../money.js';

/** What the wallet signs and sends stands in the contract package, because the screen holds it against the same. */
export {
  approve,
  balanceCheck,
  encodeRepeat,
  encodeStop,
  fundingCall,
  homeCall,
  homeId,
  invalidateCall,
  planId,
  removeCall,
  removeManyCall,
  revokeCall,
  scheduleId,
  startCalls,
  throughAccount,
  transferCall,
  type Call,
  type PlanParams,
  type RepeatTerms,
  type StopTerms,
} from '@intafaced/onchain-desk-contract/signed';

/** More is refused when an order is made, and an order made elsewhere with a billion parts must not fill our memory. */
export const MOST_PARTS = 1_000;

const MOST_UNITS = 2n ** 112n - 1n;
/** The largest trigger that our contract takes. */
const MOST_TRIGGER = 2n ** 128n - 1n;
const LAST_SECOND = 2 ** 32 - 1;
const BPS = 10_000n;

/** What a customer chooses for a repeated order. Everything else in it follows. */
export type RepeatChoice = Omit<RepeatTerms, 'sellToken' | 'buyToken'> & { readonly sell: Token; readonly buy: Token };
/** The one place where this desk makes the terms of a repeated order. Reading one back goes through here as well. Throws what is wrong. */
export function makeRepeat(c: RepeatChoice, limits: RepeatOrder): RepeatTerms {
  const { sell, buy, ...rest } = c;
  const wrong = (what: string) => new Error(`not an order of this desk: ${what}`);
  if (sell === buy) throw wrong('two equal tokens');
  if (c.sellPerPart <= 0n || c.sellPerPart > MOST_UNITS || c.leastPerPart > MOST_UNITS) throw wrong('amount');
  if (c.parts < 1 || c.parts > MOST_PARTS) throw wrong('parts');
  if (c.openFor < 1 || c.openFor > c.every || c.openFor > limits.maxOpenFor) throw wrong('open time');
  if (c.firstAt + c.every * c.parts > LAST_SECOND) throw wrong('end');
  if (c.toleranceBps > limits.maxToleranceBps) throw wrong('tolerance');
  return { ...rest, sellToken: sell.address, buyToken: buy.address };
}

export type StopChoice = Omit<StopTerms, 'sellToken' | 'buyToken'> & { readonly sell: Token; readonly buy: Token };
/** What the stop is worth at its trigger, in the bought token. */
export const worthAt = (c: Pick<StopChoice, 'sell' | 'buy' | 'sellAmount' | 'trigger'>): bigint =>
  (c.sellAmount * c.trigger * 10n ** BigInt(c.buy.decimals)) / (ONE * 10n ** BigInt(c.sell.decimals));
/** The least it may bring when it sells this far below its trigger, in hundredths of a percent. */
export const leastOf = (worth: bigint, slippageBps: number): bigint => (worth * (BPS - BigInt(slippageBps))) / BPS;
/** The one place where this desk makes the terms of a stop. Reading one back goes through here as well. Throws what is wrong. */
export function makeStop(c: StopChoice): StopTerms {
  const { sell, buy, ...rest } = c;
  const wrong = (what: string) => new Error(`not an order of this desk: ${what}`);
  if (sell === buy) throw wrong('two equal tokens');
  if (c.sellAmount <= 0n || c.sellAmount > MOST_UNITS || c.trigger <= 0n || c.trigger > MOST_TRIGGER) throw wrong('amount');
  if (c.leastAmount <= 0n || c.leastAmount > MOST_UNITS) throw wrong('it brings nothing');
  if (c.leastAmount > worthAt(c)) throw wrong('more than it is worth');
  return { ...rest, sellToken: sell.address, buyToken: buy.address };
}

/** Our contract for stops, as it stands in the events of the chain. */
export const STOP_ORDER: Address = lowerHex(NETWORK.ours.stopOrder);

/**
 * Whether an order buys or sells for its person without them, as the switch that stops everything means it. A stop that sells a coin into dollars
 * gets them out and stays. One that spends dollars at a price opens something.
 */
export const opens = ({ kind, sellToken }: { kind: 'repeat' | 'stop'; sellToken: string }): boolean =>
  kind === 'repeat' || sellToken === DOLLARS.address;

/** What was agreed, read back from the chain. */
export type Terms = ({ kind: 'repeat' } & RepeatTerms) | ({ kind: 'stop' } & StopTerms);

/**
 * Null unless it is an order this desk could have made, word for word: what a customer can choose is read from it, the order is made
 * anew from that alone, and the two must be the same bytes. So an order by another rule than our contracts', or one of a token that we don't
 * list, is not read, and nothing in this service has to think about it. Who is paid is left to `isOwn`.
 */
export function readTerms(params: PlanParams, repeatOrders: readonly RepeatOrder[]): Terms | null {
  const handler = params.handler.toLowerCase();
  const given = params.staticInput.toLowerCase();
  try {
    const limits = repeatOrders.find((r) => r.address.toLowerCase() === handler);
    if (limits !== undefined) {
      const { sellToken, buyToken, ...rest } = decodeRepeat(params.staticInput);
      const [sell, buy] = [tokenAt(sellToken), tokenAt(buyToken)];
      if (sell === undefined || buy === undefined) return null;
      const made = makeRepeat({ ...rest, sell, buy }, limits);
      return encodeRepeat(made) === given ? { kind: 'repeat', ...made } : null;
    }
    if (handler === STOP_ORDER) {
      const { sellToken, buyToken, ...rest } = decodeStop(params.staticInput);
      const [sell, buy] = [tokenAt(sellToken), tokenAt(buyToken)];
      if (sell === undefined || buy === undefined) return null;
      const made = makeStop({ ...rest, sell, buy });
      return encodeStop(made) === given ? { kind: 'stop', ...made } : null;
    }
  } catch {
    // Not terms, or none of ours.
  }
  return null;
}

/** The order at CoW that a stop gives. It is the same from the first second to the last, so it is known before it is ever offered. */
export const orderOfStop = (terms: StopTerms): CowOrderWire =>
  orderOf({
    sellToken: getAddress(terms.sellToken),
    buyToken: getAddress(terms.buyToken),
    wallet: terms.receiver,
    sellUnits: terms.sellAmount,
    buyUnits: terms.leastAmount,
    validTo: terms.validTo,
    appData: terms.appData,
  });

/** The last second at which any part of it can trade. */
export const endOf = (terms: Terms): number =>
  terms.kind === 'stop' ? terms.validTo : terms.firstAt + (terms.parts - 1) * terms.every + terms.openFor - 1;
