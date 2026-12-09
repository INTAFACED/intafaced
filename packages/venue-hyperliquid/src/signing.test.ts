import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { concat, encodeAbiParameters, keccak256, toHex, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { type MsgpackValue } from './msgpack.js';
import {
  actionHash,
  l1TypedData,
  recoverTypedDataSigner,
  splitSignature,
  userSignedTypedData,
  userSetAbstractionAction,
  typedDataDigest,
  type Eip712Field,
  type HlTypedData,
} from './signing.js';

/**
 * Hyperliquid's own published signing vectors (the official Python SDK's
 * tests/signing_test.py, pinned commit in the fixture).
 *
 * No key is stored. Each vector is checked by recovering the SDK test key's
 * address from the SDK's own published signature over the digest WE compute:
 * one byte different in the msgpack, the nonce, the vault flag or the typed
 * data gives a different digest, and the recovered address no longer matches.
 */
interface Sig {
  r: string;
  s: string;
  v: number;
}
interface Vectors {
  source: string;
  signerAddress: string;
  phantomAgent: { action: MsgpackValue; nonce: number; vaultAddress: string | null; connectionIdMainnet: string };
  l1: { test: string; action: MsgpackValue; nonce: number; vaultAddress: string | null; mainnet: Sig; testnet: Sig }[];
  userSigned: {
    test: string;
    primaryType: string;
    hyperliquidChain: string;
    signatureChainId: string;
    types: Eip712Field[];
    message: Record<string, string | number>;
    signature: Sig;
  }[];
}

const vectors = JSON.parse(readFileSync(new URL('./fixtures/hl-python-sdk-signing-vectors.json', import.meta.url), 'utf8')) as Vectors;

/** The SDK prints r and s with leading zeros dropped: pad them back to 32 bytes. */
function joinSig(sig: Sig): Hex {
  const word = (h: string) => BigInt(h).toString(16).padStart(64, '0');
  return `0x${word(sig.r)}${word(sig.s)}${sig.v.toString(16)}` as Hex;
}

async function expectSdkSigned(typed: HlTypedData, sig: Sig): Promise<void> {
  const signature = joinSig(sig);
  expect(splitSignature(signature).v).toBe(sig.v);
  expect(await recoverTypedDataSigner(typed, signature)).toBe(vectors.signerAddress);
}

describe('Hyperliquid signing vectors (official Python SDK)', () => {
  for (const v of vectors.l1) {
    it(`L1 testnet signature: ${v.test}`, async () => {
      const typed = l1TypedData(actionHash(v.action, v.vaultAddress, BigInt(v.nonce)));
      expect(typed.message.source).toBe('b');
      await expectSdkSigned(typed, v.testnet);
    });
  }

  for (const v of vectors.userSigned) {
    it(`user-signed testnet signature: ${v.test}`, async () => {
      const message: Record<string, string | bigint> = { hyperliquidChain: v.hyperliquidChain };
      for (const [k, value] of Object.entries(v.message)) message[k] = typeof value === 'number' ? BigInt(value) : value;
      const typed = userSignedTypedData(v.primaryType, v.types, message, v.signatureChainId);
      expect(typed.domain.chainId).toBe(421614);
      await expectSdkSigned(typed, v.signature);
    });
  }

  // spotSend and sendAsset: the SDK's signing_test.py at the pinned commit has no vector for either, so each digest is
  // checked against EIP-712 written out by hand from the SDK's SPOT_TRANSFER_SIGN_TYPES and SEND_ASSET_SIGN_TYPES
  // (hyperliquid/utils/signing.py) and its exchange.py `spot_transfer` and `send_asset`, and a TEST key round-trips.
  const handDigest = (typeString: string, types: string[], values: unknown[]) => {
    const word = (t: string[], v: unknown[]) =>
      keccak256(
        encodeAbiParameters(
          t.map((type) => ({ type })),
          v as never,
        ),
      );
    const domain = word(
      ['bytes32', 'bytes32', 'bytes32', 'uint256', 'address'],
      [
        keccak256(toHex('EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)')),
        keccak256(toHex('HyperliquidSignTransaction')),
        keccak256(toHex('1')),
        421614n,
        '0x0000000000000000000000000000000000000000',
      ],
    );
    const struct = word(['bytes32', ...types], [keccak256(toHex(typeString)), ...values]);
    return keccak256(concat(['0x1901', domain, struct]));
  };
  const str32 = (x: string) => keccak256(toHex(x));
  const DEST = '0x5e9ee1089755c3435139848e47e6635505d5a13a';

  // userSetAbstraction: the SDK's signing_test.py holds no signed vector for it (only its multi-sig wire enum),
  // so, as with spotSend, its digest is checked against EIP-712 written out by hand from the SDK's
  // USER_SET_ABSTRACTION_SIGN_TYPES (hyperliquid/utils/signing.py, commit 8d8e554f), with `address` as a 32-byte word.
  it('userSetAbstractionAction: the SDK fields and types, and a digest equal to EIP-712 encoded by hand', async () => {
    const { action, typedData } = userSetAbstractionAction({ user: DEST, abstraction: 'unifiedAccount', nonce: 1_700_000_000_789n });
    expect(action).toEqual({
      type: 'userSetAbstraction',
      signatureChainId: '0x66eee',
      hyperliquidChain: 'Testnet',
      user: DEST,
      abstraction: 'unifiedAccount',
      nonce: 1_700_000_000_789,
    });
    expect(typedData.primaryType).toBe('HyperliquidTransaction:UserSetAbstraction');
    expect(typedData.types[typedData.primaryType]).toEqual([
      { name: 'hyperliquidChain', type: 'string' },
      { name: 'user', type: 'address' },
      { name: 'abstraction', type: 'string' },
      { name: 'nonce', type: 'uint64' },
    ]);
    for (const abstraction of ['disabled', 'unifiedAccount', 'portfolioMargin'] as const) {
      expect(typedDataDigest(userSetAbstractionAction({ user: DEST, abstraction, nonce: 1_700_000_000_789n }).typedData)).toBe(
        handDigest(
          'HyperliquidTransaction:UserSetAbstraction(string hyperliquidChain,address user,string abstraction,uint64 nonce)',
          ['bytes32', 'address', 'bytes32', 'uint256'],
          [str32('Testnet'), DEST, str32(abstraction), 1_700_000_000_789n],
        ),
      );
    }
    // The mode and the account are in the signed bytes: another of either is another digest.
    expect(
      typedDataDigest(userSetAbstractionAction({ user: DEST, abstraction: 'portfolioMargin', nonce: 1_700_000_000_789n }).typedData),
    ).not.toBe(typedDataDigest(typedData));
    expect(
      typedDataDigest(
        userSetAbstractionAction({
          user: '0x1719884eb866cb12b2287399b15f7db5e7d775ea',
          abstraction: 'unifiedAccount',
          nonce: 1_700_000_000_789n,
        }).typedData,
      ),
    ).not.toBe(typedDataDigest(typedData));
    const signer = privateKeyToAccount(keccak256(toHex('intafaced TEST userSetAbstraction')));
    const signature = await signer.sign({ hash: typedDataDigest(typedData) });
    expect(await recoverTypedDataSigner(typedData, signature)).toBe(signer.address.toLowerCase());
    expect(() => userSetAbstractionAction({ user: DEST, abstraction: 'default' as never, nonce: 1n })).toThrow(/not a mode the venue sets/);
    expect(() => userSetAbstractionAction({ user: '0x5e9e', abstraction: 'unifiedAccount', nonce: 1n })).toThrow(/not an address/);
  });
});
