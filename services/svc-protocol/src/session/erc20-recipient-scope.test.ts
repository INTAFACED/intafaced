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
    'AccountKeeper.accept(address)': 'only the new key that the owner named; moves no asset',
    'AccountKeeper.agree(address,bytes32,bytes,address,uint256,bytes)':
      'only a guardian of that account, or their signature for this one request; what waits there can be done sooner by its own key; moves no asset',
    'AccountKeeper.alive(address)':
      "only the protected account's owner; what gives more away waits a day. A session reaches it only where the owner names the keeper as a target",
    'AccountKeeper.allow(address,address,(address,uint128,uint128,uint48,address[]))':
      "only the protected account's owner; what it allows pays from that account's Safe and within its limits. A session reaches it only where the owner names the keeper as a target",
    'AccountKeeper.inherit(address)': 'only the named heir, after the silence and the notice; moves no asset',
    'AccountKeeper.leave(address,address)':
      "only the protected account's owner; what gives more away waits a day. A session reaches it only where the owner names the keeper as a target",
    'AccountKeeper.make((address,address,uint32,address[],uint8,uint8,address[],(uint128,uint128)[]),uint256)':
      "makes the caller's own protected account; no asset of the calling account moves",
    'AccountKeeper.makeWith((address,address,uint32,address[],uint8,uint8,address[],(uint128,uint128)[]),uint256,(address,uint128,uint128,uint48,address[]))':
      "makes the caller's own protected account; no asset of the calling account moves",
    'AccountKeeper.pay(address,address,address,uint256)':
      "pays from a protected account's Safe, only for its owner, daily key or an allowance, and within its limits; the calling account's own assets never move, and a session reaches it only where the owner names the keeper as a target",
    'AccountKeeper.paySlowly(address,address,address,uint256)':
      "pays from a protected account's Safe, only for its owner and a day after it was asked for; the calling account's own assets never move, and a session reaches it only where the owner names the keeper as a target",
    'AccountKeeper.recover(address,address,bool,uint256,address[],bytes[])':
      "names a new owner of a protected account, only under its guardians' signatures; moves no asset",
    'AccountKeeper.setCap(address,address,address,uint128)':
      "only the protected account's owner; what gives more away waits a day. A session reaches it only where the owner names the keeper as a target",
    'AccountKeeper.setDaily(address,address)':
      "only the protected account's owner; what gives more away waits a day. A session reaches it only where the owner names the keeper as a target",
    'AccountKeeper.setDailyWith(address,address,(address,uint128,uint128,uint48,address[]))':
      "only the protected account's owner; what gives more away waits a day. A session reaches it only where the owner names the keeper as a target",
    'AccountKeeper.setGuardians(address,address[],uint8,uint8)':
      "only the protected account's owner; what gives more away waits a day. A session reaches it only where the owner names the keeper as a target",
    'AccountKeeper.setHeir(address,address,uint32)':
      "only the protected account's owner; what gives more away waits a day. A session reaches it only where the owner names the keeper as a target",
    'AccountKeeper.setLimit(address,address,(uint128,uint128))':
      "only the protected account's owner; what gives more away waits a day. A session reaches it only where the owner names the keeper as a target",
    'AccountKeeper.setOwner(address,address)':
      "only the protected account's owner; what gives more away waits a day. A session reaches it only where the owner names the keeper as a target",
    'AccountKeeper.stop(address,uint256,address[],bytes[])':
      "only the protected account's owner; what gives more away waits a day. A session reaches it only where the owner names the keeper as a target",
    'AccountKeeper.stopAll(address)':
      "only the protected account's owner or daily key; it ends every say but the owner's and moves no asset",
    'AccountKeeper.take(address,(address,address,uint32,address[],uint8,uint8,address[],(uint128,uint128)[]))':
      'only the key that the guardians named, or the heir; moves no asset',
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
    'MockERC20.mint(address,uint256)': 'test token faucet; not a deployed protocol surface',
    'MockERC20Dec.mint(address,uint256)': 'test token faucet; not a deployed protocol surface',
    'TestToken.mint(address,uint256)': 'test token faucet on the LOCAL TEST chain only; not a deployed protocol surface',
    'TestToken.transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,bytes)':
      "TEST dollars on the LOCAL TEST chain only; moves a payer's tokens where that payer's own wallet key signed for, never the calling account's",
    'TestToken.receiveWithAuthorization(address,address,uint256,uint256,uint256,bytes32,bytes)':
      "TEST dollars on the LOCAL TEST chain only; brings the caller what a payer's own wallet key signed for it, never takes the calling account's",
    'TestToken.cancelAuthorization(address,bytes32,bytes)':
      "TEST dollars on the LOCAL TEST chain only; uses up a payer's own number under that payer's signature; moves no asset",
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
