/**
 * Unit card — a session key cannot route pool-swap output to a stranger
 *
 * 1. Promise: a session granted a pool-swap selector can only swap for the
 *    account that granted it.
 * 2. Break: scope checked target, selector and native value only; swapExactIn's
 *    `to` was never read, so with the owner's ERC20 allowance in place a
 *    compromised key could swap the whole balance at minOut 0 to itself.
 * 3. Done bar: swapExactIn (pool and router) and every other call that names a
 *    recipient is refused when the recipient is not the account, and when the
 *    calldata ends before the recipient; a call to the account itself is
 *    allowed. SessionKeyLib enforces the same rule (spec.test.ts pins the
 *    selectors and offsets to the Solidity source; test/forge/SessionKey.t.sol
 *    runs it).
 * 4. Class M
 * 5. Paths: services/svc-protocol/src/session/spec.ts, contracts/SessionKeyLib.sol
 * 6. RED on 94403f7a: foreign recipient, minOut 0 → allowed "Within session scope"
 *
 * Also here: the router's `pool` argument must be one of the session's targets
 * (a fake pool takes the account's approved tokens while `to` is the account),
 * and every non-view function in the compiled ABIs with an address input is
 * classified (recipient-scoped, must-be-target, forbidden, or exempt with a
 * reason).
 *
 * Not in this card: an owner-chosen ERC20 amount cap (a spec-format change; a
 * separate follow-up).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { encodeFunctionData, parseAbiItem, toFunctionSelector } from 'viem';
import type { Abi, AbiFunction, AbiParameter, Address, Hex } from 'viem';
import {
  createSessionSpec,
  evaluateSessionCall,
  FORBIDDEN_SIGNATURES,
  readSwapExactInCall,
  isOutboundTransferSelector,
  RECIPIENT_OFFSETS,
  RECIPIENT_SCOPED_CALLS,
  SessionScopeError,
  TARGET_ARG_CALLS,
} from './spec.js';

const ACCOUNT = '0x1111111111111111111111111111111111111111';
const POOL = '0x2222222222222222222222222222222222222222';
const STRANGER = '0x4444444444444444444444444444444444444444';
const KEY = '0x5555555555555555555555555555555555555555';
const ROUTER = '0x6666666666666666666666666666666666666666';
const NOW = 1_000_000;

function specFor(selectors: Hex[], target: Address = POOL, extraTargets: Address[] = []) {
  return createSessionSpec(
    { key: KEY, validAfter: 0, validUntil: NOW + 1000, spendLimitWei: '0', targets: [target, ...extraTargets], selectors },
    { account: ACCOUNT, now: NOW },
  );
}

/** Router calls need the pool they name in the session's targets; direct pool calls do not. */
function decide(data: Hex, target: Address = POOL, account: Address = ACCOUNT, extraTargets: Address[] = target === ROUTER ? [POOL] : []) {
  const selector = data.slice(0, 10) as Hex;
  // Recipient tests are not slippage tests. A positive minAmountOut is placed
  // exactly on a zero-tolerance floor so the swap is bounded; minAmountOut 0
  // stays unbounded and is refused by the spec.
  const parsed = readSwapExactInCall(data);
  const swapBound =
    parsed && parsed !== 'truncated' && parsed.minAmountOut > 0n ? { quoteOut: parsed.minAmountOut, slippageBps: 0 } : undefined;
  return evaluateSessionCall({
    spec: specFor([selector], target, extraTargets),
    account,
    target,
    value: 0n,
    data,
    spentWei: 0n,
    now: NOW,
    ...(swapBound ? { swapBound } : {}),
  });
}

/** Calldata for any listed signature: `recipient` in the recipient slot, POOL in other address slots (a session target), 7 in every uint. */
function callFor(signature: string, recipientArg: number, recipient: Address): Hex {
  const item = parseAbiItem(`function ${signature}`) as AbiFunction;
  const args = item.inputs.map((input: AbiParameter, i: number) => (i === recipientArg ? recipient : input.type === 'address' ? POOL : 7n));
  return encodeFunctionData({ abi: [item] as Abi, args });
}

describe('the liquidity router adds to and takes from only pools the session may call (J-dex-protocol-12)', () => {
  // Any factory pool passes the router's own check, including one that pairs a token the key controls with one of the
  // account's, so the pool argument must be a session target, as for the v1 router swap.
  const FAKE_POOL = '0x7777777777777777777777777777777777777777';
  const LIQUIDITY_CALLS = TARGET_ARG_CALLS.filter((c) => c.signature !== 'swapExactIn(address,address,uint256,uint256,address)');

  it.each(LIQUIDITY_CALLS)('$signature: a pool that is not a target is refused, even paying the account', ({ signature }) => {
    const recipientArg = RECIPIENT_SCOPED_CALLS.find((c) => c.signature === signature)!.recipientArg;
    const withPool = (pool: Address) => {
      const data = callFor(signature, recipientArg, ACCOUNT);
      return `${data.slice(0, 10)}${pool.slice(2).toLowerCase().padStart(64, '0')}${data.slice(74)}` as Hex;
    };
    expect(decide(withPool(FAKE_POOL), ROUTER).code).toBe('session.target_arg_not_allowed');
    expect(decide(withPool(FAKE_POOL), ROUTER, ACCOUNT, [FAKE_POOL]).allowed).toBe(true);
  });
});

describe('protocol calls that pay out or hand over control cannot be put in a session', () => {
  const SELECTORS: Record<string, string> = {
    'open(address,address,uint128,address,address,uint16,uint32,uint8)': '0x492284ae',
    'lock(uint256)': '0xdd467064',
    'release(uint256)': '0x37bdc99b',
    'dispute(uint256)': '0x86d6282c',
    'approveSpend(uint256)': '0xad453b6f',
  };

  it.each(Object.entries(SELECTORS))('refuses to build a session that can call %s (%s)', (signature, selector) => {
    expect(toFunctionSelector(signature)).toBe(selector);
    expect(FORBIDDEN_SIGNATURES).toContain(signature);
    try {
      specFor([selector as Hex]);
      throw new Error('a session was built with a payout selector');
    } catch (err) {
      expect(err).toBeInstanceOf(SessionScopeError);
      expect((err as SessionScopeError).code).toBe('session.outbound_transfer_forbidden');
    }
  });
});

describe.each(RECIPIENT_SCOPED_CALLS)('every recipient-bearing call: $signature', ({ signature, recipientArg }) => {
  it('is refused for a stranger and allowed for the account', () => {
    expect(decide(callFor(signature, recipientArg, STRANGER)).code).toBe('session.recipient_not_account');
    expect(decide(callFor(signature, recipientArg, ACCOUNT)).allowed).toBe(true);
  });

  it('is refused when the calldata ends before the recipient word', () => {
    const full = callFor(signature, recipientArg, ACCOUNT);
    const offset = 4 + 32 * recipientArg;
    // Selector only, mid-recipient (one byte short), and exactly at the end of the recipient word.
    expect(decide(full.slice(0, 10) as Hex).code).toBe('session.recipient_calldata_too_short');
    expect(decide(full.slice(0, 2 + (offset + 31) * 2) as Hex).code).toBe('session.recipient_calldata_too_short');
    expect(decide(full.slice(0, 2 + (offset + 32) * 2) as Hex).allowed).toBe(true);
  });

  it('is refused when the recipient word has dirty high bytes, even if its low 20 bytes are the account', () => {
    const full = callFor(signature, recipientArg, ACCOUNT);
    const start = 2 + (4 + 32 * recipientArg) * 2;
    const dirty = `${full.slice(0, start)}ff${full.slice(start + 2)}` as Hex;
    expect(decide(dirty).code).toBe('session.recipient_not_account');
  });

  it('keeps its offset in the lookup the evaluator uses', () => {
    expect(RECIPIENT_OFFSETS.get(toFunctionSelector(signature).toLowerCase() as Hex)).toBe(4 + 32 * recipientArg);
  });
});

describe('every function with an address input in the compiled contracts is classified', () => {
  const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'contracts', 'out');
  const recipientListed = new Set(RECIPIENT_SCOPED_CALLS.map((c) => toFunctionSelector(c.signature).toLowerCase()));
  const targetListed = new Set(TARGET_ARG_CALLS.map((c) => toFunctionSelector(c.signature).toLowerCase()));

  type Param = AbiParameter & { components?: readonly Param[] };
  const format = (p: Param): string =>
    p.type.startsWith('tuple') ? `(${(p.components ?? []).map(format).join(',')})${p.type.slice(5)}` : p.type;
  const hasAddress = (p: Param): boolean => p.type.startsWith('address') || (p.components ?? []).some(hasAddress);
  // A batch of calls (`multicall(bytes[])`) can carry any of the contract's own functions, including the forbidden ones,
  // with no address in its own signature, so it is swept too (the CI review's finding on #7712: router v2's multicall).
  const hasCallBatch = (p: Param): boolean => p.type === 'bytes[]' || (p.components ?? []).some(hasCallBatch);

  /**
   * Functions with an address input that a session may still be given, and why
   * that is safe. Keyed `Contract.signature`. Everything else with an address
   * input is recipient-scoped, must-be-target, or in FORBIDDEN_SIGNATURES.
   */
  const EXEMPT: Record<string, string> = {
    'AccountFactory.createAccount(address,bytes32)': 'permissionless deploy; no asset of the calling account moves',
    'DeployerReputation.registerLock(address)': 'permissionless public registry; reads the beneficiary from the lock, moves nothing',
    'DeployerReputation.registerVesting(address)': 'permissionless public registry; reads the beneficiary from the vesting, moves nothing',
    'ClaimLinkEscrow.claim(address,address,bytes)':
      "pays a link's escrowed tokens, never the caller's, and only to the `to` the link key signed for; the caller's own assets never move",
    'ClaimLinkEscrow.clawback(address)':
      "pays only the link's recorded sender, and only when the caller is that sender; the id picks which link",
    'FailClosedOracle.report(address,uint256)': 'reporter-gated price feed; moves no funds',
    'FeeTokenRelay.setFeeToken(address,bool)': 'operator-gated fee token allowlist; moves no funds',
    'FeeTokenRelay.swap((address,address,address,uint256,uint256,address,uint256,uint256,uint256,uint256),bytes,(address,uint256,uint256,uint8,bytes32,bytes32)[])':
      "moves only the order owner's tokens under that owner's own EIP-712 signature and permits: the output goes to the signed owner and the fee to the caller who paid the gas; the caller's own assets never move",
    'IsolatedLendingMarket.liquidate(address,uint256)':
      'seized collateral is paid to msg.sender (the account); the borrower argument only picks whom to liquidate',
    'MerchantAccept.pay(address,uint256,bytes32)':
      'payout recipients are constructor-fixed (merchant, feeRecipient); amount is uncapped, which is the ERC20 spend-cap follow-up',
    'MerchantAccept.rescue(address,uint256)': 'merchant-only and pays the merchant',
    'MockERC20.mint(address,uint256)': 'test token faucet; not a deployed protocol surface',
    'MockERC20Dec.mint(address,uint256)': 'test token faucet; not a deployed protocol surface',
    'TestToken.mint(address,uint256)': 'test token faucet on the LOCAL TEST chain only; not a deployed protocol surface',
    'TestPlainToken.mint(address,uint256)': 'test token faucet on the LOCAL TEST chain only; not a deployed protocol surface',
    'TestResetToken.mint(address,uint256)': 'test token faucet on the LOCAL TEST chain only; not a deployed protocol surface',
    'TestBridgeToken.burn(bytes32,uint256,address,uint256)':
      'TEST bridge token on the LOCAL TEST chains only (D-bridge-chain-03); the recipient is minted on another chain; not a deployed protocol surface',
    'TestBridgeToken.issue(address,uint256)': 'TEST bridge token faucet on the LOCAL TEST chains only; not a deployed protocol surface',
    'TestBridgeToken.mint(bytes32,uint256,address,uint256,bytes)':
      'TEST bridge mint on the LOCAL TEST chains only, paid to the attested burn recipient; not a deployed protocol surface',
    'ReenteringBorrowToken.mint(address,uint256)': 'test fixture; not a deployed protocol surface',
    'ReenteringBorrowToken.arm(address,uint256)': 'test fixture; not a deployed protocol surface',
    'PqAccountFactory.turnOn(address,bytes32,bytes32,uint256,bytes32,bytes32,uint8)':
      "makes the signed owner's own account from that owner's signature; no asset of the calling account moves",
    'PqAccount.approveTradingKey(address,string,uint256,bool,bytes)':
      "approves a trading key on the post-quantum account's own venue account, only under one of its two post-quantum keys' signature; moves no asset",
    'PqAccount.addWithdrawalAddress(address,uint256,bool,bytes)':
      "adds an address the post-quantum account may later send to, usable only after its wait, only under one of its two post-quantum keys' signature; moves no asset",
    'PqAccount.cancelWithdrawalAddress(address,uint256,bool,bytes)':
      "takes an address off the post-quantum account's list, only under one of its two post-quantum keys' signature; moves no asset",
    'PqAccount.withdraw(address,uint64,uint256,bool,bytes)':
      "sends the post-quantum account's own venue USDC (a HyperCore balance, no ERC20 of the calling account) only to one of its waited addresses, within the day's limit, only under one of its two post-quantum keys' signature, which no session key holds",
    'PoolFactory.createPool(address,address,uint16)': 'permissionless pool creation; no asset of the calling account moves',
    'LiquidityFactory.createPool(address,address,uint16)': 'permissionless pool creation; no asset of the calling account moves',
    'RwaRegistry.register(address,bytes32)': 'registry entry keyed by msg.sender as issuer; moves no asset',
    'RwaRegistry.unlist(address)': 'issuer-only registry entry; moves no asset',
    'ScopedPaymaster.setAllowlisted(address,bool)': 'operator-gated paymaster policy; moves no funds',
    'ScopedPaymaster.validatePaymasterUserOp((address,uint256,bytes,bytes,bytes32,uint256,bytes32,bytes,bytes),bytes32,uint256)':
      'EntryPoint-only; reserves the paymaster float and does not pay the userOp sender',
    'SmartAccount.initialize(address)': 'one-shot initializer; the account is never a session target (self-target is forbidden)',
    'SmartAccount.proposeOwner(address)': 'owner-only on the account; unreachable by a session (self-target is forbidden)',
    'SmartAccount.revokeSession(address)': 'account-only; unreachable by a session (self-target is forbidden)',
    'SmartAccount.execute(address,uint256,bytes)': 'account-only; unreachable by a session (self-target is forbidden)',
    'SmartAccount.executeBatch((address,uint256,bytes)[])': 'account-only; unreachable by a session (self-target is forbidden)',
    'SmartAccount.executeWithSession((address,uint48,uint48,uint128,address[],bytes4[]),address,uint256,bytes)':
      'the guarded entry itself; the scope is checked inside it',
    'SmartAccount.grantSession((address,uint48,uint48,uint128,address[],bytes4[]))':
      'owner-only; unreachable by a session (self-target is forbidden)',
    'SmartAccount.validateUserOp((address,uint256,bytes,bytes,bytes32,uint256,bytes32,bytes,bytes),bytes32,uint256)':
      'EntryPoint-only; unreachable by a session (self-target is forbidden)',
    'SovereignNft.mint(address)': 'mints a NEW token; no asset of the account moves',
    'StealthAnnouncer.announce(uint256,address,bytes,bytes)': 'emits an event; moves nothing',
  };

  const functions = readdirSync(outDir)
    .filter((f) => f.endsWith('.json'))
    .flatMap((file) => {
      const artifact = JSON.parse(readFileSync(join(outDir, file), 'utf8')) as {
        contractName: string;
        abi: Array<AbiFunction | { type: string }>;
      };
      return artifact.abi
        .filter((e): e is AbiFunction => e.type === 'function')
        .filter((fn) => fn.stateMutability !== 'view' && fn.stateMutability !== 'pure')
        .filter((fn) => (fn.inputs as readonly Param[]).some((p) => hasAddress(p) || hasCallBatch(p)))
        .map((fn) => {
          const signature = `${fn.name}(${(fn.inputs as readonly Param[]).map(format).join(',')})`;
          return { contract: artifact.contractName, fn, signature, selector: toFunctionSelector(signature).toLowerCase() as Hex };
        });
    });

  it('leaves none unclassified', () => {
    const unclassified = functions
      .filter(({ contract, signature, selector }) => {
        if (recipientListed.has(selector) || targetListed.has(selector) || isOutboundTransferSelector(selector)) return false;
        return !(`${contract}.${signature}` in EXEMPT);
      })
      .map(({ contract, signature }) => `${contract}.${signature}`);
    expect(unclassified).toEqual([]);
  });
});
