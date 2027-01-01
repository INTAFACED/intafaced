import { createHash } from 'node:crypto';
import { createEdgeContext } from '@intafaced/contracts/edge';
import type { PretendFrontDoor } from '@intafaced/feature-test-kit';
import type { IncomingHttpHeaders } from 'node:http';
import { z } from 'zod';
import { WALLET, WALLET_STATUS } from '../people.js';
import type { Somebody } from './people.js';
import { at, door, parsed, yes, type Door } from './wires.js';

/** Whom the bank asks about a person: whether they are who they are, and whether they have shut their own account. */
export interface Identity extends Door {
  /** Shut by themselves, or by the lock that a stolen phone calls for. */
  readonly frozen: Set<string>;
  readonly locked: Set<string>;
  /** Every time that somebody's account was shut, in the order in which it happened. `until` is null while it still is. */
  readonly times: Map<string, { since: number; until: number | null }[]>;
}
const DAY_MS = 86_400_000;
/** Whatever was, was a day earlier: a night has gone by. */
export const aDayOlder = ({ times }: Identity): void => {
  for (const all of times.values())
    for (const one of all) [one.since, one.until] = [one.since - DAY_MS, one.until === null ? null : one.until - DAY_MS];
};
const CAN = ['custody_crypto', 'custody_fiat', 'transfer_crypto', 'transfer_fiat', 'trade_crypto'];
/** Where people sign in, for a service that asks in their own name who they are and which wallet is theirs. */
function signedIn(front: PretendFrontDoor, people: readonly Somebody[]): (headers: IncomingHttpHeaders) => Somebody | undefined {
  const { settings } = front;
  const read = createEdgeContext({
    edgePublicKey: settings.EDGE_PRINCIPAL_PUBLIC_KEY,
    principalLimits: {
      maxLifetimeSeconds: Number(settings.EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS),
      clockSkewSeconds: Number(settings.EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS),
    },
    serviceName: 'money-judge',
  });
  return (headers) => {
    const id = read({ headers }).principal?.userId;
    return people.find((one) => one.id === id);
  };
}
export async function identity(people: readonly Somebody[] = [], front?: PretendFrontDoor): Promise<Identity> {
  const whoIs = front === undefined ? () => undefined : signedIn(front, people);
  const [frozen, locked] = [new Set<string>(), new Set<string>()];
  const since = '2026-12-31T00:00:00.000Z';
  const times = new Map<string, { since: number; until: number | null }[]>();
  const opened = await door(async ({ path, request }) => {
    const url = new URL(path, 'http://identity');
    if (url.pathname === '/trpc/me' || url.pathname === '/trpc/embeddedWallet.status') {
      const me = whoIs(request.headers);
      if (me === undefined) return { status: 401, text: JSON.stringify({ error: { data: { code: 'UNAUTHORIZED' } } }) };
      const wallet = { ...WALLET, address: me.wallet };
      return yes({ result: { data: url.pathname === '/trpc/me' ? { userId: me.id, handle: me.name } : { ...WALLET_STATUS, wallet } } });
    }
    const [, about, who = ''] = /^\/internal\/([a-z-]+)\/(.+)$/.exec(decodeURIComponent(url.pathname)) ?? [];
    switch (about ?? url.pathname) {
      case '/trpc/kyc.gates.read': {
        const userId = at(parsed(url.searchParams.get('input') ?? '{}'), 'userId');
        const capabilities = CAN.map((capability) => ({ capability, state: 'active' }));
        return yes({ result: { data: { userId, mapped: true, capabilities } } });
      }
      // What svc-ledger says of payments for everybody: they go.
      case '/health':
        return yes({ postingEnabled: true });
      case 'account':
        return yes({ userId: who, status: 'active', kycTier: 'full', archived: false });
      case 'security-lock': {
        const is = locked.has(who);
        const [lockedAt, unlocksAt] = is ? [since, '2099-01-01T00:00:00.000Z'] : [null, null];
        return yes({ userId: who, locked: is, lockedAt, setBy: is ? 'self' : null, unlockRequestedAt: null, unlocksAt });
      }
      case 'self-freeze':
        return yes({ userId: who, frozen: frozen.has(who), since: frozen.has(who) ? since : null });
      case 'account-pause': {
        const last = times.get(who)?.at(-1);
        const changedAt = last ? new Date(last.until ?? last.since).toISOString() : null;
        return yes({ userId: who, now: frozen.has(who) || locked.has(who), changedAt });
      }
      case 'bank-freezes': {
        const intervals = (times.get(who) ?? []).map((one) => ({
          sinceMs: String(one.since),
          untilMs: one.until === null ? null : String(one.until),
        }));
        return yes({ userId: who, observedMs: String(Date.now()), intervals });
      }
      case 'handle':
        return yes({ userId: who, handle: `user_${who.slice(0, 6)}` });
      case 'wallet-owners':
        return yes({ wallet: who, owners: people.filter((one) => one.wallet === who).map((one) => one.id) });
      case 'extra-controls':
        return yes({ userId: who, controls: [], allowance: null });
      default:
        return { status: 404, text: '{}' };
    }
  });
  return { ...opened, frozen, locked, times };
}

const RECIPE = z.object({
  recipe: z.string(),
  input: z.looseObject({ paymentId: z.string(), refundId: z.string().optional(), assetId: z.string(), amount: z.string() }),
});
/** What our part of a bill at a shop was booked as. */
export interface Booking {
  readonly recipe: string;
  readonly asset: string;
  readonly amount: string;
}
export interface PretendLedger extends Door {
  /** By what it is for. The same one asked for again is the same booking. */
  readonly booked: ReadonlyMap<string, Booking>;
  /** Asked for a second time as something else. */
  readonly wrong: readonly string[];
}
/** The ledger is asked whether anything may be booked at all, and books our part of what people pay at shops, each once under its own name. */
export async function ledger(listens: { isHeard(): boolean }): Promise<PretendLedger> {
  const [booked, wrong] = [new Map<string, Booking>(), new Array<string>()];
  const opened = await door(async ({ path, body }) => {
    if (path.startsWith('/trpc/balances')) return { status: 200, text: '[]' };
    if (!path.startsWith('/trpc/postRecipe')) return yes({ postingEnabled: true });
    const { recipe, input } = RECIPE.parse(parsed(body));
    const key = `${recipe}:${input.refundId ?? input.paymentId}`;
    const one: Booking = { recipe, asset: input.assetId, amount: input.amount };
    const was = booked.get(key);
    if (was !== undefined && (was.asset !== one.asset || was.amount !== one.amount)) {
      wrong.push(`${key} was booked as ${was.amount} ${was.asset}, and is asked for as ${one.amount} ${one.asset}`);
      return { status: 409, text: '{}' };
    }
    booked.set(key, one);
    const leg = (direction: string) => ({ accountId: `${direction} of ${key}`, assetId: one.asset, amount: one.amount, direction });
    const said = {
      txId: key,
      idempotencyKey: key,
      postedAt: '2027-01-01T00:00:00.000Z',
      entries: [leg('debit'), leg('credit')],
    };
    return listens.isHeard() ? yes(said) : null;
  });
  return { ...opened, booked, wrong };
}

export const TOKEN = '0x000000000000000000000000000000000000d011';
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const CALL = z.object({ id: z.unknown(), method: z.string(), params: z.array(z.unknown()).default([]) });
const word = (n: bigint): string => `0x${n.toString(16).padStart(64, '0')}`;
const BLOCK_MS = 250;
const hexOf = (n: number | bigint): string => `0x${n.toString(16)}`;
export interface PretendNetwork extends Door {
  /** So many cents arrive at an address, in the next block. */
  sends(to: string, cents: bigint): { readonly tx: string };
  /** Where the test bank waits for the money of this person: `bank.pay-in` says how it is made. */
  placeOf(user: string): string;
}
/** A test network with a block every quarter of a second. The beta's own loop writes the balances of filled accounts into it. */
export async function network(listens: { isHeard(): boolean }): Promise<PretendNetwork> {
  const began = Date.now();
  const head = (): number => 1 + Math.floor((Date.now() - began) / BLOCK_MS);
  const sent: { readonly tx: string; readonly to: string; readonly units: bigint; readonly block: number }[] = [];
  const topic = (address: string): string => `0x${address.slice(2).padStart(64, '0')}`;
  const logs = (asked: unknown): unknown => {
    const [from, to] = [Number(at(asked, 'fromBlock')), Math.min(Number(at(asked, 'toBlock')), head())];
    const topics = at(asked, 'topics');
    const whom: unknown = Array.isArray(topics) ? topics[2] : null;
    return sent
      .filter((one) => one.block >= from && one.block <= to && Array.isArray(whom) && whom.includes(topic(one.to)))
      .map((one) => ({
        address: TOKEN,
        topics: [TRANSFER, topic('0x000000000000000000000000000000000000ec5a'), topic(one.to)],
        data: word(one.units),
        blockNumber: hexOf(one.block),
        transactionHash: one.tx,
        logIndex: '0x0',
        removed: false,
      }));
  };
  const [gas, holds, slots] = [new Map<string, string>(), new Map<string, bigint>(), new Map<string, string>()];
  const says = (method: string, [first, second, third]: readonly unknown[]): unknown => {
    const one = String(first).toLowerCase();
    switch (method) {
      case 'web3_clientVersion':
        return 'anvil/0.2.0';
      case 'eth_blockNumber':
        return hexOf(head());
      case 'eth_getLogs':
        return logs(first);
      case 'eth_getBlockByNumber':
        // Only the first block is asked for: its hash says which chain this is.
        return Number(one) === 0 ? { number: '0x0', hash: word(BigInt(began)) } : null;
      case 'eth_getTransactionReceipt': {
        const found = sent.find(({ tx, block }) => tx === one && block <= head());
        return found === undefined ? null : { transactionHash: found.tx, blockNumber: hexOf(found.block), status: '0x1' };
      }
      case 'eth_getCode':
        return '0x6001';
      case 'eth_getBalance':
        return gas.get(one) ?? '0x0';
      case 'anvil_setBalance':
        gas.set(one, String(second));
        return null;
      case 'eth_call':
        return word(holds.get(`0x${String(at(first, 'data')).toLowerCase().slice(-40)}`) ?? 0n);
      case 'web3_sha3': {
        const slot = `0x${createHash('sha256').update(one).digest('hex')}`;
        slots.set(slot, `0x${one.slice(26, 66)}`);
        return slot;
      }
      case 'eth_getStorageAt':
        return word(0n);
      case 'anvil_setStorageAt': {
        const who = slots.get(String(second).toLowerCase());
        if (who !== undefined) holds.set(who, BigInt(String(third)));
        return null;
      }
      default:
        return null;
    }
  };
  const opened = await door(async ({ body }) => {
    const { id, method, params } = CALL.parse(parsed(body));
    const result = says(method, params);
    // Only what the bank asks about money that arrives. The beta's own loop writes here too, and that isn't what is judged.
    if (['eth_blockNumber', 'eth_getLogs', 'eth_getTransactionReceipt'].includes(method) && !listens.isHeard()) return null;
    return yes({ jsonrpc: '2.0', id, result });
  });
  return {
    ...opened,
    placeOf: (user) => `0x${createHash('sha256').update(`INTAFACED TEST partner pay-in:${user}`).digest('hex').slice(24)}`,
    sends: (to, cents) => {
      const tx = `0x${createHash('sha256').update(`${to} ${sent.length} ${began}`).digest('hex')}`;
      sent.push({ tx, to, units: cents * 10_000n, block: head() + 1 });
      return { tx };
    },
  };
}
