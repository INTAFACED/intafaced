import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  decodeAbiParameters,
  encodeFunctionData,
  getAddress,
  http,
  isHex,
  parseAbiItem,
  type Address,
} from 'viem';
import { amountToTokenUnits, completeLogs } from './chain-deposits.js';
import { USDC_SYSTEM_ADDRESS, type CoreWriterAction, type TestVenueSimulator } from './simulator.js';

/**
 * External: Hyperliquid CoreWriter `RawAction` data is one version byte (1), a three-byte action id, then the action's ABI-encoded fields; action 9 is add API wallet `(address, string)`, action 6 is spot send `(address, uint64, uint64)`.
 */

export const CORE_WRITER: Address = '0x3333333333333333333333333333333333333333';
const RAW_ACTION = parseAbiItem('event RawAction(address indexed user, bytes data)');
const ADD_API_WALLET = 9;
const SPOT_SEND = 6;

export function decodeCoreWriterAction(data: string): CoreWriterAction | null {
  if (!/^0x[0-9a-fA-F]*$/.test(data) || data.length < 10) return null;
  const version = Number.parseInt(data.slice(2, 4), 16);
  const action = Number.parseInt(data.slice(4, 10), 16);
  if (version !== 1) return null;
  const fields = `0x${data.slice(10)}` as const;
  try {
    if (action === ADD_API_WALLET) {
      const [agent, name] = decodeAbiParameters([{ type: 'address' }, { type: 'string' }], fields);
      return { kind: 'add_api_wallet', agent: agent.toLowerCase(), name };
    }
    if (action === SPOT_SEND) {
      const [destination, token, wei] = decodeAbiParameters([{ type: 'address' }, { type: 'uint64' }, { type: 'uint64' }], fields);
      return { kind: 'spot_send', destination: destination.toLowerCase(), token: String(token), wei: String(wei) };
    }
    return null;
  } catch {
    return null;
  }
}

export interface CoreWriterLog {
  readonly transactionHash: string;
  readonly logIndex: number;
  readonly user: string;
  readonly data: string;
  readonly removed?: boolean;
}

export function takeCoreWriterLogs(sim: TestVenueSimulator, logs: readonly CoreWriterLog[]) {
  const taken: string[] = [];
  const skipped: { ref: string; reason: string }[] = [];
  for (const log of logs) {
    if (log.removed) continue;
    const ref = `${log.transactionHash.toLowerCase()}:${log.logIndex}`;
    const action = decodeCoreWriterAction(log.data);
    if (!action) {
      skipped.push({ ref, reason: 'not an action the TEST venue takes' });
      continue;
    }
    const outcome = sim.coreWriterAction(log.user, action, ref);
    if (outcome.taken) taken.push(ref);
    else if (outcome.refused) skipped.push({ ref, reason: outcome.refused });
  }
  return { taken, skipped };
}

export interface EvmCreditPayer {
  send(to: string, units: bigint): Promise<string>;
  receipt(hash: string): Promise<boolean | null>;
}

export async function payEvmCredits(input: {
  sim: TestVenueSimulator;
  payer: EvmCreditPayer;
  decimals: number;
  sent: Map<string, string>;
  onError?: (ref: string, err: unknown) => void;
}): Promise<string[]> {
  const { sim, payer, decimals, sent, onError = () => undefined } = input;
  const paid: string[] = [];
  for (const credit of sim.evmCreditsOwed()) {
    try {
      let hash = sent.get(credit.ref);
      if (!hash) {
        hash = await payer.send(credit.to, amountToTokenUnits(credit.amount, decimals));
        sent.set(credit.ref, hash);
      }
      const ok = await payer.receipt(hash);
      if (ok === null) continue;
      if (!ok) {
        sent.delete(credit.ref);
        continue;
      }
      if (sim.evmCreditPaid(credit.ref, hash)) paid.push(credit.ref);
    } catch (err) {
      onError(credit.ref, err);
    }
  }
  return paid;
}

const MINT_FN = parseAbiItem('function mint(address to, uint256 amount)');
const TRANSFER_FN = parseAbiItem('function transfer(address to, uint256 value) returns (bool)');

export interface CoreWriterOptions {
  readonly sim: TestVenueSimulator;
  readonly rpcUrl: string;
  readonly evm?: { readonly token: string; readonly decimals: number };
  readonly pollMs?: number;
  readonly maxIdleMs?: number;
  readonly log?: (line: Record<string, unknown>) => void;
}

export function startCoreWriter(opts: CoreWriterOptions): () => void {
  const host = new URL(opts.rpcUrl).hostname;
  if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host)) {
    throw new Error(`the TEST venue reads a loopback chain only, not ${opts.rpcUrl}`);
  }
  const transport = http(opts.rpcUrl);
  const client = createPublicClient({ transport });
  const log = opts.log ?? (() => undefined);
  let fromBlock = 0n;
  let running = false;
  const system = getAddress(USDC_SYSTEM_ADDRESS);
  const wallet = createWalletClient({ transport, account: system });
  const anvil = createTestClient({ transport, mode: 'anvil' });
  let systemReady = false;
  const evm = opts.evm;
  const evmSent = new Map<string, string>();
  const payer: EvmCreditPayer = {
    async send(to, units) {
      if (!evm) throw new Error('no HyperEVM token is named');
      if (!systemReady) {
        await anvil.impersonateAccount({ address: system });
        await anvil.setBalance({ address: system, value: 10n ** 20n });
        systemReady = true;
      }
      const token: Address = getAddress(evm.token);
      const minted = await wallet.sendTransaction({
        chain: null,
        to: token,
        data: encodeFunctionData({ abi: [MINT_FN], functionName: 'mint', args: [system, units] }),
      });
      await client.waitForTransactionReceipt({ hash: minted });
      return wallet.sendTransaction({
        chain: null,
        to: token,
        data: encodeFunctionData({ abi: [TRANSFER_FN], functionName: 'transfer', args: [getAddress(to), units] }),
      });
    },
    async receipt(hash) {
      if (!isHex(hash)) return false;
      try {
        return (await client.getTransactionReceipt({ hash })).status === 'success';
      } catch {
        return null;
      }
    },
  };
  const baseMs = opts.pollMs ?? 500;
  const maxIdleMs = opts.maxIdleMs ?? (opts.pollMs !== undefined ? baseMs : Math.max(baseMs, 4_000));
  let delayMs = baseMs;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const schedule = () => {
    if (stopped) return;
    timer = setTimeout(() => {
      timer = null;
      void tick().then(schedule);
    }, delayMs);
    timer.unref?.();
  };
  const tick = async () => {
    if (running) return;
    running = true;
    let active = false;
    try {
      const head = await client.getBlockNumber();
      if (head >= fromBlock) {
        const logs = await client.getLogs({ address: CORE_WRITER, event: RAW_ACTION, fromBlock, toBlock: head });
        if (logs.length > 0) active = true;
        const { complete, nextFromBlock } = completeLogs(logs, fromBlock, head);
        const { taken, skipped } = takeCoreWriterLogs(
          opts.sim,
          complete.map((l) => ({
            transactionHash: l.transactionHash ?? '',
            logIndex: l.logIndex ?? 0,
            user: l.args.user ?? '',
            data: l.args.data ?? '0x',
            removed: l.removed,
          })),
        );
        for (const ref of taken) log({ msg: 'test-venue.core-writer.taken', label: 'TEST', ref });
        for (const s of skipped) log({ msg: 'test-venue.core-writer.skipped', label: 'TEST', ...s });
        fromBlock = nextFromBlock;
      }
      if (evm && opts.sim.evmCreditsOwed().length > 0) {
        active = true;
        const paid = await payEvmCredits({
          sim: opts.sim,
          payer,
          decimals: evm.decimals,
          sent: evmSent,
          onError: (ref, err) =>
            log({ msg: 'test-venue.core-writer.evm_unpaid', label: 'TEST', ref, error: err instanceof Error ? err.message : String(err) }),
        });
        for (const ref of paid) log({ msg: 'test-venue.core-writer.evm_paid', label: 'TEST', ref });
      }
    } catch (err) {
      log({ msg: 'test-venue.core-writer.unread', label: 'TEST', error: err instanceof Error ? err.message : String(err) });
    } finally {
      running = false;
      delayMs = active ? baseMs : Math.min(delayMs * 2, maxIdleMs);
    }
  };
  void tick().then(schedule);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
  };
}
