/**
 * The first questions of a page, asked the moment somebody is signed in. Without this they wait for each other: for the wallet, for the files of the
 * room that stands there, and the prices of the coins for the list of the coins.
 *
 * Until their wallet is known they are asked for the one this device saw last for this person. Nothing is shown from here: each answer lies under the
 * wallet it was asked for, and a screen reads only the one that is theirs now. If that is another one, these are never read.
 */
import type { Get, Store } from './store';

export interface FirstDeps {
  readonly userId: Store<string | null>;
  readonly owner: Store<{ address: string | null; unknown: boolean }>;
  /** The wallet of this person at their last visit. Null: this device doesn't know. */
  readonly last: (user: string) => string | null;
  /** What to ask about a wallet. */
  readonly of: (address: string, user: string) => readonly Store<unknown>[];
}

/** By then the room that stands there has asked for all it needs itself, and keeps those going. */
const UNTIL_MS = 10_000;

export function startFirst({ userId, owner, last, of }: FirstDeps): () => void {
  const read: Get = (one) => one.read();
  let asked: { readonly user: string; readonly address: string; end(): void } | null = null;
  let over: { readonly user: string; readonly address: string } | null = null;
  const end = () => {
    asked?.end();
    asked = null;
  };
  const look = () => {
    const user = read(userId);
    if (user === null) return end();
    const { address: now, unknown } = read(owner);
    const address = now ?? (unknown ? last(user) : null);
    if (asked?.user === user && asked.address === address) return;
    end();
    if (!address || (over?.user === user && over.address === address)) return;
    over = { user, address };
    const stops = of(address, user).map((one) => one.watch(() => undefined));
    const timer = setTimeout(end, UNTIL_MS);
    asked = {
      user,
      address,
      end() {
        clearTimeout(timer);
        for (const stop of stops) stop();
      },
    };
  };
  const watching = [userId.watch(look), owner.watch(look)];
  look();
  return () => {
    for (const stop of watching) stop();
    end();
  };
}
