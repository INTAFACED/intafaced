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

function decide(data: Hex, target: Address = POOL, account: Address = ACCOUNT, extraTargets: Address[] = target === ROUTER ? [POOL] : []) {
  const selector = data.slice(0, 10) as Hex;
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

function callFor(signature: string, recipientArg: number, recipient: Address): Hex {
  const item = parseAbiItem(`function ${signature}`) as AbiFunction;
  const args = item.inputs.map((input: AbiParameter, i: number) => (i === recipientArg ? recipient : input.type === 'address' ? POOL : 7n));
  return encodeFunctionData({ abi: [item] as Abi, args });
}

describe('the liquidity router adds to and takes from only pools the session may call (J-dex-protocol-12)', () => {
  const FAKE_POOL = '0x7777777777777777777777777777777777777777';
  const LIQUIDITY_CALLS = TARGET_ARG_CALLS.filter((c) => c.signature !== 'swapExactIn(address,address,uint256,uint256,address)');

  it('covers add, remove and swap-and-add', () => {
    expect(LIQUIDITY_CALLS.map((c) => c.signature.split('(')[0])).toEqual(['addLiquidity', 'removeLiquidity', 'swapAndAdd']);
  });

  it.each(LIQUIDITY_CALLS)('$signature: a pool that is not a target is refused, even paying the account', ({ signature }) => {
    const recipientArg = RECIPIENT_SCOPED_CALLS.find((c) => c.signature === signature)!.recipientArg;
    const withPool = (pool: Address) => {
      const data = callFor(signature, recipientArg, ACCOUNT);
      return `${data.slice(0, 10)}${pool.slice(2).toLowerCase().padStart(64, '0')}${data.slice(74)}` as Hex;
    };
    expect(decide(withPool(FAKE_POOL), ROUTER).code).toBe('session.target_arg_not_allowed');
    expect(decide(withPool(FAKE_POOL), ROUTER, ACCOUNT, [FAKE_POOL]).allowed).toBe(true);
  });

  it('refuses creating and seeding a pool through a session at all', () => {
    expect(
      isOutboundTransferSelector(toFunctionSelector('createAndSeed(address,address,uint16,uint256,uint256,uint256,address,uint256)')),
    ).toBe(true);
  });
});

describe('protocol calls that pay out or hand over control cannot be put in a session', () => {
  const SELECTORS: Record<string, string> = {
    'open(address,address,uint128,address,uint32,bytes32)': '0xad080217',
    'open(address,address,uint128,address,address,uint16,uint32,uint8)': '0x492284ae',
    'lock(uint256)': '0xdd467064',
    'release(uint256)': '0x37bdc99b',
    'dispute(uint256)': '0x86d6282c',
    'returnToSeller(uint256)': '0xe7931b97',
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
  const hasCallBatch = (p: Param): boolean => p.type === 'bytes[]' || (p.components ?? []).some(hasCallBatch);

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
    'PqAccount.withdrawFromEvm(address,uint64,uint256,bool,bytes)':
      "sends the post-quantum account's own HyperEVM USDC (held by that account, not by the calling account) only to one of its waited addresses, within the day's limit, only under one of its two post-quantum keys' signature, which no session key holds",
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
    'UserElectedRecovery.executeRecovery(address)':
      'permissionless: lands only a new owner that the threshold of guardians already backs after the delay; the caller adds nothing and no asset moves',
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
