import { MemoryBroadcastStore, type BroadcastStore } from './broadcast-store.js';
import { MemoryDepositAddressStore, type DepositAddressStore } from './deposit-address-store.js';
import { parseAmount, parseCustodyLayer, type Amount } from '@intafaced/ledger-client';
import { MemoryChain, UnconfiguredChain, type CryptoChainPort, type MemoryChainPace } from './chain-port.js';
import { parseEvmAssets } from './evm-assets.js';
import { EvmLiveChain } from './evm-chain.js';
import { SignerUnsetError, TestnetSigner, type EvmSigner } from './evm-signer.js';
import { DepositSourceUnsetError, TestnetDepositAddresses, type DepositAddressSource } from './deposit-source.js';
import { VALUE_LEAVING_CAPABILITIES, isUsable, type RailAdapter, type RailCapability } from './rail-adapter.js';
import type { RailRegistry } from './registry.js';

/**
 * RAIL POSTURE — is this deployment allowed to move real money through a rail
 * that is not real?
 *
 * WHY THIS FILE EXISTS. svc-pay shipped with `MemoryChain` wired into
 * `index.ts` unconditionally and `card-sandbox` registered beside it. Both
 * declare `payout`. `withdrawal.create` takes `railId` from the caller and
 * resolves it through `rails.require(railId, 'payout')`, so on any deployment —
 * including a production one — a user could withdraw through a rail whose
 * counterparty is a `Map`. The path would have debited their real ledger
 * balance, written a made-up provider reference into `withdrawals.rail_ref`,
 * posted `withdrawSettle`, and answered `status: 'sent'`.
 *
 * THAT IS THE WORST AVAILABLE BUG IN THIS SERVICE, and it is worse than it
 * sounds, because it is invisible from the inside. Every invariant holds: the
 * journal balances, the boundary account carries the obligation, the double
 * entry is perfect. The only thing missing is the money, and the only thing that
 * would ever notice is a reconciliation against real custody — which is a job
 * that runs later, if at all, and by then the user has been told for days that
 * their withdrawal was sent.
 *
 * THE ANSWER IS MODELLED ON `assertScreeningConfigured` (packages/config), and
 * on purpose: a property the platform claims is asserted at startup, the process
 * refuses to run rather than quietly mislead users about it, and `dev`/`test`
 * are deliberately frictionless because nobody should need a sponsor bank to run
 * a unit test.
 *
 * TWO GATES, NOT ONE:
 *
 *   1. BOOT (`assertRailPosture`) — an enforced environment with a sandbox rail
 *      registered refuses to start. Loud, early, and impossible to miss.
 *   2. RUNTIME (`assertRailMayMoveValue`) — the payout/refund call sites check
 *      again. Boot configuration drifts, adapters get added by later code, and a
 *      guard that only runs once is a guard that only used to run.
 */

export const RAIL_POSTURE_ENFORCED_ENVS = ['staging', 'prod'] as const;

export type ValueMovementPolicy = 'live-only' | 'allow-sandbox';

export interface RailPosture {
  readonly appEnv: string;
  readonly policy: ValueMovementPolicy;
  readonly sandboxOverride: boolean;

  readonly publicCheckoutPolicy: ValueMovementPolicy;
}

export interface RailPostureStatus {
  readonly policy: ValueMovementPolicy;
  readonly live: readonly string[];
  readonly sandbox: readonly string[];
  readonly absent: readonly string[];
  readonly summary: string;
}

export function railPostureStatus(rails: RailRegistry, policy: ValueMovementPolicy = 'allow-sandbox'): RailPostureStatus {
  const live = rails
    .list()
    .filter((a) => a.mode === 'live')
    .map((a) => a.id);
  const sandbox = rails
    .list()
    .filter((a) => a.mode === 'sandbox')
    .map((a) => a.id);
  const absent = rails
    .list()
    .filter((a) => a.mode === 'absent')
    .map((a) => a.id);

  const base =
    sandbox.length === 0
      ? `rails: ${live.length} live [${live.join(', ')}], 0 sandbox`
      : `rails: ${live.length} live [${live.join(', ') || '—'}], ${sandbox.length} SANDBOX [${sandbox.join(', ')}] — ` +
        (policy === 'live-only'
          ? 'sandbox rails are refused for payout and refund'
          : 'SANDBOX RAILS MAY MOVE VALUE. A payout here returns a fabricated reference and nothing leaves.');

  const summary =
    absent.length === 0
      ? base
      : `${base}; ${absent.length} ABSENT [${absent.join(', ')}] — nothing is configured behind these; every call refuses`;

  return { policy, live, sandbox, absent, summary };
}

export class SandboxRailError extends Error {
  constructor(
    readonly appEnv: string,
    readonly sandboxRails: readonly string[],
  ) {
    super(
      `SANDBOX RAILS ARE REGISTERED AND APP_ENV=${appEnv}. Refusing to start.\n\n` +
        `Sandbox rails: ${sandboxRails.join(', ')}\n\n` +
        `Each of these declares \`payout\`, and each has a SIMULATED counterparty. A withdrawal or a ` +
        `merchant payout routed to one of them debits a real ledger balance, returns a provider ` +
        `reference this codebase invented, and reports success. The user is told their money moved. ` +
        `Nothing moved.\n\n` +
        `The books will balance perfectly while this is happening — double entry is satisfied by a ` +
        `fabricated settlement exactly as well as by a real one. The only figure that can tell them ` +
        `apart is the rail boundary account reconciled against actual custody, and by the time that ` +
        `job disagrees, the platform has been lying to users for however long it has been up.\n\n` +
        `THE FIX IS A LIVE RAIL, NOT A FLAG. Write an adapter with a real counterparty, pass the ` +
        `conformance kit (services/svc-pay/src/rails/conformance.ts), and register it. What the owner ` +
        `must obtain for each kind:\n` +
        `  · crypto-native — a chain node/RPC endpoint, custody of outbound signing keys, and a ` +
        `signing service that will not broadcast one business key twice. See ChainNotConfiguredError.\n` +
        `  · card acquiring — a sponsor bank / acquiring BIN. §13 lists this as a socket precisely ` +
        `because it is a commercial relationship, not code. §6.1's endgame is principal membership.\n` +
        `  · bank payout rails — a payment-institution licence or a sponsored BIN-adjacent ` +
        `arrangement, plus the provider's production credentials.\n\n` +
        `IF YOU ARE RUNNING A DELIBERATE SANDBOX in a production-like environment — a pilot, a demo ` +
        `to an investor, a load test — set PAY_ALLOW_SANDBOX_RAILS=true. It is logged at boot on ` +
        `every start, and it is an explicit statement that no user of this deployment is being told ` +
        `anything true about their money leaving.\n\n` +
        `dev and test are deliberately unaffected: the sandbox rails ARE the test fixture there.`,
    );
    this.name = 'SandboxRailError';
  }
}

export function assertRailPosture(rails: RailRegistry, env: Record<string, string | undefined> = process.env): RailPosture {
  const appEnv = env.APP_ENV ?? 'dev';
  const enforced = (RAIL_POSTURE_ENFORCED_ENVS as readonly string[]).includes(appEnv);
  const sandboxOverride = env.PAY_ALLOW_SANDBOX_RAILS === 'true';

  const sandboxRails = rails
    .list()
    .filter((a) => a.mode === 'sandbox')
    .map((a) => a.id);

  if (enforced && !sandboxOverride && sandboxRails.length > 0) {
    throw new SandboxRailError(appEnv, sandboxRails);
  }

  return {
    appEnv,
    policy: enforced && !sandboxOverride ? 'live-only' : 'allow-sandbox',
    sandboxOverride: enforced && sandboxOverride,
    publicCheckoutPolicy: enforced ? 'live-only' : 'allow-sandbox',
  };
}

export type RailNotLiveReason = 'sandbox' | 'absent';

export class SandboxRailRefusal extends Error {
  readonly code = 'pay.rail_not_live';

  constructor(
    readonly railId: string,
    readonly capability: RailCapability,
    readonly reason: RailNotLiveReason = 'sandbox',
  ) {
    super(
      reason === 'absent'
        ? `Rail "${railId}" has NOTHING CONFIGURED BEHIND IT and this deployment refuses ${capability} on it. ` +
            `This is not a sandbox: a sandbox would answer, and answer falsely. This rail will not answer at ` +
            `all — every call to it refuses — so the refusal is raised HERE, before anything is written, ` +
            `rather than after a hold has been placed for a reason that was knowable beforehand. No value ` +
            `has been moved and no hold has been placed.\n\n` +
            `THERE IS NO FLAG FOR THIS. PAY_ALLOW_SANDBOX_RAILS permits a SIMULATION, and there is no ` +
            `simulation here to permit. What is missing is the thing behind the rail — a chain node and ` +
            `signing custody for crypto, a sponsor bank and an acquiring BIN for cards — and §13 lists ` +
            `those as sockets precisely because they are commercial relationships rather than code.`
        : `Rail "${railId}" is a SANDBOX and this deployment refuses ${capability} on a sandbox rail. ` +
            `A ${capability} here would return a provider reference nothing outside this process has ever ` +
            `seen, and the caller would be told value moved when none did. No value has been moved and no ` +
            `hold has been placed.`,
    );
    this.name = reason === 'absent' ? 'AbsentRailRefusal' : 'SandboxRailRefusal';
  }
}

export function assertRailMayMoveValue(adapter: RailAdapter, capability: RailCapability, policy: ValueMovementPolicy): void {
  if (adapter.mode === 'absent') throw new SandboxRailRefusal(adapter.id, capability, 'absent');

  if (policy !== 'live-only') return;
  if (!VALUE_LEAVING_CAPABILITIES.includes(capability)) return;
  if (adapter.mode === 'live') return;
  throw new SandboxRailRefusal(adapter.id, capability);
}

export type PublicCheckoutUnavailableReason = 'sandbox' | 'absent' | 'none-configured' | 'unhealthy' | 'psp-unset';

export type PublicCheckoutUnavailableCode =
  | 'pay.checkout_rail_not_live'
  | 'pay.checkout_rails_unset'
  | 'pay.psp_unset';

export function publicCheckoutUnavailableCode(reason: PublicCheckoutUnavailableReason): PublicCheckoutUnavailableCode {
  if (reason === 'none-configured') return 'pay.checkout_rails_unset';
  if (reason === 'psp-unset') return 'pay.psp_unset';
  return 'pay.checkout_rail_not_live';
}

export class PublicCheckoutUnavailable extends Error {
  readonly code: PublicCheckoutUnavailableCode;

  constructor(
    readonly railId: string | null,
    readonly reason: PublicCheckoutUnavailableReason,
  ) {
    super(
      (railId === null
        ? `No rail can accept a public hosted-checkout payment on this deployment (${reason}). `
        : `Rail "${railId}" cannot accept a public hosted-checkout payment on this deployment (${reason}). `) +
        `No session was opened, no payment row exists, and no payer has been shown a checkout that ` +
        `could not complete.`,
    );
    this.name = 'PublicCheckoutUnavailable';
    this.code = publicCheckoutUnavailableCode(reason);
  }
}

export function assertRailMayAcceptPublicPayment(adapter: RailAdapter, policy: ValueMovementPolicy): void {
  if (adapter.mode === 'absent') throw new PublicCheckoutUnavailable(adapter.id, 'absent');

  if (policy !== 'live-only') return;
  if (adapter.mode === 'live') return;
  throw new PublicCheckoutUnavailable(adapter.id, 'sandbox');
}

export const PUBLIC_CHECKOUT_CAPABILITIES: readonly RailCapability[] = ['authorize', 'capture', 'webhook'];

export type RailSkipReason = 'not-registered' | 'missing-capability' | 'absent' | 'unhealthy' | 'sandbox';

export interface RailDecisionEntry {
  readonly railId: string;
  readonly outcome: 'chosen' | 'skipped';
  readonly reason?: RailSkipReason;
}

export interface PublicCheckoutRailDecision {
  readonly adapter: RailAdapter;
  readonly considered: readonly RailDecisionEntry[];
}

export function selectPublicCheckoutRail(
  rails: RailRegistry,
  preference: readonly string[],
  policy: ValueMovementPolicy,
  now: Date = new Date(),
): RailAdapter {
  return selectPublicCheckoutRailDetailed(rails, preference, policy, now).adapter;
}

export function selectPublicCheckoutRailDetailed(
  rails: RailRegistry,
  preference: readonly string[],
  policy: ValueMovementPolicy,
  now: Date = new Date(),
): PublicCheckoutRailDecision {
  let sawSandbox = false;
  let sawUnhealthy = false;
  let sawAbsent = false;
  const considered: RailDecisionEntry[] = [];

  for (const railId of preference) {
    if (!rails.has(railId)) {
      considered.push({ railId, outcome: 'skipped', reason: 'not-registered' });
      continue;
    }
    const adapter = rails.get(railId);
    if (!PUBLIC_CHECKOUT_CAPABILITIES.every((c) => adapter.capabilities.includes(c))) {
      considered.push({ railId, outcome: 'skipped', reason: 'missing-capability' });
      continue;
    }

    if (adapter.mode === 'absent') {
      sawAbsent = true;
      considered.push({ railId, outcome: 'skipped', reason: 'absent' });
      continue;
    }

    if (!isUsable(adapter, now)) {
      sawUnhealthy = true;
      considered.push({ railId, outcome: 'skipped', reason: 'unhealthy' });
      continue;
    }
    try {
      assertRailMayAcceptPublicPayment(adapter, policy);
    } catch {
      sawSandbox = true;
      considered.push({ railId, outcome: 'skipped', reason: 'sandbox' });
      continue;
    }
    considered.push({ railId, outcome: 'chosen' });
    return { adapter, considered };
  }

  const cardishPref = preference.length > 0 && preference.every((id) => /card|psp|acquirer/i.test(id));
  const collapsed: PublicCheckoutUnavailableReason = sawSandbox
    ? 'sandbox'
    : sawAbsent
      ? cardishPref
        ? 'psp-unset'
        : 'absent'
      : sawUnhealthy
        ? 'unhealthy'
        : 'none-configured';
  throw new PublicCheckoutUnavailable(null, collapsed);
}

export function defaultChainFor(
  env: Record<string, string | undefined> = process.env,
  broadcasts?: BroadcastStore,
  signer?: EvmSigner,
  deposits?: DepositAddressSource,
  depositAddresses?: DepositAddressStore,
): CryptoChainPort {
  const pace = memoryChainPaceFromEnv(env);
  const live = tryLiveChainFromEnv(env, broadcasts, signer, deposits, depositAddresses);
  if (live) {
    if (Object.keys(pace).length > 0)
      throw new Error(
        'PAY_TEST_CHAIN_SEND_DELAY_MS, PAY_TEST_CHAIN_REFUSE_AMOUNT and PAY_TEST_CHAIN_BLOCK_MS pace only the in-memory chain, not a live one',
      );
    return live;
  }

  const appEnv = env.APP_ENV ?? 'dev';
  const enforced = (RAIL_POSTURE_ENFORCED_ENVS as readonly string[]).includes(appEnv);
  return enforced ? new UnconfiguredChain() : new MemoryChain(pace);
}

export const MEMORY_CHAIN_MAX_SEND_DELAY_MS = 12_000;

export const MEMORY_CHAIN_MAX_BLOCK_MS = 60_000;

export function memoryChainPaceFromEnv(env: Record<string, string | undefined>): MemoryChainPace {
  const delay = env.PAY_TEST_CHAIN_SEND_DELAY_MS?.trim();
  const refuse = env.PAY_TEST_CHAIN_REFUSE_AMOUNT?.trim();
  const block = env.PAY_TEST_CHAIN_BLOCK_MS?.trim();
  if (!delay && !refuse && !block) return {};
  if (env.APP_ENV !== 'dev' && env.APP_ENV !== 'test') {
    throw new Error(
      `PAY_TEST_CHAIN_SEND_DELAY_MS, PAY_TEST_CHAIN_REFUSE_AMOUNT and PAY_TEST_CHAIN_BLOCK_MS are TEST settings: APP_ENV must be dev or test, not "${env.APP_ENV ?? ''}"`,
    );
  }
  const pace: { sendDelayMs?: number; refuseAmount?: Amount; blockMs?: number } = {};
  if (delay) {
    if (!/^\d+$/.test(delay) || Number(delay) > MEMORY_CHAIN_MAX_SEND_DELAY_MS) {
      throw new Error(
        `PAY_TEST_CHAIN_SEND_DELAY_MS must be whole milliseconds from 0 to ${MEMORY_CHAIN_MAX_SEND_DELAY_MS}, not "${delay}"`,
      );
    }
    pace.sendDelayMs = Number(delay);
  }
  if (refuse) {
    let amount: Amount;
    try {
      amount = parseAmount(refuse);
    } catch {
      throw new Error(`PAY_TEST_CHAIN_REFUSE_AMOUNT must be an exact decimal amount, not "${refuse}"`);
    }
    if (amount <= 0n) throw new Error(`PAY_TEST_CHAIN_REFUSE_AMOUNT must be above zero, not "${refuse}"`);
    pace.refuseAmount = amount;
  }
  if (block) {
    if (!/^\d+$/.test(block) || Number(block) < 1 || Number(block) > MEMORY_CHAIN_MAX_BLOCK_MS) {
      throw new Error(`PAY_TEST_CHAIN_BLOCK_MS must be whole milliseconds from 1 to ${MEMORY_CHAIN_MAX_BLOCK_MS}, not "${block}"`);
    }
    pace.blockMs = Number(block);
  }
  return pace;
}

export function testAcquirerSwitchesAllowed(env: Record<string, string | undefined> = process.env): boolean {
  const appEnv = env.APP_ENV ?? 'dev';
  return !(RAIL_POSTURE_ENFORCED_ENVS as readonly string[]).includes(appEnv);
}

export function shouldRegisterCardSandbox(env: Record<string, string | undefined> = process.env): boolean {
  if (env.PAY_REGISTER_CARD_SANDBOX === 'true') return true;
  if (env.PAY_REGISTER_CARD_SANDBOX === 'false') return false;
  const appEnv = env.APP_ENV ?? 'dev';
  return !(RAIL_POSTURE_ENFORCED_ENVS as readonly string[]).includes(appEnv);
}

function signerFromEnv(env: Record<string, string | undefined>, appEnv: string): EvmSigner {
  const choice = env.PAY_CRYPTO_SIGNER?.trim();
  if (!choice) {
    throw new SignerUnsetError('no signer is chosen. Set PAY_CRYPTO_SIGNER=testnet on a test chain, or inject a provider signer at boot.');
  }
  if (choice !== 'testnet') {
    throw new SignerUnsetError(`PAY_CRYPTO_SIGNER "${choice}" is not a signer this build ships. Only "testnet" is available.`);
  }
  if ((RAIL_POSTURE_ENFORCED_ENVS as readonly string[]).includes(appEnv)) {
    throw new SignerUnsetError(`the testnet signer is refused in ${appEnv}. Inject a provider signer at boot.`);
  }
  return TestnetSigner.ephemeral();
}

function depositSourceFromEnv(env: Record<string, string | undefined>, appEnv: string): DepositAddressSource {
  const choice = env.PAY_CRYPTO_DEPOSIT_SOURCE?.trim();
  if (!choice) {
    throw new DepositSourceUnsetError(
      'no deposit source is chosen. Set PAY_CRYPTO_DEPOSIT_SOURCE=testnet on a test chain, or inject a provider source at boot.',
    );
  }
  if (choice !== 'testnet') {
    throw new DepositSourceUnsetError(
      `PAY_CRYPTO_DEPOSIT_SOURCE "${choice}" is not a source this build ships. Only "testnet" is available.`,
    );
  }
  if ((RAIL_POSTURE_ENFORCED_ENVS as readonly string[]).includes(appEnv)) {
    throw new DepositSourceUnsetError(`the testnet deposit source is refused in ${appEnv}. Inject a provider source at boot.`);
  }
  return TestnetDepositAddresses.default();
}

export function tryLiveChainFromEnv(
  env: Record<string, string | undefined> = process.env,
  broadcasts?: BroadcastStore,
  injectedSigner?: EvmSigner,
  injectedDeposits?: DepositAddressSource,
  depositAddresses?: DepositAddressStore,
): EvmLiveChain | null {
  const rpcUrl = env.PAY_CRYPTO_RPC_URL?.trim();
  if (!rpcUrl) return null;

  const missing: string[] = [];
  const chainIdRaw = env.PAY_CRYPTO_CHAIN_ID?.trim();
  const assetsRaw = env.PAY_CRYPTO_ASSETS?.trim();

  if (!chainIdRaw) missing.push('PAY_CRYPTO_CHAIN_ID');
  if (!assetsRaw) missing.push('PAY_CRYPTO_ASSETS');

  if (missing.length > 0) {
    throw new Error(
      `PAY_CRYPTO_RPC_URL is set, but live crypto rail config is incomplete. Missing: ${missing.join(', ')}. ` +
        `Either supply all of them, or unset PAY_CRYPTO_RPC_URL to keep the ${
          (RAIL_POSTURE_ENFORCED_ENVS as readonly string[]).includes(env.APP_ENV ?? 'dev')
            ? 'UnconfiguredChain refusal'
            : 'MemoryChain sandbox'
        }.`,
    );
  }

  const chainId = Number(chainIdRaw);
  if (!Number.isInteger(chainId) || chainId <= 0) {
    throw new Error(`PAY_CRYPTO_CHAIN_ID must be a positive integer (got "${chainIdRaw}")`);
  }

  const confirmationsRaw = env.PAY_MIN_CONFIRMATIONS?.trim();
  if (!confirmationsRaw) {
    throw new Error(
      'PAY_MIN_CONFIRMATIONS is unset. Blank refuses — never 6. Owner must set a positive integer (6 is allowed if explicit).',
    );
  }
  const minConfirmations = Number(confirmationsRaw);
  if (!Number.isInteger(minConfirmations) || minConfirmations < 1) {
    throw new Error(`PAY_MIN_CONFIRMATIONS must be an integer >= 1 (got "${confirmationsRaw}")`);
  }

  const appEnv = env.APP_ENV ?? 'dev';
  const enforced = (RAIL_POSTURE_ENFORCED_ENVS as readonly string[]).includes(appEnv);
  if (enforced && !broadcasts) {
    throw new Error(
      `Live crypto rail in ${appEnv} requires a durable BroadcastStore ` +
        `(PostgresBroadcastStore). MemoryBroadcastStore is single-process ` +
        `and two replicas can double-send the same payout.`,
    );
  }

  const watchOnly = parseCustodyLayer(env.LEDGER_CUSTODY_LAYER) === 'off';
  const signer = injectedSigner ?? (watchOnly && !env.PAY_CRYPTO_SIGNER?.trim() ? null : signerFromEnv(env, appEnv));
  const deposits = injectedDeposits ?? (watchOnly && !env.PAY_CRYPTO_DEPOSIT_SOURCE?.trim() ? null : depositSourceFromEnv(env, appEnv));

  return new EvmLiveChain({
    rpcUrl,
    chainId,
    deposits,
    depositAddresses: depositAddresses ?? new MemoryDepositAddressStore(),
    signer,
    assets: parseEvmAssets(assetsRaw!),
    broadcasts: broadcasts ?? new MemoryBroadcastStore(),
    minConfirmations,
  });
}
