// @vitest-environment happy-dom
import { publicKeyToAddress } from 'viem/accounts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addressOfKey } from './keeper-viem';
import { findMainKey, keyFrom, makeMainKey, withMainKey } from './main-key';
import { passkeyDevice } from './passkeys.testkit';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the way from a passkey to the main key', () => {
  // Catches: any change of the recipe. Everybody's account would belong to a key that nobody can make again. The values were worked out by other
  // code than ours (HKDF and the curve by hand, in Python), so they hold the recipe and not only today's code.
  it.each([
    [
      Uint8Array.from({ length: 32 }, (_, i) => i),
      '0x04a854bebba05e6c4b343070d48d29b31e34439e7fbb260de530066abdf3b4d4841a8950912d4286e137f7476a9597ce0a87c24a1db6f96633a7bd8e05cd58726c',
    ],
    [
      new Uint8Array(32).fill(255),
      '0x04758c21c849c8885dab38a0c2cd952d2c0bc4a36a026e18d564270fd2151be9ca60189fba618fdf884dd8b05926683077f045f66d8c4f9b6150e09ec6d2c90567',
    ],
  ] as const)('is the first version for ever', async (answer, publicKey) => {
    expect(await addressOfKey(await keyFrom(answer))).toBe(publicKeyToAddress(publicKey));
  });

  it('is never the passkey’s answer itself, and refuses an answer of another length', async () => {
    const answer = new Uint8Array(32).fill(7);
    expect(await keyFrom(answer)).not.toEqual(answer);
    await expect(keyFrom(new Uint8Array(31))).rejects.toThrow('32 bytes');
  });
});

describe('making a main key', () => {
  it.each([true, false])('gives the same key again before anybody hears of it (answers while making: %s)', async (answersWhileMaking) => {
    const phone = passkeyDevice({ answersWhileMaking });
    phone.use();
    const made = await makeMainKey(addressOfKey);
    if (!made.ok) throw new Error(made.failure);
    // Made once, and asked for afterwards: one more time than it takes to know the key.
    expect(phone.asked).toHaveLength(answersWhileMaking ? 2 : 3);
    expect(phone.asked.every((one) => one.rpId === 'app.intafaced.test' && one.verified === 'required')).toBe(true);
    expect(phone.asked[0]?.attachment).toBe('platform');
    expect(made.data).toMatchObject({ host: 'app.intafaced.test', copied: false });
    const found = await findMainKey(addressOfKey);
    expect(found.ok && found.data.address).toBe(made.data.address);
    expect(await withMainKey(made.data, addressOfKey, addressOfKey)).toEqual({ ok: true, data: made.data.address });
  });

  // Catches: money behind a key that nobody can make a second time.
  it('is refused when the second answer is another one, when nobody confirms, and where the device can’t do it', async () => {
    const broken = passkeyDevice();
    broken.use();
    broken.device.changes = true;
    expect(await makeMainKey(addressOfKey)).toEqual({ ok: false, failure: 'not the same' });
    broken.device.says = false;
    expect(await makeMainKey(addressOfKey)).toEqual({ ok: false, failure: 'cancelled' });
    const old = passkeyDevice({ prf: false });
    old.use();
    expect(await makeMainKey(addressOfKey)).toEqual({ ok: false, failure: 'unsupported' });
    expect(old.asked).toHaveLength(1);
  });
  // Catches: "This device can’t hold a main key" for somebody who took the passkey of their wallet out of the list their device showed.
  it('knows that another passkey was taken, not that the device can’t do it', async () => {
    const phone = passkeyDevice({ prf: false });
    phone.use();
    await makeMainKey(addressOfKey);
    expect(await findMainKey(addressOfKey)).toEqual({ ok: false, failure: 'another passkey' });
  });

  it('says that a passkey can be copied to other devices', async () => {
    passkeyDevice({ copied: true }).use();
    const made = await makeMainKey(addressOfKey);
    expect(made.ok && made.data.copied).toBe(true);
  });

  // Catches: a key of one address of ours working at another, or a person being told that it does.
  it('is gone at another web address', async () => {
    const phone = passkeyDevice();
    phone.use();
    const made = await makeMainKey(addressOfKey);
    if (!made.ok) throw new Error(made.failure);
    phone.device.host = 'desks.intafaced.test';
    phone.use();
    expect(await withMainKey(made.data, addressOfKey, addressOfKey)).toEqual({ ok: false, failure: 'cancelled' });
  });

  it('wipes the key after it was used, also when the work fails', async () => {
    passkeyDevice().use();
    const made = await makeMainKey(addressOfKey);
    if (!made.ok) throw new Error(made.failure);
    const lent: Uint8Array[] = [];
    await withMainKey(made.data, addressOfKey, async (key) => void lent.push(key));
    await expect(
      withMainKey(made.data, addressOfKey, async (key) => {
        lent.push(key);
        throw new Error('no network');
      }),
    ).rejects.toThrow('no network');
    expect(lent.map((key) => key.every((byte) => byte === 0))).toEqual([true, true]);
  });
});
