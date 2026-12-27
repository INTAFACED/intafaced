import type { Places } from './keeps';

/** Whose it is: a made-up address that nobody has a key for, and what a press on this page signs with. Neither ever leaves the browser. */
export interface Here {
  readonly id: string;
  readonly address: string;
  readonly seal: string;
}

const KEY = 'intafaced.next.here';
const OWN = `${KEY}.own`;
const hex = (bytes: number): string =>
  [...globalThis.crypto.getRandomValues(new Uint8Array(bytes))].map((one) => one.toString(16).padStart(2, '0')).join('');

/** What this browser holds, or for as long as the page is open where it keeps nothing. */
function placesOf(): Places {
  const inPage = new Map<string, string>();
  const held: Places = { getItem: (key) => inPage.get(key) ?? null, setItem: (key, value) => void inPage.set(key, value) };
  try {
    const all = globalThis.localStorage;
    all.setItem(`${KEY}.try`, '1');
    all.removeItem(`${KEY}.try`);
    return all;
  } catch {
    return held;
  }
}

export function ownPlace() {
  let places: Places | null = null;
  let account: Here | null = null;
  const at = () => (places ??= placesOf());
  return {
    key: `${KEY}.account`,
    places: at,
    account(): Here {
      if (account) return account;
      const was = /^0x[0-9a-f]{40}$/.exec(at().getItem(OWN) ?? '')?.[0];
      const address = was ?? `0x${hex(20)}`;
      if (!was) at().setItem(OWN, address);
      return (account = { id: `here:${address}`, address, seal: `0x${hex(65)}` });
    },
  };
}
