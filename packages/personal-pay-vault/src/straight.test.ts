import { hashTypedData, keccak256, toHex, type Address } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { describe, expect, it } from 'vitest';
import { GIVES_ADDRESSES, isGiven, placeTypedData, straightId, straightTypedData, type StraightPlace } from './straight.js';
import type { TypedData } from './link.js';

const pretend = privateKeyToAccount(keccak256(toHex('intafaced/pretend-partner/gives-addresses')));
const at = (byte: string): Address => `0x${byte.repeat(20)}`;
/** The same one as in `packages/pretend-rails/src/one-address.test.mjs`: the partner and we have to read the same words. */
const place: StraightPlace = {
  ...{ chainId: 84532, token: at('d1'), payment: 'a-1', from: at('a1'), to: at('b2') },
  ...{ amount: 5_270_325n, until: 1_800_000_000n },
};
const ownWords = ({ domain, types, primaryType, message }: TypedData) => {
  const { EIP712Domain: _, ...own } = types;
  return { domain, types: own, primaryType, message };
};
const signs = (who: typeof pretend, p: StraightPlace) => who.signTypedData(ownWords(placeTypedData(p)));

describe('an address for one payment', () => {
  it('counts when a partner that we know gave it', async () => {
    expect(await isGiven(place, await signs(pretend, place))).toBe(true);
  });
  // Catches: whoever stands between the partner and the wallet puts an address of their own there.
  it('counts for nothing under anybody else’s signature', async () => {
    const stranger = privateKeyToAccount(generatePrivateKey());
    expect(await isGiven(place, await signs(stranger, place))).toBe(false);
    for (const broken of ['0x', `0x${'00'.repeat(65)}`, `0x${'11'.repeat(65)}`] as const) expect(await isGiven(place, broken)).toBe(false);
  });
  it('fits one payment alone: another number, wallet, address, amount, end, token or network is another one', async () => {
    const signature = await signs(pretend, place);
    const others: Partial<StraightPlace>[] = [
      ...[{ payment: 'a-2' }, { from: at('a2') }, { to: at('b3') }, { amount: place.amount + 1n }, { until: place.until + 1n }],
      ...[{ token: at('d2') }, { chainId: 31337 }],
    ];
    for (const other of others) {
      expect(await isGiven({ ...place, ...other }, signature), JSON.stringify(Object.keys(other))).toBe(false);
      expect(straightId({ ...place, ...other }, 'agreed')).not.toBe(straightId(place, 'agreed'));
    }
    expect(straightId(place, 'agreed otherwise')).not.toBe(straightId(place, 'agreed'));
  });
  it('is known on practice networks only, and by the pretend partner’s key alone', () => {
    expect(GIVES_ADDRESSES).toEqual({ 84532: [pretend.address], 31337: [pretend.address] });
  });
  it('is the same message that the pretend partner signs', () => {
    expect(hashTypedData(ownWords(placeTypedData(place)))).toBe('0xd258ad6b279a93b334eaecd602113e8c42b924e3599f7176e0eea050c7db4161');
  });
});
it('asks the wallet for one transfer of exactly that much, to that address, before the end', () => {
  const token = { name: 'USD', version: '2', chainId: 84532, verifyingContract: place.token };
  const { primaryType, message } = straightTypedData(token, place, 'agreed', place.until - 30n);
  expect([primaryType, message]).toEqual([
    'TransferWithAuthorization',
    {
      ...{ from: pretendText(place.from), to: pretendText(place.to), value: '5270325', validAfter: '0' },
      ...{ validBefore: '1799999970', nonce: straightId(place, 'agreed') },
    },
  ]);
});
const pretendText = (address: Address): unknown => expect.stringMatching(new RegExp(`^${address}$`, 'i'));
