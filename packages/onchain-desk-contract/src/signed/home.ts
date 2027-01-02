import { decodeFunctionData, isHash, type Address, type Hex } from 'viem';
import { NETWORK } from '../network.js';
import type { Step, WalletView } from '../schemas.js';
import { ACCOUNTS_ABI, COMPOSABLE_ABI } from './abi.js';
import { hexOf, lowerHex } from './hex.js';
import { approve, removeCall, removeManyCall, throughAccount, transferCall, type Call } from './plans.js';

/** So many orders end in one transaction. More would make it so large that a wallet may not get it through. */
const MOST_ENDED = 40;
const { vaultRelayer, poller, accounts, composable } = NETWORK.cow;

const step = (label: string, { target, callData }: Call): Step => ({ label, to: target, data: callData, value: '0', onlyIf: null });
const byAccount = (label: string, calls: readonly Call[]): Step => step(label, { target: accounts, callData: throughAccount(calls) });

/** An amount that no real one can be, so that its place in the data can be found. */
const MARK = 'a5'.repeat(32);
/**
 * The transfer home of one coin with a gap where its amount goes, for a person to fill in when we are gone. The wallet stands right in front of the
 * amount and may end like the mark, so the last place where it fits is the right one: behind it there are only zeros.
 */
export function homeWithoutUs(token: Address, wallet: Address): { token: Address; to: Address; before: Hex; after: string } {
  const data = throughAccount([transferCall(token, { to: wallet, units: BigInt(`0x${MARK}`) })]);
  const at = data.lastIndexOf(MARK);
  return { token, to: accounts, before: hexOf(data.slice(0, at)), after: data.slice(at + MARK.length) };
}
/** The whole transaction that brings so much of one coin home. */
export const homeStep = (
  token: { readonly address: Address; readonly symbol: string },
  how: { to: Address; units: bigint; text: string },
): Step => byAccount(`Bring ${how.text} ${token.symbol} back to your wallet`, [transferCall(token.address, how)]);

/**
 * What a person needs when we are gone: transactions of their own wallet that end everything, and those that bring the money home. It follows from the
 * wallet and the numbers of its orders alone, so whoever has those can make it, and needn't believe anybody.
 *
 * The orders come first. Without the account's approval none of these coins can leave it by an order, whoever made that. The orders are taken out as well,
 * so that no later approval wakes them, and with that CoW fetches nothing more for them. Then both permissions of the wallet itself go: the one that
 * orders on a schedule are fetched with, and the one that every order takes that was signed. All of it, also what is nothing now, because these steps may
 * be kept and used much later.
 */
export function wayHome(wallet: Address, orders: readonly Hex[]): WalletView['withoutUs'] {
  const ids = [...new Set(orders.map(lowerHex))];
  const { tokens } = NETWORK;
  const rest = Array.from({ length: Math.ceil(Math.max(0, ids.length - MOST_ENDED) / MOST_ENDED) }, (_, i) =>
    ids.slice((i + 1) * MOST_ENDED, (i + 2) * MOST_ENDED),
  );
  return {
    end: [
      byAccount(`End every order that sells ${tokens.map((t) => t.symbol).join(' or ')} from your order account, those of other apps too`, [
        ...tokens.map((t) => approve(t.address, vaultRelayer, 0n)),
        ...ids.slice(0, MOST_ENDED).map(removeCall),
        removeManyCall,
      ]),
      ...rest.map((some, i) => byAccount(`Take out the orders after those: part ${i + 1} of ${rest.length}`, some.map(removeCall))),
      ...tokens.map((t) => step(`Take away what CoW Protocol may fetch: ${t.symbol}`, approve(t.address, poller, 0n))),
      ...tokens.map((t) => step(`Take away what orders you signed may take: ${t.symbol}`, approve(t.address, vaultRelayer, 0n))),
    ],
    home: tokens.map((t) => homeWithoutUs(t.address, wallet)),
  };
}

/** The numbers of the orders that these steps take out. What else is in them, or can't be read, says nothing here. */
function takenOut(steps: readonly Pick<Step, 'data'>[]): Hex[] {
  return steps.flatMap(({ data }) => {
    try {
      const { functionName, args } = decodeFunctionData({ abi: ACCOUNTS_ABI, data: hexOf(data) });
      if (functionName !== 'executeOwnHooks') return [];
      return args[0].flatMap((c) => {
        if (c.target.toLowerCase() !== composable.toLowerCase()) return [];
        const call = decodeFunctionData({ abi: COMPOSABLE_ABI, data: c.callData });
        return call.functionName === 'remove' ? [call.args[0]] : [];
      });
    } catch {
      return [];
    }
  });
}
/**
 * The way home of a wallet as the app makes it itself. A service may name more orders than stand on the page, and to take those out as well harms nobody.
 * Nothing else of what it wrote is taken over, neither an address nor a figure.
 */
export function wayHomeOf(wallet: Address, view: Pick<WalletView, 'plans' | 'elsewhere' | 'withoutUs'>): WalletView['withoutUs'] {
  const listed = [
    ...view.plans.filter((p) => p.canStop || !p.settled).map((p) => p.id),
    ...view.elsewhere.filter((o) => o.handler !== null).map((o) => o.id),
  ].filter((id) => isHash(id));
  return wayHome(wallet, [...takenOut(view.withoutUs.end), ...listed]);
}
