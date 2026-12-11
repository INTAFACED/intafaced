import { router, TRPCError } from '@intafaced/contracts/trpc';
import {
  PROTOCOL_PQ_ACCOUNT_OF,
  PROTOCOL_PQ_ACCOUNT_PREPARE,
  PROTOCOL_PQ_ACCOUNT_STATUS,
  PROTOCOL_PQ_ACCOUNT_TURN_ON,
  PROTOCOL_PQ_EVM_MOVE_PREPARE,
  PROTOCOL_PQ_EVM_MOVE_SEND,
  PROTOCOL_PQ_PASSKEY_REMOVE_PREPARE,
  PROTOCOL_PQ_PASSKEY_REMOVE_SEND,
  PROTOCOL_PQ_TRADING_KEY_APPROVE,
  PROTOCOL_PQ_TRADING_KEY_PREPARE,
  PROTOCOL_PQ_WITHDRAWAL_ADDRESS_PREPARE,
  PROTOCOL_PQ_WITHDRAWAL_ADDRESS_SEND,
  PROTOCOL_PQ_WITHDRAWAL_ADDRESSES,
  PROTOCOL_PQ_WITHDRAW_PREPARE,
  PROTOCOL_PQ_WITHDRAW_SEND,
} from '@intafaced/contracts/protocol-pq-account-procedures';
import { getAddress, type Address, type Hex } from 'viem';
import { classifyChainError } from '../chain/availability.js';
import type { EmbeddedWalletStore } from '../embedded-wallet/embedded.js';
import { embeddedWalletTrpcError } from '../embedded-wallet/router.js';
import { mountProtocolRecord } from '../record-mount.js';
import {
  approvePqTradingKey,
  moveToEvmToSign,
  sendMoveToEvm,
  ownPqAccount,
  pqRefusal,
  readPqAccount,
  readWithdrawalAddresses,
  removePasskeyToSign,
  sendRemovePasskey,
  sendPqWithdrawal,
  sendWithdrawalAddress,
  tradingKeyToSign,
  withdrawalAddressToSign,
  withdrawToSign,
  turnOnPqAccount,
  turnOnTypedData,
  type PqAccountChain,
  type PqAccountSetting,
} from './pq-account.js';
import { takeRelaySend, type RelaySendStore } from './relay-cap.js';

/** `pqAccount.*` (J-wallet-27). The person comes from the signed principal, and their wallet from svc-protocol's own record. */
export interface PqAccountRouterDeps {
  chain: () => PqAccountChain;
  chainId: () => number;
  rpcUrl: () => string;
  /** Null while the owner's settings are blank or the chain is a mainnet. */
  setting: () => PqAccountSetting | null;
  wallets: Pick<EmbeddedWalletStore, 'find'>;
  /** Counts the signature when it is made at the owner's paid wallet provider. */
  spend: (input: { userId: string; address: string; key: string; now: Date }) => Promise<unknown>;
  post: (url: string, body: unknown) => Promise<{ status: number; body: unknown }>;
  /** Counts each relayer send against the day's cap. */
  relaySends: RelaySendStore;
  toTrpcError: (err: unknown) => TRPCError;
}

export function createPqAccountRouter(deps: PqAccountRouterDeps) {
  const ownerOf = async (userId: string): Promise<Address | null> => {
    const wallet = await deps.wallets.find(userId);
    return wallet ? getAddress(wallet.address) : null;
  };
  const ready = async (userId: string): Promise<{ setting: PqAccountSetting; owner: Address }> => {
    const setting = deps.setting();
    if (!setting)
      throw pqRefusal('PRECONDITION_FAILED', 'protocol.pq_account_unset', 'the post-quantum account is not set up on this network.');
    const owner = await ownerOf(userId);
    if (!owner) throw pqRefusal('PRECONDITION_FAILED', 'protocol.pq_account_no_wallet', 'make your own wallet first; it owns the account.');
    return { setting, owner };
  };
  /** The relayer for one person's call: it sends nothing the day's cap does not allow. */
  const relayFor = (userId: string, setting: PqAccountSetting) => ({
    chain: deps.chain(),
    setting,
    post: deps.post,
    take: (call: { to: Address; data: Hex }) =>
      takeRelaySend({ store: deps.relaySends, cap: setting.relaySendsPerDay }, { userId, call, now: new Date() }),
  });
  const onChain = async <T>(what: string, work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (err) {
      throw err instanceof TRPCError ? err : deps.toTrpcError(classifyChainError(err, what, deps.rpcUrl()));
    }
  };
  return router({
    status: mountProtocolRecord(PROTOCOL_PQ_ACCOUNT_STATUS, async ({ ctx }) => {
      const setting = deps.setting();
      const owner = setting ? await ownerOf(ctx.principal.userId) : null;
      const account =
        setting && owner ? await onChain('pqAccount.status', () => readPqAccount(deps.chain(), setting.factory, owner)) : null;
      return { available: setting !== null, account };
    }),
    prepare: mountProtocolRecord(PROTOCOL_PQ_ACCOUNT_PREPARE, async ({ ctx, input }) => {
      const { userId } = ctx.principal;
      const { setting, owner } = await ready(userId);
      const now = new Date();
      const prepared = turnOnTypedData({ setting, chainId: deps.chainId(), owner, keys: input, now });
      await deps.spend({ userId, address: owner, key: `pq-account:${input.mainKey}:${prepared.deadline}`, now }).catch((err: unknown) => {
        throw embeddedWalletTrpcError(err);
      });
      return prepared;
    }),
    of: mountProtocolRecord(PROTOCOL_PQ_ACCOUNT_OF, async ({ input }) => {
      const owner = getAddress(input.owner);
      const setting = deps.setting();
      const account = setting ? await onChain('pqAccount.of', () => readPqAccount(deps.chain(), setting.factory, owner)) : null;
      return { owner, account: account?.address ?? null };
    }),
    turnOn: mountProtocolRecord(PROTOCOL_PQ_ACCOUNT_TURN_ON, async ({ ctx, input }) => {
      const { userId } = ctx.principal;
      const { setting, owner } = await ready(userId);
      return onChain('pqAccount.turnOn', () => turnOnPqAccount(relayFor(userId, setting), owner, input));
    }),
    tradingKeyPrepare: mountProtocolRecord(PROTOCOL_PQ_TRADING_KEY_PREPARE, async ({ ctx, input }) => {
      const { setting, owner } = await ready(ctx.principal.userId);
      return onChain('pqAccount.tradingKeyPrepare', async () => {
        const chain = deps.chain();
        const account = await ownPqAccount(chain, setting.factory, owner);
        const key = getAddress(input.key);
        return tradingKeyToSign({
          chain,
          chainId: deps.chainId(),
          account: getAddress(account.address),
          key,
          validUntil: input.validUntil,
          now: new Date(),
        });
      });
    }),
    tradingKeyApprove: mountProtocolRecord(PROTOCOL_PQ_TRADING_KEY_APPROVE, async ({ ctx, input }) => {
      const { setting, owner } = await ready(ctx.principal.userId);
      return onChain('pqAccount.tradingKeyApprove', async () => {
        const chain = deps.chain();
        const account = await ownPqAccount(chain, setting.factory, owner);
        return approvePqTradingKey({ ...relayFor(ctx.principal.userId, setting), chain }, getAddress(account.address), input);
      });
    }),
    withdrawalAddresses: mountProtocolRecord(PROTOCOL_PQ_WITHDRAWAL_ADDRESSES, async ({ ctx }) => {
      const { setting, owner } = await ready(ctx.principal.userId);
      return onChain('pqAccount.withdrawalAddresses', async () => {
        const chain = deps.chain();
        const account = await ownPqAccount(chain, setting.factory, owner);
        return readWithdrawalAddresses(chain, getAddress(account.address));
      });
    }),
    withdrawalAddressPrepare: mountProtocolRecord(PROTOCOL_PQ_WITHDRAWAL_ADDRESS_PREPARE, async ({ ctx, input }) => {
      const { setting, owner } = await ready(ctx.principal.userId);
      return onChain('pqAccount.withdrawalAddressPrepare', async () => {
        const chain = deps.chain();
        const account = await ownPqAccount(chain, setting.factory, owner);
        return withdrawalAddressToSign({
          chain,
          chainId: deps.chainId(),
          account: getAddress(account.address),
          action: input.action,
          to: getAddress(input.to),
        });
      });
    }),
    withdrawalAddressSend: mountProtocolRecord(PROTOCOL_PQ_WITHDRAWAL_ADDRESS_SEND, async ({ ctx, input }) => {
      const { setting, owner } = await ready(ctx.principal.userId);
      return onChain('pqAccount.withdrawalAddressSend', async () => {
        const chain = deps.chain();
        const account = await ownPqAccount(chain, setting.factory, owner);
        return sendWithdrawalAddress({ ...relayFor(ctx.principal.userId, setting), chain }, getAddress(account.address), input);
      });
    }),
    withdrawPrepare: mountProtocolRecord(PROTOCOL_PQ_WITHDRAW_PREPARE, async ({ ctx, input }) => {
      const { setting, owner } = await ready(ctx.principal.userId);
      return onChain('pqAccount.withdrawPrepare', async () => {
        const chain = deps.chain();
        const account = await ownPqAccount(chain, setting.factory, owner);
        return withdrawToSign({
          chain,
          chainId: deps.chainId(),
          account: getAddress(account.address),
          to: getAddress(input.to),
          amount: input.amount,
          from: input.from,
        });
      });
    }),
    withdrawSend: mountProtocolRecord(PROTOCOL_PQ_WITHDRAW_SEND, async ({ ctx, input }) => {
      const { setting, owner } = await ready(ctx.principal.userId);
      return onChain('pqAccount.withdrawSend', async () => {
        const chain = deps.chain();
        const account = await ownPqAccount(chain, setting.factory, owner);
        return sendPqWithdrawal({ ...relayFor(ctx.principal.userId, setting), chain }, getAddress(account.address), input);
      });
    }),
    evmMovePrepare: mountProtocolRecord(PROTOCOL_PQ_EVM_MOVE_PREPARE, async ({ ctx, input }) => {
      const { setting, owner } = await ready(ctx.principal.userId);
      return onChain('pqAccount.evmMovePrepare', async () => {
        const chain = deps.chain();
        const account = await ownPqAccount(chain, setting.factory, owner);
        return moveToEvmToSign({ chain, chainId: deps.chainId(), account: getAddress(account.address), amount: input.amount });
      });
    }),
    evmMoveSend: mountProtocolRecord(PROTOCOL_PQ_EVM_MOVE_SEND, async ({ ctx, input }) => {
      const { setting, owner } = await ready(ctx.principal.userId);
      return onChain('pqAccount.evmMoveSend', async () => {
        const chain = deps.chain();
        const account = await ownPqAccount(chain, setting.factory, owner);
        return sendMoveToEvm({ ...relayFor(ctx.principal.userId, setting), chain }, getAddress(account.address), input);
      });
    }),
    passkeyRemovePrepare: mountProtocolRecord(PROTOCOL_PQ_PASSKEY_REMOVE_PREPARE, async ({ ctx, input }) => {
      const { setting, owner } = await ready(ctx.principal.userId);
      return onChain('pqAccount.passkeyRemovePrepare', async () => {
        const chain = deps.chain();
        const account = await ownPqAccount(chain, setting.factory, owner);
        return removePasskeyToSign({ chain, chainId: deps.chainId(), account: getAddress(account.address), remove: input.remove });
      });
    }),
    passkeyRemoveSend: mountProtocolRecord(PROTOCOL_PQ_PASSKEY_REMOVE_SEND, async ({ ctx, input }) => {
      const { setting, owner } = await ready(ctx.principal.userId);
      return onChain('pqAccount.passkeyRemoveSend', async () => {
        const chain = deps.chain();
        const account = await ownPqAccount(chain, setting.factory, owner);
        return sendRemovePasskey({ ...relayFor(ctx.principal.userId, setting), chain }, getAddress(account.address), input);
      });
    }),
  });
}
