import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { toFunctionSelector } from 'viem';
import type { AbiFunction, AbiParameter, Hex } from 'viem';
import { isOutboundTransferSelector, RECIPIENT_SCOPED_CALLS, TARGET_ARG_CALLS } from './spec.js';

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
