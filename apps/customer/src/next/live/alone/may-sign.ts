/**
 * What a wallet may be asked to sign so that a tested idea trades by itself: for each step the one message it is, down to every field. It is signed for
 * play money only, whatever our own service asks for: a real exchange knows none of these messages, and one that it knows is refused here.
 */
import { z } from 'zod';
import type { TypedData } from '@intafaced/onchain-desk-contract';
import { compare, dec, ZERO } from '../../../data/decimal';
import { isPlayMoneyDomain } from '../../../features/protocol/plain';
import type { Dec } from '../../plug';

const ADDRESS = z.string().regex(/^0x[0-9a-f]{40}$/i);
const FIELDS = ['venue', 'owner', 'subAccount', 'signer', 'signerRole', 'kind', 'payload', 'nonce'] as const;
const message = z.strictObject({
  venue: z.string().min(1),
  owner: ADDRESS,
  subAccount: z.string(),
  signer: ADDRESS,
  signerRole: z.literal('owner'),
  kind: z.string(),
  payload: z.string(),
  nonce: z.string().min(1),
});
const open = z.strictObject({ kind: z.literal('create_sub_account'), name: z.string(), subAccountKey: z.string() });
const moves = z.strictObject({
  kind: z.literal('sub_account_transfer'),
  subAccount: ADDRESS,
  direction: z.enum(['into_sub_account', 'out_of_sub_account']),
  // Every amount here was read in dollars, so nothing else may move.
  asset: z.literal('USDC'),
  amount: z.string(),
  moveKey: z.string(),
});
const fee = z.strictObject({ kind: z.literal('approve_builder_fee'), builder: ADDRESS, maxFeeBps: z.string() });
const lets = z.strictObject({
  kind: z.literal('approve_agent'),
  agentAddress: ADDRESS,
  agentName: z.literal('strategy'),
  validUntil: z.string().datetime(),
});
/** It ends a permission and gives none. */
const ends = z.strictObject({ kind: z.literal('revoke_agent'), agentAddress: ADDRESS });
/** The one order here: it closes a trade of an idea that is over, at the price of now, and can't open anything. It costs the fee a close always costs. */
const closes = z.strictObject({
  kind: z.literal('place_order'),
  symbol: z.string(),
  side: z.enum(['buy', 'sell']),
  type: z.literal('market'),
  amount: z.string(),
  price: z.string(),
  timeInForce: z.literal('IOC'),
  reduceOnly: z.literal(true),
  clientOrderKey: z.string(),
  builderFee: z.strictObject({ builder: ADDRESS, feeBps: z.string() }).nullable(),
  /** When the exchange stops taking it, in milliseconds. */
  expiresAfter: z.string().regex(/^\d+$/).optional(),
});

export interface Signer {
  readonly owner: string;
  readonly venue: string;
}
/** `account`: the one beside their own on which it trades. Null: it doesn't stand yet. */
export type Allowed =
  | { readonly step: 'open_account' }
  | { readonly step: 'app_fee'; readonly account: string; readonly builder: string; readonly mostBps: Dec }
  | { readonly step: 'move_money'; readonly account: string; readonly most: Dec }
  | { readonly step: 'let_it_trade'; readonly account: string }
  | {
      readonly step: 'close';
      readonly account: string;
      /** What they were shown: a trade on this market and side, of this size. */
      readonly held: { readonly symbol: string; readonly side: 'long' | 'short'; readonly size: Dec };
      /** Our fee as it is for every trade: whom it goes to, and the most it may be. */
      readonly fee: { readonly to: string; readonly mostBps: Dec } | null;
    }
  | { readonly step: 'bring_back'; readonly account: string; readonly amount: Dec }
  | { readonly step: 'take_back'; readonly account: string; readonly agent: string };

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const upTo = (said: string, most: Dec): boolean => {
  const [a, b] = [dec(said), dec(most)];
  return a !== null && b !== null && compare(a, ZERO) > 0 && compare(a, b) <= 0;
};
const above = (said: string): boolean => {
  const a = dec(said);
  return a !== null && compare(a, ZERO) > 0;
};
/** An idea is let to trade for 90 days at most. Two more are for a clock here that is wrong. */
const LONGEST_MS = 92 * 86_400_000;
const NOT = 'What your wallet would sign isn’t what you were shown. Nothing was signed.';

/** How much a message moves into an account. Null: it moves nothing there. */
export function movesInto(typed: TypedData): Dec | null {
  try {
    const read = moves.safeParse(JSON.parse(String(typed.message['payload'])));
    return read.success && read.data.direction === 'into_sub_account' && above(read.data.amount) ? read.data.amount : null;
  } catch {
    return null;
  }
}
/** Null: it is exactly that. */
export function wrongWith(typed: TypedData, allowed: Allowed, by: Signer): string | null {
  const { domain, types, primaryType } = typed,
    { EIP712Domain: _, ...own } = types as Record<string, readonly { name: string; type: string }[]>,
    declared = own['Action'] ?? [];
  if (!isPlayMoneyDomain(domain.name))
    return 'This would move real money, and ideas don’t trade by themselves with that. Nothing was signed.';
  if (
    primaryType !== 'Action' ||
    Object.keys(own).length !== 1 ||
    declared.length !== FIELDS.length ||
    !FIELDS.every((name, i) => declared[i]?.name === name && declared[i].type === 'string')
  )
    return NOT;
  const said = message.safeParse(typed.message);
  if (!said.success) return NOT;
  const m = said.data;
  if (m.venue !== by.venue) return NOT;
  if (!same(m.owner, by.owner) || !same(m.signer, by.owner))
    return 'This is for another wallet than the one that is open here. Open that one first. Nothing was signed.';
  let payload: unknown;
  try {
    payload = JSON.parse(m.payload);
  } catch {
    return NOT;
  }
  const is = <T extends { kind: string }>(schema: z.ZodType<T>, on: string): T | null => {
    const read = schema.safeParse(payload);
    return read.success && read.data.kind === m.kind && same(m.subAccount, on) ? read.data : null;
  };
  switch (allowed.step) {
    case 'open_account':
      return is(open, '') ? null : NOT;
    case 'app_fee': {
      const x = is(fee, allowed.account);
      return x && same(x.builder, allowed.builder) && upTo(x.maxFeeBps, allowed.mostBps) ? null : NOT;
    }
    case 'move_money': {
      const x = is(moves, '');
      return x && x.direction === 'into_sub_account' && same(x.subAccount, allowed.account) && upTo(x.amount, allowed.most) ? null : NOT;
    }
    case 'let_it_trade': {
      const x = is(lets, allowed.account);
      return x && Date.parse(x.validUntil) - Date.now() <= LONGEST_MS ? null : NOT;
    }
    case 'close': {
      const x = is(closes, allowed.account),
        { symbol, side, size } = allowed.held;
      if (!x || x.symbol !== symbol || x.side !== (side === 'long' ? 'sell' : 'buy') || !upTo(x.amount, size) || !above(x.price))
        return NOT;
      const [ours, may] = [x.builderFee, allowed.fee];
      return !ours || (may && same(ours.builder, may.to) && upTo(ours.feeBps, may.mostBps)) ? null : NOT;
    }
    case 'take_back': {
      const x = is(ends, allowed.account);
      return x && same(x.agentAddress, allowed.agent) ? null : NOT;
    }
    case 'bring_back': {
      const x = is(moves, '');
      return x && x.direction === 'out_of_sub_account' && same(x.subAccount, allowed.account) && upTo(x.amount, allowed.amount)
        ? null
        : NOT;
    }
  }
}
