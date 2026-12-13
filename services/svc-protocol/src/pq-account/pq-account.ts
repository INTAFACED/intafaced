import {
  encodeFunctionData,
  formatUnits,
  getAddress,
  hexToSignature,
  keccak256,
  parseAbi,
  parseEventLogs,
  parseUnits,
  toHex,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';
import { z } from 'zod';
import { TRPCError } from '@intafaced/contracts/trpc';
import type { ProtocolPqAccount } from '@intafaced/contracts/protocol-pq-account';
import type { ProtocolTypedData } from '@intafaced/contracts/protocol-swap';
import { revertName } from '../amm/fee-relay.js';

export interface PqAccountSetting {
  factory: Address;
  relayUrl: string;
  relaySendsPerDay: number;
}

export type PqAccountChain = Pick<PublicClient, 'readContract' | 'simulateContract' | 'waitForTransactionReceipt' | 'getBlock'>;

const PQ_FACTORY_ABI = parseAbi([
  'function accountOf(address owner) view returns (address)',
  'function turnOn(address owner, bytes32 mainKey, bytes32 backupKey, uint256 deadline, bytes32 r, bytes32 s, uint8 v) returns (address)',
  'error AlreadyOn()',
  'error BackupKeyMissing()',
  'error Expired()',
  'error NotOwnerSignature()',
]);
const ACCOUNT_ABI = parseAbi([
  'function mainKey() view returns (bytes32)',
  'function backupKey() view returns (bytes32)',
  'function nonce() view returns (uint256)',
  'function approveTradingKeyDigest(address key, string name, uint256 nonce, uint256 deadline) view returns (bytes32)',
  'function approveTradingKey(address key, string name, uint256 deadline, bool byBackup, bytes signature)',
  'event TradingKeyApproved(address indexed key, string name, uint256 nonce, bool byBackup)',
  'function addressDelay() view returns (uint256)',
  'function usableAt(address to) view returns (uint256)',
  'function withdrawalAddresses() view returns (address[] addresses, uint256[] usableAts)',
  'function withdrawalAddressDigest(bytes32 action, address to, uint256 nonce, uint256 deadline) view returns (bytes32)',
  'function addWithdrawalAddress(address to, uint256 deadline, bool byBackup, bytes signature)',
  'function cancelWithdrawalAddress(address to, uint256 deadline, bool byBackup, bytes signature)',
  'event WithdrawalAddressAdded(address indexed to, uint256 usableAt, uint256 nonce, bool byBackup)',
  'event WithdrawalAddressCancelled(address indexed to, uint256 nonce, bool byBackup)',
  'function dayLimit() view returns (uint256)',
  'function leftToday() view returns (uint256)',
  'function withdrawDigest(address to, uint64 amount, uint256 nonce, uint256 deadline) view returns (bytes32)',
  'function withdraw(address to, uint64 amount, uint256 deadline, bool byBackup, bytes signature)',
  'event Withdrawn(address indexed to, uint64 amount, uint256 nonce, bool byBackup)',
  'function removePasskeyDigest(bytes32 key, bool backup, uint256 nonce, uint256 deadline) view returns (bytes32)',
  'function removePasskey(bool backup, uint256 deadline, bytes signature)',
  'event PasskeyRemoved(bytes32 indexed key, bool wasBackup, uint256 nonce)',
  'function evmBalance() view returns (uint256)',
  'function evmUsdcDecimals() view returns (uint8)',
  'function moveToEvmDigest(uint64 amount, uint256 nonce, uint256 deadline) view returns (bytes32)',
  'function moveToEvm(uint64 amount, uint256 deadline, bool byBackup, bytes signature)',
  'event MovedToEvm(uint64 amount, uint256 nonce, bool byBackup)',
  'function withdrawFromEvmDigest(address to, uint64 amount, uint256 nonce, uint256 deadline) view returns (bytes32)',
  'function withdrawFromEvm(address to, uint64 amount, uint256 deadline, bool byBackup, bytes signature)',
  'event WithdrawnFromEvm(address indexed to, uint64 amount, uint256 nonce, bool byBackup)',
  'error NotWholeUnits()',
  'error TransferFailed()',
  'error PasskeyGone()',
  'error AddressWaiting()',
  'error NoAmount()',
  'error OverDayLimit()',
  'error AlreadyListed()',
  'error Expired()',
  'error NoAddress()',
  'error NoKey()',
  'error NotListed()',
  'error NotPqSignature()',
]);

const SIGNATURE_SECONDS = 15 * 60;
const RECEIPT_MS = 20_000;

export function pqRefusal(status: TRPCError['code'], code: string, message: string): TRPCError {
  return new TRPCError({ code: status, message: `${code}: ${message}`, cause: Object.assign(new Error(message), { code }) });
}

const hex = (value: string): Hex => `0x${value.slice(2)}`;

const sameKey = () =>
  pqRefusal('BAD_REQUEST', 'protocol.pq_account_no_backup', 'the account needs a second passkey as its backup; nothing was sent.');

export async function readPqAccount(chain: PqAccountChain, factory: Address, owner: Address): Promise<ProtocolPqAccount | null> {
  const account = await chain.readContract({ address: factory, abi: PQ_FACTORY_ABI, functionName: 'accountOf', args: [owner] });
  if (account === zeroAddress) return null;
  return readPqKeys(chain, account);
}

async function readPqKeys(chain: PqAccountChain, account: Address): Promise<ProtocolPqAccount> {
  const [mainKey, backupKey] = await Promise.all([
    chain.readContract({ address: account, abi: ACCOUNT_ABI, functionName: 'mainKey' }),
    chain.readContract({ address: account, abi: ACCOUNT_ABI, functionName: 'backupKey' }),
  ]);
  return { address: getAddress(account), mainKey, backupKey };
}

interface Keys {
  mainKey: string;
  backupKey: string;
}

interface TurnOn {
  setting: PqAccountSetting;
  chainId: number;
  owner: Address;
  keys: Keys;
  now: Date;
}

export function turnOnTypedData({ setting, chainId, owner, keys, now }: TurnOn) {
  if (keys.mainKey === keys.backupKey) throw sameKey();
  const deadline = String(Math.floor(now.getTime() / 1000) + SIGNATURE_SECONDS);
  const typedData = {
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' },
      ],
      TurnOn: [
        { name: 'owner', type: 'address' },
        { name: 'mainKey', type: 'bytes32' },
        { name: 'backupKey', type: 'bytes32' },
        { name: 'deadline', type: 'uint256' },
      ],
    },
    primaryType: 'TurnOn',
    domain: { name: 'INTAFACED post-quantum account', version: '1', chainId, verifyingContract: getAddress(setting.factory) },
    message: { owner, mainKey: keys.mainKey, backupKey: keys.backupKey, deadline },
  } satisfies ProtocolTypedData;
  return { typedData, deadline };
}

const REVERTED: Record<string, () => TRPCError> = {
  BackupKeyMissing: sameKey,
  Expired: () =>
    pqRefusal('PRECONDITION_FAILED', 'protocol.pq_account_expired', 'the signature’s time has passed; sign again. Nothing was sent.'),
  NotOwnerSignature: () =>
    pqRefusal('FORBIDDEN', 'protocol.pq_account_signature', 'the signature is not your wallet’s over these keys; nothing was sent.'),
};

export interface Relay {
  chain: PqAccountChain;
  setting: PqAccountSetting;
  take: (call: { to: Address; data: Hex }) => Promise<void>;
  post: (url: string, body: unknown) => Promise<{ status: number; body: unknown }>;
}

const relayed = z.object({ status: z.literal(200), body: z.object({ hash: z.string().regex(/^0x[0-9a-f]{64}$/i) }) });

async function relay({ setting, take, post }: Relay, to: Address, data: Hex): Promise<Hex> {
  await take({ to, data });
  const sent = relayed.safeParse(await post(setting.relayUrl, { to, data }).catch(() => null));
  if (!sent.success)
    throw pqRefusal('SERVICE_UNAVAILABLE', 'protocol.pq_account_relay_down', 'the relayer that pays the network fee did not take it.');
  return hex(sent.data.body.hash);
}

export async function turnOnPqAccount(
  relayDeps: Relay,
  owner: Address,
  input: Keys & { deadline: string; signature: string },
): Promise<ProtocolPqAccount> {
  const { chain, setting } = relayDeps;
  const existing = await readPqAccount(chain, setting.factory, owner);
  if (existing) return existing;
  const { r, s, yParity } = hexToSignature(hex(input.signature));
  const call = {
    address: setting.factory,
    abi: PQ_FACTORY_ABI,
    functionName: 'turnOn',
    args: [owner, hex(input.mainKey), hex(input.backupKey), BigInt(input.deadline), r, s, yParity + 27],
  } as const;
  try {
    await chain.simulateContract(call);
  } catch (err) {
    throw REVERTED[revertName(err) ?? '']?.() ?? err;
  }
  const sent = await relay(relayDeps, setting.factory, encodeFunctionData(call));
  await chain.waitForTransactionReceipt({ hash: sent, timeout: RECEIPT_MS }).catch(() => null);
  const made = await readPqAccount(chain, setting.factory, owner);
  if (!made) throw pqRefusal('CONFLICT', 'protocol.pq_account_pending', 'it was sent and the chain has not reported it yet.');
  return made;
}

const PQ_TRADING_KEY_NAME = 'pq-trading';
/** External: The longest a trading key's approval may last, as the venue allows (Hyperliquid: 180 days). */
const MAX_KEY_MS = 180 * 24 * 60 * 60 * 1000;

const noAccount = () =>
  pqRefusal('PRECONDITION_FAILED', 'protocol.pq_account_off', 'turn your post-quantum account on first; nothing was sent.');

export async function ownPqAccount(chain: PqAccountChain, factory: Address, owner: Address): Promise<ProtocolPqAccount> {
  const account = await readPqAccount(chain, factory, owner);
  if (!account) throw noAccount();
  return account;
}

interface TradingKeyPrepare {
  chain: PqAccountChain;
  chainId: number;
  account: Address;
  key: Address;
  validUntil: string;
  now: Date;
}

export async function tradingKeyToSign({ chain, chainId, account, key, validUntil, now }: TradingKeyPrepare) {
  const until = Number(validUntil);
  if (until <= now.getTime() || until > now.getTime() + MAX_KEY_MS)
    throw pqRefusal(
      'BAD_REQUEST',
      'protocol.pq_trading_key_expiry',
      'a trading key’s approval ends in the future and at most 180 days ahead; nothing was prepared.',
    );
  const name = `${PQ_TRADING_KEY_NAME} valid_until ${validUntil}`;
  const block = await chain.getBlock();
  const deadline = block.timestamp + BigInt(SIGNATURE_SECONDS);
  const nonce = await chain.readContract({ address: account, abi: ACCOUNT_ABI, functionName: 'nonce' });
  const digest = await chain.readContract({
    address: account,
    abi: ACCOUNT_ABI,
    functionName: 'approveTradingKeyDigest',
    args: [key, name, nonce, deadline],
  });
  return { account, chainId, key: getAddress(key), name, nonce: String(nonce), deadline: String(deadline), digest: digest.toLowerCase() };
}

const passkeyRemoved = () =>
  pqRefusal(
    'FORBIDDEN',
    'protocol.pq_passkey_removed',
    'that passkey was removed from your account and approves nothing now; nothing was sent.',
  );

const PQ_REVERTED: Record<string, () => TRPCError> = {
  NotPqSignature: () =>
    pqRefusal(
      'FORBIDDEN',
      'protocol.pq_signature',
      'the post-quantum signature is not your passkey’s over this approval; nothing was sent.',
    ),
  Expired: () =>
    pqRefusal('PRECONDITION_FAILED', 'protocol.pq_account_expired', 'the signature’s time has passed; sign again. Nothing was sent.'),
  PasskeyGone: () => passkeyRemoved(),
};

export async function approvePqTradingKey(
  relayDeps: Relay,
  account: Address,
  input: { key: string; name: string; deadline: string; by: 'main' | 'backup'; signature: string },
) {
  const { chain } = relayDeps;
  const call = {
    address: account,
    abi: ACCOUNT_ABI,
    functionName: 'approveTradingKey',
    args: [getAddress(input.key), input.name, BigInt(input.deadline), input.by === 'backup', hex(input.signature)],
  } as const;
  try {
    await chain.simulateContract(call);
  } catch (err) {
    throw PQ_REVERTED[revertName(err) ?? '']?.() ?? err;
  }
  const sent = await relay(relayDeps, account, encodeFunctionData(call));
  const receipt = await chain.waitForTransactionReceipt({ hash: sent, timeout: RECEIPT_MS }).catch(() => null);
  const approved = receipt
    ? parseEventLogs({ abi: ACCOUNT_ABI, eventName: 'TradingKeyApproved', logs: receipt.logs }).find(
        (log) => log.address.toLowerCase() === account.toLowerCase() && log.args.key.toLowerCase() === input.key.toLowerCase(),
      )
    : undefined;
  if (!approved) throw pqRefusal('CONFLICT', 'protocol.pq_account_pending', 'it was sent and the chain has not reported it yet.');
  return { account: getAddress(account), key: getAddress(approved.args.key), name: approved.args.name, nonce: String(approved.args.nonce) };
}

const WITHDRAWAL_ADDRESS_ACTION = {
  add: keccak256(toHex('INTAFACED post-quantum account v1: add withdrawal address')),
  cancel: keccak256(toHex('INTAFACED post-quantum account v1: cancel withdrawal address')),
} as const;
export type WithdrawalAddressAction = keyof typeof WITHDRAWAL_ADDRESS_ACTION;

export async function readWithdrawalAddresses(chain: PqAccountChain, account: Address) {
  const [delay, [addresses, usableAts], dayLimit, leftToday, evmBalance] = await Promise.all([
    chain.readContract({ address: account, abi: ACCOUNT_ABI, functionName: 'addressDelay' }),
    chain.readContract({ address: account, abi: ACCOUNT_ABI, functionName: 'withdrawalAddresses' }),
    chain.readContract({ address: account, abi: ACCOUNT_ABI, functionName: 'dayLimit' }),
    chain.readContract({ address: account, abi: ACCOUNT_ABI, functionName: 'leftToday' }),
    chain.readContract({ address: account, abi: ACCOUNT_ABI, functionName: 'evmBalance' }),
  ]);
  return {
    account: getAddress(account),
    delaySeconds: String(delay),
    addresses: addresses.map((address, i) => ({ address: getAddress(address), usableAt: String(usableAts[i]) })),
    dayLimit: usdcOfWei(dayLimit),
    leftToday: usdcOfWei(leftToday),
    evmBalance: usdcOfWei(evmBalance),
  };
}

const addressRefusal = {
  listed: () => pqRefusal('CONFLICT', 'protocol.pq_address_listed', 'that address is already on your list; nothing was prepared or sent.'),
  notListed: () =>
    pqRefusal('PRECONDITION_FAILED', 'protocol.pq_address_not_listed', 'that address is not on your list; nothing was prepared or sent.'),
  invalid: () =>
    pqRefusal(
      'BAD_REQUEST',
      'protocol.pq_address_invalid',
      'money can’t be sent to the zero address or to the account itself; nothing was prepared or sent.',
    ),
};

interface AddressPrepare {
  chain: PqAccountChain;
  chainId: number;
  account: Address;
  action: WithdrawalAddressAction;
  to: Address;
}

export async function withdrawalAddressToSign({ chain, chainId, account, action, to }: AddressPrepare) {
  if (to === zeroAddress || to.toLowerCase() === account.toLowerCase()) throw addressRefusal.invalid();
  const [usableAt, delay, nonce, block] = await Promise.all([
    chain.readContract({ address: account, abi: ACCOUNT_ABI, functionName: 'usableAt', args: [to] }),
    chain.readContract({ address: account, abi: ACCOUNT_ABI, functionName: 'addressDelay' }),
    chain.readContract({ address: account, abi: ACCOUNT_ABI, functionName: 'nonce' }),
    chain.getBlock(),
  ]);
  if (action === 'add' && usableAt !== 0n) throw addressRefusal.listed();
  if (action === 'cancel' && usableAt === 0n) throw addressRefusal.notListed();
  const deadline = block.timestamp + BigInt(SIGNATURE_SECONDS);
  const digest = await chain.readContract({
    address: account,
    abi: ACCOUNT_ABI,
    functionName: 'withdrawalAddressDigest',
    args: [WITHDRAWAL_ADDRESS_ACTION[action], to, nonce, deadline],
  });
  return {
    account,
    chainId,
    action,
    to: getAddress(to),
    delaySeconds: String(delay),
    nonce: String(nonce),
    deadline: String(deadline),
    digest: digest.toLowerCase(),
  };
}

const ADDRESS_REVERTED: Record<string, () => TRPCError> = {
  ...PQ_REVERTED,
  AlreadyListed: addressRefusal.listed,
  NotListed: addressRefusal.notListed,
  NoAddress: addressRefusal.invalid,
};

export async function sendWithdrawalAddress(
  relayDeps: Relay,
  account: Address,
  input: { action: WithdrawalAddressAction; to: string; deadline: string; by: 'main' | 'backup'; signature: string },
) {
  const { chain } = relayDeps;
  const to = getAddress(input.to);
  const call = {
    address: account,
    abi: ACCOUNT_ABI,
    functionName: input.action === 'add' ? 'addWithdrawalAddress' : 'cancelWithdrawalAddress',
    args: [to, BigInt(input.deadline), input.by === 'backup', hex(input.signature)],
  } as const;
  try {
    await chain.simulateContract(call);
  } catch (err) {
    throw ADDRESS_REVERTED[revertName(err) ?? '']?.() ?? err;
  }
  const sent = await relay(relayDeps, account, encodeFunctionData(call));
  const receipt = await chain.waitForTransactionReceipt({ hash: sent, timeout: RECEIPT_MS }).catch(() => null);
  const eventName = input.action === 'add' ? 'WithdrawalAddressAdded' : 'WithdrawalAddressCancelled';
  const done = receipt
    ? parseEventLogs({ abi: ACCOUNT_ABI, eventName, logs: receipt.logs }).some(
        (log) => log.address.toLowerCase() === account.toLowerCase() && log.args.to.toLowerCase() === to.toLowerCase(),
      )
    : false;
  if (!done) throw pqRefusal('CONFLICT', 'protocol.pq_account_pending', 'it was sent and the chain has not reported it yet.');
  return readWithdrawalAddresses(chain, account);
}

const USDC_WEI_DECIMALS = 8;
const UINT64_MAX = 2n ** 64n - 1n;
const USDC_AMOUNT = /^(0|[1-9][0-9]{0,10})(\.[0-9]{1,8})?$/;

export function weiOfUsdc(amount: string): bigint | null {
  if (!USDC_AMOUNT.test(amount)) return null;
  const wei = parseUnits(amount, USDC_WEI_DECIMALS);
  return wei > 0n && wei <= UINT64_MAX ? wei : null;
}

export function usdcOfWei(wei: bigint): string {
  return formatUnits(wei, USDC_WEI_DECIMALS);
}

const withdrawRefusal = {
  notListed: () =>
    pqRefusal(
      'PRECONDITION_FAILED',
      'protocol.pq_address_not_listed',
      'that address is not on your withdrawal list: money leaves only to an address on it. Nothing was prepared or sent.',
    ),
  waiting: () =>
    pqRefusal(
      'PRECONDITION_FAILED',
      'protocol.pq_address_waiting',
      'that address is still waiting out its delay; it can receive money once its wait is over. Nothing was prepared or sent.',
    ),
  amount: () =>
    pqRefusal(
      'BAD_REQUEST',
      'protocol.pq_withdraw_amount',
      'the amount must be above zero, to at most 8 decimals; nothing was prepared or sent.',
    ),
  overLimit: (left: string) =>
    pqRefusal(
      'PRECONDITION_FAILED',
      'protocol.pq_withdraw_over_limit',
      `that is more than is left of today’s limit (${left} USDC left); nothing was prepared or sent.`,
    ),
  evmUnits: (decimals: number) =>
    pqRefusal(
      'BAD_REQUEST',
      'protocol.pq_evm_units',
      `the HyperEVM side counts USDC to ${decimals} decimals, so the amount must too; nothing was prepared or sent.`,
    ),
  evmShort: (held: string) =>
    pqRefusal(
      'PRECONDITION_FAILED',
      'protocol.pq_evm_short',
      `that is more than the HyperEVM side holds (${held} USDC); nothing was prepared or sent.`,
    ),
};

export type WithdrawFrom = 'venue' | 'evm';

async function checkEvmUnits(chain: PqAccountChain, account: Address, wei: bigint): Promise<void> {
  const decimals = await chain.readContract({ address: account, abi: ACCOUNT_ABI, functionName: 'evmUsdcDecimals' });
  if (wei % 10n ** BigInt(USDC_WEI_DECIMALS - decimals) !== 0n) throw withdrawRefusal.evmUnits(decimals);
}

interface WithdrawPrepare {
  chain: PqAccountChain;
  chainId: number;
  account: Address;
  to: Address;
  amount: string;
  from?: WithdrawFrom;
}

export async function withdrawToSign({ chain, chainId, account, to, amount, from = 'venue' }: WithdrawPrepare) {
  const wei = weiOfUsdc(amount);
  if (wei === null) throw withdrawRefusal.amount();
  const [usableAt, left, nonce, block] = await Promise.all([
    chain.readContract({ address: account, abi: ACCOUNT_ABI, functionName: 'usableAt', args: [to] }),
    chain.readContract({ address: account, abi: ACCOUNT_ABI, functionName: 'leftToday' }),
    chain.readContract({ address: account, abi: ACCOUNT_ABI, functionName: 'nonce' }),
    chain.getBlock(),
  ]);
  if (usableAt === 0n) throw withdrawRefusal.notListed();
  if (block.timestamp < usableAt) throw withdrawRefusal.waiting();
  if (wei > left) throw withdrawRefusal.overLimit(usdcOfWei(left));
  if (from === 'evm') {
    await checkEvmUnits(chain, account, wei);
    const held = await chain.readContract({ address: account, abi: ACCOUNT_ABI, functionName: 'evmBalance' });
    if (wei > held) throw withdrawRefusal.evmShort(usdcOfWei(held));
  }
  const deadline = block.timestamp + BigInt(SIGNATURE_SECONDS);
  const digest = await chain.readContract({
    address: account,
    abi: ACCOUNT_ABI,
    functionName: from === 'evm' ? 'withdrawFromEvmDigest' : 'withdrawDigest',
    args: [to, wei, nonce, deadline],
  });
  return {
    account,
    chainId,
    from,
    to: getAddress(to),
    amount: usdcOfWei(wei),
    amountWei: String(wei),
    leftToday: usdcOfWei(left),
    nonce: String(nonce),
    deadline: String(deadline),
    digest: digest.toLowerCase(),
  };
}

export async function sendPqWithdrawal(
  relayDeps: Relay,
  account: Address,
  input: { to: string; amount: string; from?: WithdrawFrom; deadline: string; by: 'main' | 'backup'; signature: string },
) {
  const { chain } = relayDeps;
  const from = input.from ?? 'venue';
  const wei = weiOfUsdc(input.amount);
  if (wei === null) throw withdrawRefusal.amount();
  const to = getAddress(input.to);
  const call = {
    address: account,
    abi: ACCOUNT_ABI,
    functionName: from === 'evm' ? 'withdrawFromEvm' : 'withdraw',
    args: [to, wei, BigInt(input.deadline), input.by === 'backup', hex(input.signature)],
  } as const;
  try {
    await chain.simulateContract(call);
  } catch (err) {
    const name = revertName(err) ?? '';
    if (name === 'OverDayLimit') {
      const left = await chain.readContract({ address: account, abi: ACCOUNT_ABI, functionName: 'leftToday' });
      throw withdrawRefusal.overLimit(usdcOfWei(left));
    }
    const refused: Record<string, () => TRPCError> = {
      ...PQ_REVERTED,
      NotListed: withdrawRefusal.notListed,
      AddressWaiting: withdrawRefusal.waiting,
      NoAmount: withdrawRefusal.amount,
    };
    if (from === 'evm') {
      if (name === 'NotWholeUnits') await checkEvmUnits(chain, account, wei);
      const held = await chain.readContract({ address: account, abi: ACCOUNT_ABI, functionName: 'evmBalance' });
      if (!refused[name] && wei > held) throw withdrawRefusal.evmShort(usdcOfWei(held));
    }
    throw refused[name]?.() ?? err;
  }
  const sent = await relay(relayDeps, account, encodeFunctionData(call));
  const receipt = await chain.waitForTransactionReceipt({ hash: sent, timeout: RECEIPT_MS }).catch(() => null);
  const withdrawn = receipt
    ? parseEventLogs({ abi: ACCOUNT_ABI, eventName: from === 'evm' ? 'WithdrawnFromEvm' : 'Withdrawn', logs: receipt.logs }).find(
        (log) => log.address.toLowerCase() === account.toLowerCase() && log.args.to.toLowerCase() === to.toLowerCase(),
      )
    : undefined;
  if (!receipt || !withdrawn)
    throw pqRefusal('CONFLICT', 'protocol.pq_account_pending', 'it was sent and the chain has not reported it yet.');
  const block = await chain.getBlock({ blockHash: receipt.blockHash });
  return {
    account: getAddress(account),
    from,
    to,
    amount: usdcOfWei(withdrawn.args.amount),
    nonce: String(withdrawn.args.nonce),
    txHash: receipt.transactionHash.toLowerCase(),
    sentAt: String(block.timestamp),
  };
}

export async function moveToEvmToSign(prepare: { chain: PqAccountChain; chainId: number; account: Address; amount: string }) {
  const { chain, chainId, account, amount } = prepare;
  const wei = weiOfUsdc(amount);
  if (wei === null) throw withdrawRefusal.amount();
  await checkEvmUnits(chain, account, wei);
  const [nonce, block] = await Promise.all([
    chain.readContract({ address: account, abi: ACCOUNT_ABI, functionName: 'nonce' }),
    chain.getBlock(),
  ]);
  const deadline = block.timestamp + BigInt(SIGNATURE_SECONDS);
  const digest = await chain.readContract({
    address: account,
    abi: ACCOUNT_ABI,
    functionName: 'moveToEvmDigest',
    args: [wei, nonce, deadline],
  });
  return {
    account,
    chainId,
    amount: usdcOfWei(wei),
    amountWei: String(wei),
    nonce: String(nonce),
    deadline: String(deadline),
    digest: digest.toLowerCase(),
  };
}

export async function sendMoveToEvm(
  relayDeps: Relay,
  account: Address,
  input: { amount: string; deadline: string; by: 'main' | 'backup'; signature: string },
) {
  const { chain } = relayDeps;
  const wei = weiOfUsdc(input.amount);
  if (wei === null) throw withdrawRefusal.amount();
  const call = {
    address: account,
    abi: ACCOUNT_ABI,
    functionName: 'moveToEvm',
    args: [wei, BigInt(input.deadline), input.by === 'backup', hex(input.signature)],
  } as const;
  try {
    await chain.simulateContract(call);
  } catch (err) {
    const name = revertName(err) ?? '';
    if (name === 'NotWholeUnits') await checkEvmUnits(chain, account, wei);
    const refused: Record<string, () => TRPCError> = { ...PQ_REVERTED, NoAmount: withdrawRefusal.amount };
    throw refused[name]?.() ?? err;
  }
  const sent = await relay(relayDeps, account, encodeFunctionData(call));
  const receipt = await chain.waitForTransactionReceipt({ hash: sent, timeout: RECEIPT_MS }).catch(() => null);
  const moved = receipt
    ? parseEventLogs({ abi: ACCOUNT_ABI, eventName: 'MovedToEvm', logs: receipt.logs }).find(
        (log) => log.address.toLowerCase() === account.toLowerCase() && log.args.amount === wei,
      )
    : undefined;
  if (!receipt || !moved) throw pqRefusal('CONFLICT', 'protocol.pq_account_pending', 'it was sent and the chain has not reported it yet.');
  const block = await chain.getBlock({ blockHash: receipt.blockHash });
  return {
    account: getAddress(account),
    amount: usdcOfWei(moved.args.amount),
    nonce: String(moved.args.nonce),
    txHash: receipt.transactionHash.toLowerCase(),
    sentAt: String(block.timestamp),
  };
}

const REMOVED_KEY = `0x${'0'.repeat(64)}`;
export type PqPasskey = 'main' | 'backup';
const other = (which: PqPasskey): PqPasskey => (which === 'main' ? 'backup' : 'main');

export async function removePasskeyToSign(prepare: { chain: PqAccountChain; chainId: number; account: Address; remove: PqPasskey }) {
  const { chain, chainId, account, remove } = prepare;
  const [keys, nonce, block] = await Promise.all([
    readPqKeys(chain, account),
    chain.readContract({ address: account, abi: ACCOUNT_ABI, functionName: 'nonce' }),
    chain.getBlock(),
  ]);
  const key = remove === 'main' ? keys.mainKey : keys.backupKey;
  const signer = remove === 'main' ? keys.backupKey : keys.mainKey;
  if (key === REMOVED_KEY || signer === REMOVED_KEY) throw passkeyRemoved();
  const deadline = block.timestamp + BigInt(SIGNATURE_SECONDS);
  const digest = await chain.readContract({
    address: account,
    abi: ACCOUNT_ABI,
    functionName: 'removePasskeyDigest',
    args: [hex(key), remove === 'backup', nonce, deadline],
  });
  return { account, chainId, remove, key, nonce: String(nonce), deadline: String(deadline), digest: digest.toLowerCase() };
}

export async function sendRemovePasskey(
  relayDeps: Relay,
  account: Address,
  input: { remove: PqPasskey; deadline: string; by: PqPasskey; signature: string },
): Promise<ProtocolPqAccount> {
  const { chain } = relayDeps;
  if (input.by !== other(input.remove))
    throw pqRefusal(
      'BAD_REQUEST',
      'protocol.pq_passkey_self',
      'a passkey can’t approve its own removal; the other one does. Nothing was sent.',
    );
  const call = {
    address: account,
    abi: ACCOUNT_ABI,
    functionName: 'removePasskey',
    args: [input.remove === 'backup', BigInt(input.deadline), hex(input.signature)],
  } as const;
  try {
    await chain.simulateContract(call);
  } catch (err) {
    throw PQ_REVERTED[revertName(err) ?? '']?.() ?? err;
  }
  const sent = await relay(relayDeps, account, encodeFunctionData(call));
  const receipt = await chain.waitForTransactionReceipt({ hash: sent, timeout: RECEIPT_MS }).catch(() => null);
  const removed = receipt
    ? parseEventLogs({ abi: ACCOUNT_ABI, eventName: 'PasskeyRemoved', logs: receipt.logs }).some(
        (log) => log.address.toLowerCase() === account.toLowerCase() && log.args.wasBackup === (input.remove === 'backup'),
      )
    : false;
  if (!removed) throw pqRefusal('CONFLICT', 'protocol.pq_account_pending', 'it was sent and the chain has not reported it yet.');
  return readPqKeys(chain, account);
}
