import { encodeFunctionData, getAddress, hexToSignature, parseAbi, zeroAddress, type Address, type Hex, type PublicClient } from 'viem';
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

export type PqAccountChain = Pick<PublicClient, 'readContract' | 'simulateContract' | 'waitForTransactionReceipt'>;

const PQ_FACTORY_ABI = parseAbi([
  'function accountOf(address owner) view returns (address)',
  'function turnOn(address owner, bytes32 mainKey, bytes32 backupKey, uint256 deadline, bytes32 r, bytes32 s, uint8 v) returns (address)',
  'error AlreadyOn()',
  'error BackupKeyMissing()',
  'error Expired()',
  'error NotOwnerSignature()',
]);
const ACCOUNT_ABI = parseAbi(['function mainKey() view returns (bytes32)', 'function backupKey() view returns (bytes32)']);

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
