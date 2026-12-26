import { createL1ActionHash } from '@nktkas/hyperliquid/signing';
import { recoverTypedDataAddress, type Hex } from 'viem';
import { d, text } from './decimal.js';
import { cancelOrder, kindOf, placeOrders, setLeverage, type Wire } from './engine.js';
import { ledgerRow } from './ledger.js';
import type { Account, Builder, World } from './world.js';
import { dictOf, isDict, type Dict } from './dict.js';
import { hexOf, sure } from '@intafaced/feature-kit';

/** Signed actions: who signed, whether the venue takes the nonce, and what is done. Signatures are checked with other people's code than the features use. */

export interface Signed {
  readonly action: Dict;
  readonly nonce: number;
  readonly signature: { readonly r: string; readonly s: string; readonly v: number };
  readonly vaultAddress?: string | null;
  readonly expiresAfter?: number | null;
}
/** The venue cannot read it: HTTP 422. */
export class Unreadable extends Error {}

/** What every signed action has. What is inside of the action is looked at by its kind. */
function isSigned(body: Dict): body is Dict & Signed {
  const { action, nonce, signature } = body;
  return (
    isDict(action) && Number.isSafeInteger(nonce) && isDict(signature) && typeof signature.r === 'string' && typeof signature.s === 'string'
  );
}
const rowsIn = (value: unknown): Dict[] => (Array.isArray(value) ? value.filter(isDict) : []);
/** The orders of an action. `placeOrders` answers each one that makes no sense by itself. */
const ordersOf = (action: Dict): Wire[] => (Array.isArray(action.orders) ? action.orders : []);

// ---- what an action looks like ----

interface Field {
  readonly key: string;
  readonly inside?: readonly Field[];
  /** A list of such things. */
  readonly many?: boolean;
  readonly maybe?: boolean;
}
const plain = (...keys: string[]): Field[] => keys.map((key) => ({ key }));
/** External: the keys in the order the venue puts them before it hashes. An unknown key makes an action it cannot read. */
const L1: Readonly<Record<string, readonly Field[]>> = {
  order: [
    ...plain('type'),
    { key: 'orders', many: true, inside: [...plain('a', 'b', 'p', 's', 'r', 't'), { key: 'c', maybe: true }] },
    ...plain('grouping'),
    { key: 'builder', maybe: true, inside: [...plain('b', 'f'), { key: 's', many: true, maybe: true, inside: plain('b', 's') }] },
  ],
  cancel: [...plain('type'), { key: 'cancels', many: true, inside: plain('a', 'o') }],
  cancelByCloid: [...plain('type'), { key: 'cancels', many: true, inside: plain('asset', 'cloid') }],
  updateLeverage: plain('type', 'asset', 'isCross', 'leverage'),
  noop: plain('type'),
};

function shaped(value: unknown, fields: readonly Field[]): Dict {
  if (!isDict(value)) throw new Unreadable();
  const from = value;
  if (Object.keys(from).some((k) => !fields.some(({ key }) => key === k))) throw new Unreadable();
  const out: Dict = {};
  for (const { key, inside, many, maybe } of fields) {
    const v = from[key];
    if (v === undefined) {
      if (!maybe) throw new Unreadable();
      continue;
    }
    if (many && !Array.isArray(v)) throw new Unreadable();
    if (!inside) out[key] = v;
    else out[key] = Array.isArray(v) && many ? v.map((x) => shaped(x, inside)) : shaped(v, inside);
  }
  return out;
}

// ---- who signed ----

/** Signed by the owner's wallet itself, in plain fields. */
const BY_OWNER: Readonly<Record<string, readonly (readonly [name: string, type: string])[]>> = {
  approveAgent: [
    ['hyperliquidChain', 'string'],
    ['agentAddress', 'address'],
    ['agentName', 'string'],
    ['nonce', 'uint64'],
  ],
  approveBuilderFee: [
    ['hyperliquidChain', 'string'],
    ['maxFeeRate', 'string'],
    ['builder', 'address'],
    ['nonce', 'uint64'],
  ],
  usdSend: [
    ['hyperliquidChain', 'string'],
    ['destination', 'string'],
    ['amount', 'string'],
    ['time', 'uint64'],
  ],
};
const PRIMARY: Readonly<Record<string, string>> = {
  approveAgent: 'ApproveAgent',
  approveBuilderFee: 'ApproveBuilderFee',
  usdSend: 'UsdSend',
};
const NOWHERE = `0x${'0'.repeat(40)}` as const;

export async function signerOf({ action, nonce, signature: s, vaultAddress, expiresAfter }: Signed): Promise<string> {
  if (typeof s?.r !== 'string' || typeof s.s !== 'string' || !Number.isSafeInteger(nonce)) throw new Unreadable();
  const signature: Hex = `0x${s.r.slice(2).padStart(64, '0')}${s.s.slice(2).padStart(64, '0')}${Number(s.v).toString(16).padStart(2, '0')}`;
  const type = String(action.type);
  const fields = BY_OWNER[type];
  try {
    if (fields) {
      const primaryType = `HyperliquidTransaction:${sure(PRIMARY[type])}`;
      const message = Object.fromEntries(
        fields.map(([name, kind]) => [name, kind === 'uint64' ? BigInt(String(action[name])) : action[name]]),
      );
      const chainId = Number(action.signatureChainId);
      const domain = { name: 'HyperliquidSignTransaction', version: '1', chainId, verifyingContract: NOWHERE } as const;
      const types = { [primaryType]: fields.map(([name, kind]) => ({ name, type: kind })) };
      return (await recoverTypedDataAddress({ domain, types, primaryType, message, signature })).toLowerCase();
    }
    const connectionId = hexOf(
      createL1ActionHash({
        action,
        nonce,
        ...(vaultAddress ? { vaultAddress: hexOf(vaultAddress) } : {}),
        ...(typeof expiresAfter === 'number' ? { expiresAfter } : {}),
      }),
    );
    const domain = { name: 'Exchange', version: '1', chainId: 1337, verifyingContract: NOWHERE } as const;
    const types = {
      Agent: [
        { name: 'source', type: 'string' },
        { name: 'connectionId', type: 'bytes32' },
      ],
    } as const;
    // 'b' is the test network: an action signed for the main one comes from an address nobody knows.
    return (
      await recoverTypedDataAddress({ domain, types, primaryType: 'Agent', message: { source: 'b', connectionId }, signature })
    ).toLowerCase();
  } catch (error) {
    if (error instanceof Unreadable) throw error;
    // External: a signature that fits nothing still gives some address, and the venue then says it does not exist.
    return NOWHERE;
  }
}

/** The account a signer acts for. An API wallet can trade, but not approve or send money. */
export function accountOf(world: World, signer: string, action: Dict): Account | null {
  const own = world.known(signer);
  if (BY_OWNER[String(action.type)]) return own;
  const now = world.now();
  return [...world.accounts.values()].find((a) => a.agents.now.some((x) => x.address === signer && x.until > now)) ?? own;
}

// ---- doing it ----

const DAY = 86_400_000;
const NONCES_KEPT = 100;
/** What the first transfer to an address without an account costs. */
const NEW_ACCOUNT = d('1');
const err = (response: string): Dict => ({ status: 'err', response });
const DONE: Dict = { status: 'ok', response: { type: 'default' } };
const listed = (type: string, statuses: unknown[]): Dict => ({ status: 'ok', response: { type, data: { statuses } } });

export class Exchange {
  private readonly nonces = new Map<string, Set<number>>();
  constructor(private readonly world: World) {}

  /** What an action is about, for faults and the log: 'entry', 'stop', 'close' for orders, otherwise its type. */
  static what(action: Dict): string {
    const first = action.type === 'order' ? ordersOf(action)[0] : undefined;
    return first?.t ? kindOf(first) : String(action.type);
  }
  /** Reads an action the way the venue does, with its keys in the venue's order. */
  static read(body: Record<string, unknown>): Signed {
    if (!isSigned(body)) throw new Unreadable();
    const { action } = body;
    const type = String(action.type);
    if (BY_OWNER[type]) return body;
    const shape = L1[type];
    if (!shape) throw new Unreadable();
    return { ...body, action: shaped(action, shape) };
  }

  /**
   * External ("Nonces and API wallets"): the 100 highest of each signer are remembered. A new one must be unused, higher than the lowest of
   * them, and between two days ago and a day ahead by the venue's clock.
   */
  private nonceProblem(account: Account, signer: string, nonce: number): string | null {
    const used = this.nonces.get(signer) ?? new Set<number>();
    this.nonces.set(signer, used);
    const no = (what: string, why: string): string => {
      this.world.note(what, account, { text: why });
      return why;
    };
    if (used.has(nonce)) return no('nonce already used', `Invalid nonce: duplicate nonce ${nonce}`);
    const now = this.world.now();
    if (nonce <= now - 2 * DAY || nonce >= now + DAY)
      return no('nonce refused', `Invalid nonce: ${nonce} is too far from the current time`);
    if (used.size >= NONCES_KEPT) {
      const lowest = Math.min(...used);
      if (nonce < lowest) return no('nonce refused', `Invalid nonce: ${nonce} is lower than every nonce remembered`);
      used.delete(lowest);
    }
    used.add(nonce);
    return null;
  }

  /** At one stroke. The signer is known by now, because finding it takes time and the world must not wait. */
  perform({ action, nonce, expiresAfter }: Signed, signer: string): Dict {
    const { world } = this;
    const type = String(action.type);
    const account = accountOf(world, signer, action);
    if (!account)
      return err(
        BY_OWNER[type] ? `Must deposit before performing actions. User: ${signer}` : `User or API Wallet ${signer} does not exist.`,
      );
    if (typeof expiresAfter === 'number' && expiresAfter < world.now()) {
      world.note('action expired', account, { text: Exchange.what(action) });
      return err('Action expired.');
    }
    const problem = this.nonceProblem(account, signer, nonce);
    if (problem) return err(problem);
    return world.step(() => this.done(account, type, action));
  }

  private done(account: Account, type: string, action: Dict): Dict {
    const { world } = this;
    switch (type) {
      case 'order': {
        const { b, f, s } = dictOf(action.builder);
        const its: Builder | null = isDict(action.builder)
          ? {
              address: String(b).toLowerCase(),
              fee: Number(f),
              shares: rowsIn(s).map((part) => ({ address: String(part.b).toLowerCase(), share: Number(part.s) })),
            }
          : null;
        return listed('order', placeOrders(world, { account, wires: ordersOf(action), grouping: String(action.grouping), builder: its }));
      }
      case 'cancel':
        return listed(
          'cancel',
          rowsIn(action.cancels).map(({ a, o }) =>
            cancelOrder(world, account, (x) => x.oid === o && x.coin === world.markets[Number(a)]?.name),
          ),
        );
      case 'cancelByCloid':
        return listed(
          'cancel',
          rowsIn(action.cancels).map(({ asset, cloid }) =>
            cancelOrder(world, account, (x) => x.cloid === String(cloid).toLowerCase() && x.coin === world.markets[Number(asset)]?.name),
          ),
        );
      case 'updateLeverage': {
        const why = setLeverage(world, {
          account,
          coin: world.markets[Number(action.asset)]?.name ?? '',
          value: Number(action.leverage),
          isCross: action.isCross === true,
        });
        return why ? err(why) : DONE;
      }
      case 'approveAgent': {
        const [name, address] = [String(action.agentName ?? ''), String(action.agentAddress).toLowerCase()];
        // A name stands for one wallet: approving another one under it takes the first one's right away.
        const others = account.agents.now.filter((a) => a.name !== name);
        account.agents.set(world.change, [...others, { name, address, until: world.now() + 180 * DAY }]);
        world.note('agent approved', account, { text: address });
        return DONE;
      }
      case 'approveBuilderFee': {
        const [builder, rate] = [String(action.builder).toLowerCase(), String(action.maxFeeRate)];
        if (!/^\d+(\.\d+)?%$/.test(rate)) return err('Invalid builder fee rate.');
        // Tenths of a basis point, as orders carry it.
        world.approveBuilder(account.address, builder, Number(d(rate.slice(0, -1)) / 10n ** 15n));
        world.note('builder approved', account, { text: `${builder} ${rate}` });
        return DONE;
      }
      case 'usdSend': {
        const [to, amount] = [String(action.destination).toLowerCase(), d(String(action.amount))];
        const free = world.crossValue(account) - world.crossMargin(account);
        if (amount <= 0n || amount > free) return err('Insufficient balance for withdrawal.');
        // The first transfer to an address without an account costs a dollar, and it comes out of what arrives. Both sides list it.
        const fee = world.known(to) ? 0n : NEW_ACCOUNT;
        // A guess: what happens to less than the fee was never seen.
        if (amount < fee) return err('Insufficient balance for withdrawal.');
        const row = ledgerRow('internalTransfer', { user: account.address, usdc: `-${text(amount)}`, fee: text(fee), other: to });
        const hash = world.hash();
        world.moveMoney(account.address, { usdc: `-${text(amount)}`, delta: row, hash });
        world.moveMoney(to, { usdc: text(amount - fee), delta: row, hash });
        return DONE;
      }
      default:
        return DONE;
    }
  }
}
export const isOwnerAction = (type: string): boolean => BY_OWNER[type] !== undefined;
