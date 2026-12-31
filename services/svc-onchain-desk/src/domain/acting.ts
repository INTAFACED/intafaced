import type { ActingView, Step } from '@intafaced/onchain-desk-contract';
import { getAddress, type Address } from 'viem';
import type { App } from '../app.js';
import { DOLLARS } from '../chain/network.js';
import type { Call } from '../cow/plan.js';
import { linkedOf } from './owners.js';
import { accountStep, endOf, endOfOther, readWallet, upToDate, walletOf } from './plans.js';
import { MOST_RUNNING, ordersOf } from '../store/views.js';

type InOneWallet = ActingView['wallets'][number];
/**
 * Whether an order buys or sells for its person without them, as the switch that stops everything means it. A stop that sells a coin into dollars
 * gets them out and stays. One that spends dollars at a price opens something.
 */
const opens = ({ kind, sellToken }: { kind: 'repeat' | 'stop'; sellToken: string }): boolean =>
  kind === 'repeat' || sellToken === DOLLARS.address;

async function inWallet(app: App, wallet: Address): Promise<InOneWallet> {
  const view = await readWallet(app, wallet).catch((err: unknown) => {
    app.log.warn({ err }, 'what acts by itself in a wallet could not be read');
    return null;
  });
  if (view === null) return { wallet, known: false, runs: [], stays: [], elsewhere: [], settled: false };
  // Also one whose last part alone was cancelled, not the order: when the network replaces blocks from before that part, it can get another price, and
  // with it a second order. One that sold its last part a moment ago is over but for the final block, and `settled` says that.
  const active = view.plans.filter(
    (p) => p.state === 'active' || (p.kind === 'repeat' && p.canStop && !p.settled && p.state !== 'settling'),
  );
  const waits = view.orders.filter((o) => o.mayStillTrade || o.state === 'stored' || o.state === 'open' || o.state === 'cancelling');
  return {
    wallet,
    // An approval that can't be judged means that a block holds something of this wallet that we have not counted.
    known:
      !view.late &&
      active.length < MOST_RUNNING &&
      view.balances.every((b) => b.planApproval !== 'unknown' && b.accountApproval !== 'unknown'),
    runs: active.filter(opens).map(({ id, kind }) => ({ id, kind })),
    stays: [
      ...active.filter((p) => !opens(p)).map(({ id }) => ({ id, why: 'protects' as const })),
      ...waits.map(({ uid }) => ({ id: uid, why: 'waits' as const })),
    ],
    elsewhere: view.elsewhere.map((o) => o.id),
    settled: view.plans.every((p) => active.includes(p) || p.settled || !opens(p)),
  };
}

/** What still acts by itself in every wallet that this person has proven. One that can't be read is never off, and holds up none of the others. */
export async function actingOf(app: App, person: string): Promise<ActingView> {
  const { wallets } = await linkedOf(app, person);
  const all: InOneWallet[] = [];
  for (const { wallet } of wallets) all.push(await inWallet(app, getAddress(wallet)));
  return { isOff: all.every((w) => w.known && w.runs.length === 0 && w.elsewhere.length === 0), wallets: all };
}

/** So many orders end in one transaction. More would not fit into a block with room to spare. */
const AT_ONCE = 40;

/**
 * Ends all of that in one wallet, with one signature: everything goes through the order account in one transaction. Whatever could wake an order that is
 * over as far as we see is ended with them. The wallet's own approvals are lowered after that, and nothing trades if that never happens.
 */
export async function endActing(
  app: App,
  text: string,
  { after, elsewhere = false }: { after?: number | undefined; elsewhere?: boolean | undefined },
): Promise<{ ends: string[]; steps: Step[]; tidy: Step[] }> {
  const { wallet, account } = await walletOf(app, text);
  const head = await upToDate(app, { wallet, account, after });
  const orders = await ordersOf(app, { wallet, account, block: head, at: head.hash });
  const ended = orders.plans.filter((p) => p.agreed && opens({ kind: p.terms.kind, sellToken: p.sell.address }));
  const others = elsewhere ? orders.others : [];
  const { calls, approvals, lower } = await endOf(app, { wallet, account, head }, { ...orders, ended });
  for (const other of others) calls.push(await endOfOther(app, { wallet, account, other, head }));
  const real = calls.filter((c) => c.length > 0);
  const steps: Step[] = [];
  for (let i = 0; i < real.length; i += AT_ONCE) {
    const now: Call[] = real.slice(i, i + AT_ONCE).flat();
    if (i + AT_ONCE >= real.length) now.push(...approvals);
    steps.push(accountStep(labelOf(ended.length, others.length), now));
  }
  return { ends: [...ended, ...others].map((o) => o.id), steps, tidy: lower };
}
const labelOf = (ours: number, others: number): string =>
  others === 0
    ? `End ${ours === 1 ? 'the order that buys or sells' : `all ${ours} orders that buy or sell`} without you, for good. Your stops stay`
    : `End ${ours + others} orders for good, ${others} of them made with other apps. The stops you placed here stay`;
