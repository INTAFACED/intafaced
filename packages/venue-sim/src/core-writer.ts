import { createPublicClient, decodeAbiParameters, http, parseAbiItem, type Address } from 'viem';
import { completeLogs } from './chain-deposits.js';
import type { CoreWriterAction, TestVenueSimulator } from './simulator.js';

/**
 * THE TEST VENUE'S CoreWriter (J-wallet-27 #4): what HyperCore does with a HyperEVM contract's action, on the stack's LOCAL
 * TEST chain. TEST ONLY: it reads a loopback anvil node and nothing else.
 *
 * A contract acts on its own venue account by calling CoreWriter (0x3333…3333), which logs `RawAction(user, data)`; the
 * stack puts a TEST CoreWriter there (svc-protocol contracts/pq/TestCoreWriter.sol) that logs exactly that. This reads
 * those logs and hands each action to the simulator for the account of the contract that sent it
 * (`TestVenueSimulator.coreWriterAction`), once per log. `data` is Hyperliquid's encoding: one version byte (1), a
 * three-byte action id, then the action's ABI-encoded fields. Two actions are taken: 9, add API wallet `(address, string)`,
 * and 6, spot send `(address destination, uint64 token, uint64 wei)` (J-wallet-27 #6); any other action, version or a
 * malformed one is skipped and logged, never guessed at, as HyperCore fails one silently. INTAFACED moves nothing and the
 * ledger posts nothing.
 */

export const CORE_WRITER: Address = '0x3333333333333333333333333333333333333333';
const RAW_ACTION = parseAbiItem('event RawAction(address indexed user, bytes data)');
const ADD_API_WALLET = 9;
const SPOT_SEND = 6;

/** One CoreWriter log's payload as an action the TEST venue takes; null for anything else. */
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

/** One `RawAction` log, as the reader takes it. */
export interface CoreWriterLog {
  readonly transactionHash: string;
  readonly logIndex: number;
  readonly user: string;
  readonly data: string;
  readonly removed?: boolean;
}

/** Hands each log's action to the simulator, once per log. Returns what it took, what it skipped and why. */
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

export interface CoreWriterOptions {
  readonly sim: TestVenueSimulator;
  readonly rpcUrl: string;
  readonly pollMs?: number;
  readonly log?: (line: Record<string, unknown>) => void;
}

/** Reads the TEST chain's CoreWriter logs every `pollMs`, from its first block. Returns a stop function. */
export function startCoreWriter(opts: CoreWriterOptions): () => void {
  const host = new URL(opts.rpcUrl).hostname;
  if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host)) {
    throw new Error(`the TEST venue reads a loopback chain only, not ${opts.rpcUrl}`);
  }
  const client = createPublicClient({ transport: http(opts.rpcUrl) });
  const log = opts.log ?? (() => undefined);
  let fromBlock = 0n;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const head = await client.getBlockNumber();
      if (head < fromBlock) return;
      const logs = await client.getLogs({ address: CORE_WRITER, event: RAW_ACTION, fromBlock, toBlock: head });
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
    } catch (err) {
      // The chain may still be starting or restarting: the next pass reads from the same block.
      log({ msg: 'test-venue.core-writer.unread', label: 'TEST', error: err instanceof Error ? err.message : String(err) });
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), opts.pollMs ?? 500);
  timer.unref?.();
  void tick();
  return () => clearInterval(timer);
}
