import {
  encodeFunctionData,
  getAddress,
  hexToSignature,
  parseAbi,
  parseEventLogs,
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

/**
 * THE POST-QUANTUM ACCOUNT (J-wallet-27): a contract that is the person's alone (contracts/pq/PqAccount.sol), made from the
 * public keys of their two passkeys and their own wallet's signature over both. This service holds no key and keeps no
 * record: the chain says who has an account. A relayer sends the person's signed call and pays its gas; it can send
 * nothing else. Off on a mainnet until an outside audit passes.
 */
export interface PqAccountSetting {
  /** The PqAccountFactory on this service's chain. */
  factory: Address;
  /** Where a signed turn-on is handed to the relayer. */
  relayUrl: string;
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
  'error Expired()',
  'error NoKey()',
  'error NotPqSignature()',
]);

/** How long the person's signature can be used: long enough for a passkey prompt, short enough never to be kept. */
const SIGNATURE_SECONDS = 15 * 60;
/** How long a sent turn-on is waited for before the person is told it is still on its way. */
const RECEIPT_MS = 20_000;

/** `code` leads the message and is the cause's code, as every svc-protocol refusal's. */
export function pqRefusal(status: TRPCError['code'], code: string, message: string): TRPCError {
  return new TRPCError({ code: status, message: `${code}: ${message}`, cause: Object.assign(new Error(message), { code }) });
}

const hex = (value: string): Hex => `0x${value.slice(2)}`;

const sameKey = () =>
  pqRefusal('BAD_REQUEST', 'protocol.pq_account_no_backup', 'the account needs a second passkey as its backup; nothing was sent.');

/** The owner's account as the chain reports it; null when they have none. */
export async function readPqAccount(chain: PqAccountChain, factory: Address, owner: Address): Promise<ProtocolPqAccount | null> {
  const account = await chain.readContract({ address: factory, abi: PQ_FACTORY_ABI, functionName: 'accountOf', args: [owner] });
  if (account === zeroAddress) return null;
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

/** What the person's own wallet signs to turn the account on. */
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

interface Relay {
  chain: PqAccountChain;
  setting: PqAccountSetting;
  post: (url: string, body: unknown) => Promise<{ status: number; body: unknown }>;
}

/** The relayer's answer to a call it sent. */
const relayed = z.object({ status: z.literal(200), body: z.object({ hash: z.string().regex(/^0x[0-9a-f]{64}$/i) }) });

/**
 * Hands the person's signed turn-on to the relayer and answers the account the chain then reports. One account per wallet:
 * a person who has one gets it back and nothing is sent, and a second send (a crash before the first was seen) reverts.
 */
export async function turnOnPqAccount(
  { chain, setting, post }: Relay,
  owner: Address,
  input: Keys & { deadline: string; signature: string },
): Promise<ProtocolPqAccount> {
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
  const sent = relayed.safeParse(await post(setting.relayUrl, { to: setting.factory, data: encodeFunctionData(call) }).catch(() => null));
  if (!sent.success)
    throw pqRefusal('SERVICE_UNAVAILABLE', 'protocol.pq_account_relay_down', 'the relayer that pays the network fee did not take it.');
  await chain.waitForTransactionReceipt({ hash: hex(sent.data.body.hash), timeout: RECEIPT_MS }).catch(() => null);
  const made = await readPqAccount(chain, setting.factory, owner);
  if (!made) throw pqRefusal('CONFLICT', 'protocol.pq_account_pending', 'it was sent and the chain has not reported it yet.');
  return made;
}

/** The name a post-quantum account's trading key is approved under: one name, so each new key replaces the last. */
const PQ_TRADING_KEY_NAME = 'pq-trading';
/** The longest a trading key's approval may last, as the venue allows (Hyperliquid: 180 days). */
const MAX_KEY_MS = 180 * 24 * 60 * 60 * 1000;

const noAccount = () =>
  pqRefusal('PRECONDITION_FAILED', 'protocol.pq_account_off', 'turn your post-quantum account on first; nothing was sent.');

/** The person's account, or a refusal naming why there is none. */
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

/**
 * What one of the person's passkeys signs to approve `key` (J-wallet-27 #4): the digest the account itself computes over
 * the key, its name with its expiry, this chain, the account, the account's next nonce and a deadline. Read from the
 * chain, so the signature is for the nonce the account will check.
 */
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

const PQ_REVERTED: Record<string, () => TRPCError> = {
  NotPqSignature: () =>
    pqRefusal(
      'FORBIDDEN',
      'protocol.pq_signature',
      'the post-quantum signature is not your passkey’s over this approval; nothing was sent.',
    ),
  Expired: () =>
    pqRefusal('PRECONDITION_FAILED', 'protocol.pq_account_expired', 'the signature’s time has passed; sign again. Nothing was sent.'),
};

/**
 * Hands the person's post-quantum signature over a trading key's approval to the relayer, and answers what the chain then
 * reports: the account's own TradingKeyApproved for this key. The account checks the signature and spends its nonce, so a
 * second send of the same signature reverts and moves nothing.
 */
export async function approvePqTradingKey(
  { chain, post, setting }: Relay,
  account: Address,
  input: { key: string; name: string; deadline: string; by: 'main' | 'backup'; signature: string },
) {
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
  const sent = relayed.safeParse(await post(setting.relayUrl, { to: account, data: encodeFunctionData(call) }).catch(() => null));
  if (!sent.success)
    throw pqRefusal('SERVICE_UNAVAILABLE', 'protocol.pq_account_relay_down', 'the relayer that pays the network fee did not take it.');
  const receipt = await chain.waitForTransactionReceipt({ hash: hex(sent.data.body.hash), timeout: RECEIPT_MS }).catch(() => null);
  const approved = receipt
    ? parseEventLogs({ abi: ACCOUNT_ABI, eventName: 'TradingKeyApproved', logs: receipt.logs }).find(
        (log) => log.address.toLowerCase() === account.toLowerCase() && log.args.key.toLowerCase() === input.key.toLowerCase(),
      )
    : undefined;
  if (!approved) throw pqRefusal('CONFLICT', 'protocol.pq_account_pending', 'it was sent and the chain has not reported it yet.');
  return { account: getAddress(account), key: getAddress(approved.args.key), name: approved.args.name, nonce: String(approved.args.nonce) };
}
