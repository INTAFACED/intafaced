import type { ProtectedAccountPlace } from '@intafaced/contracts/protocol-protected-account-procedures';
import {
  createPublicClient,
  createTestClient,
  encodeFunctionData,
  erc20Abi,
  formatUnits,
  getAddress,
  http,
  parseAbi,
  parseEther,
  parseUnits,
  toHex,
  type Address,
} from 'viem';
import { refusal } from './warnings.js';

/** One order takes at most about 0.0035: four times its fee, which the wallet gives the main key. Little, because it counts as money they have. */
const LOW = parseEther('0.005');
const FILLED = parseEther('0.01');
/** So often a day one person's wallets are filled: hundreds of orders, and no mint. In memory, for a network that is ours and worth nothing. */
const FILLS_A_DAY = 5;
const DAY_MS = 86_400_000;
const HERE = ['127.0.0.1', 'localhost', '[::1]'];

/** Enough to see a limit of $2,000 a day hold. */
export const FILLS = '3000';
const DOLLAR_FILLS_A_DAY = 5;
/** Who asks the test coin for more. Nobody has its key: only a practice network lets it act without one. */
const GIVER = getAddress(`0x${'d0'.repeat(20)}`);
const MINT = parseAbi(['function mint(address to, uint256 amount)']);
const MINED_MS = 20_000;

/**
 * Coins for the network's fee, until so many lie there. They are sent like any other payment: a balance that is written over takes along what somebody
 * is sending in that moment, and lies there without anybody having sent it. Says how many lie there then, which is never fewer than before.
 */
async function fillUpTo(node: string, address: Address, upTo: bigint): Promise<bigint> {
  const client = createPublicClient({ transport: http(node), pollingInterval: 250 });
  const has = await client.getBalance({ address });
  if (has >= upTo) return has;
  const giver = createTestClient({ mode: 'anvil', transport: http(node) });
  await giver.setBalance({ address: GIVER, value: (upTo - has) * 2n + parseEther('1') });
  await giver.impersonateAccount({ address: GIVER });
  const hash = await client.request<{ Method: 'eth_sendTransaction'; Parameters: [object]; ReturnType: `0x${string}` }>({
    method: 'eth_sendTransaction',
    params: [{ from: GIVER, to: address, value: toHex(upTo - has) }],
  });
  const { status } = await client.waitForTransactionReceipt({ hash, timeout: MINED_MS });
  if (status !== 'success') throw new Error('the coins for the fee didn’t arrive');
  return upTo;
}

/** `on` takes a node on this machine only, whose coins we make ourselves. Blank: nobody gets any. */
export function practiceFromSetting(value: 'on' | undefined, node: string): boolean {
  if (value === undefined) return false;
  if (!HERE.includes(new URL(node).hostname))
    throw new Error('PROTOCOL_ACCOUNT_KEEPER_PRACTICE needs a network of ours on this machine. Refusing to boot.');
  return true;
}

async function isPractice(client: { request(asked: { method: 'web3_clientVersion' }): Promise<string> }): Promise<void> {
  const version = await client.request({ method: 'web3_clientVersion' });
  if (!/^anvil\//i.test(version)) throw new Error('that node is no practice network');
}

/**
 * On a practice network of ours nobody can buy the coins for the network's fee, so whoever begins to use protected money finds them in their own wallet. The
 * main key gets none: as for real, the wallet pays for it. The node itself is asked whether it is a practice network, and any other gives nothing.
 */
export function practiceFees({
  node,
  walletsOf,
  now = Date.now,
}: {
  node: string;
  walletsOf: (userId: string) => Promise<readonly string[]>;
  now?: () => number;
}) {
  const client = createPublicClient({ transport: http(node) });
  const filled = new Map<string, readonly number[]>();
  const running = new Map<string, Promise<void>>();
  async function fill(userId: string): Promise<void> {
    for (const address of (await walletsOf(userId)).map((one) => getAddress(one))) {
      if ((await client.getBalance({ address })) >= LOW) continue;
      const today = (filled.get(userId) ?? []).filter((at) => at > now() - DAY_MS);
      if (today.length >= FILLS_A_DAY) return;
      await isPractice(client);
      // Counted before it is given: an answer that got lost must not make it free.
      filled.set(userId, [...today, now()]);
      await fillUpTo(node, address, FILLED);
    }
  }
  /** One at a time for each person: whoever asks meanwhile gets the answer of the one that runs. */
  return (userId: string): Promise<void> => {
    const now_ = running.get(userId) ?? fill(userId).finally(() => running.delete(userId));
    running.set(userId, now_);
    return now_;
  };
}

/**
 * While somebody has frozen their account or stopped payments, the wallet we made with them gives nothing away, so the fee for their main key isn't paid by it either. A stop
 * and the way back still have to reach the network: on a practice network of ours the key finds the coins there. They are worth nothing, and nothing of
 * the person moves. Enough for eight times what this one costs, so that a busy network is no reason to ask again. Null: this person got as many as there
 * are for a day.
 */
export function practiceKeyFees({ node, now = Date.now }: { node: string; now?: () => number }) {
  const client = createPublicClient({ transport: http(node) });
  const given = new Map<string, readonly number[]>();
  const running = new Map<string, Promise<bigint | null>>();
  interface Needs {
    readonly chainId: number;
    readonly key: Address;
    readonly costs: bigint;
  }
  async function give(userId: string, { chainId, key, costs }: Needs): Promise<bigint | null> {
    if ((await client.getChainId()) !== chainId) return null;
    await isPractice(client);
    const today = (given.get(userId) ?? []).filter((at) => at > now() - DAY_MS);
    if (today.length >= FILLS_A_DAY) return null;
    // Counted before it is given: an answer that got lost must not make it free.
    given.set(userId, [...today, now()]);
    const value = costs * 8n > FILLED ? costs * 8n : FILLED;
    return fillUpTo(node, key, value);
  }
  /** One at a time for each person, as for their wallets: a few pages that ask at once must not use up the day. */
  return (userId: string, needs: Needs): Promise<bigint | null> => {
    const one = `${userId}:${needs.chainId}:${needs.key.toLowerCase()}`;
    const now_ = running.get(one) ?? give(userId, needs).finally(() => running.delete(one));
    running.set(one, now_);
    return now_;
  };
}

/**
 * Dollars to put into a protected account, on that same practice network. Only on a press, because they count in what somebody has. The coin there lets
 * anybody make more of it, so no key and no float of ours is behind this.
 */
export function practiceDollars({
  node,
  places,
  walletsOf,
  now = Date.now,
}: {
  node: string;
  places: () => Promise<readonly ProtectedAccountPlace[]>;
  walletsOf: (userId: string) => Promise<readonly string[]>;
  now?: () => number;
}) {
  const client = createPublicClient({ transport: http(node), pollingInterval: 250 });
  const giver = createTestClient({ mode: 'anvil', transport: http(node) });
  const filled = new Map<string, readonly number[]>();
  /** One after the other for everybody: they all go out from one address. */
  let line: Promise<unknown> = Promise.resolve();
  async function fill(userId: string, chainId: number, wallet: Address): Promise<{ holds: string }> {
    const place = (await places()).find((one) => one.state === 'ready' && one.chainId === chainId);
    const dollar = place?.state === 'ready' ? place.dollars[0] : undefined;
    if (!dollar || (await client.getChainId()) !== chainId)
      throw refusal('PRECONDITION_FAILED', 'protocol.protected_account_no_fill', 'nobody gives dollars there.');
    if (!(await walletsOf(userId)).some((one) => getAddress(one) === wallet))
      throw refusal('FORBIDDEN', 'protocol.protected_account_not_your_wallet', 'that wallet isn’t one we made for this person.');
    const token = getAddress(dollar.token);
    const holds = () => client.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [wallet] });
    const [has, full] = [await holds(), parseUnits(FILLS, dollar.decimals)];
    if (has >= full) return { holds: formatUnits(has, dollar.decimals) };
    const today = (filled.get(userId) ?? []).filter((at) => at > now() - DAY_MS);
    if (today.length >= DOLLAR_FILLS_A_DAY)
      throw refusal('TOO_MANY_REQUESTS', 'protocol.protected_account_filled_today', 'this person got as many as there are for a day.');
    await isPractice(client);
    // Counted before it is given: an answer that got lost must not make it free.
    filled.set(userId, [...today, now()]);
    await giver.setBalance({ address: GIVER, value: parseEther('1') });
    await giver.impersonateAccount({ address: GIVER });
    const data = encodeFunctionData({ abi: MINT, functionName: 'mint', args: [wallet, full - has] });
    const hash = await client.request<{ Method: 'eth_sendTransaction'; Parameters: [object]; ReturnType: `0x${string}` }>({
      method: 'eth_sendTransaction',
      params: [{ from: GIVER, to: token, data }],
    });
    const { status } = await client.waitForTransactionReceipt({ hash, timeout: MINED_MS });
    if (status !== 'success') throw new Error('the test coin made no more of itself');
    return { holds: formatUnits(await holds(), dollar.decimals) };
  }
  return (userId: string, { chainId, wallet }: { chainId: number; wallet: string }): Promise<{ holds: string }> => {
    const mine = line.then(() => fill(userId, chainId, getAddress(wallet)));
    line = mine.catch(() => undefined);
    return mine;
  };
}
