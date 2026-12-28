/**
 * The last picture of a room, kept on this device, so that it stands there again as soon as the next visit knows who this is (`frame/last.ts`). It is only
 * to look at: no order, review or size can read anything out of it.
 *
 * It belongs to one person and one account, as their own screen does. Whoever signs out, in any tab, changes the account or hides their amounts takes it away,
 * and nobody finds the one of somebody else. After seven days it goes the next time the app opens, whoever opens it. Another tab may have taken the note
 * away already, so nothing here asks whether there was one. How it is taken comes later, in a file of its own (`last-picture-take.ts`), because nobody waits
 * for that.
 */
import { onForgetDeviceSessionKeys } from '../../shared/device-session-key';
import { keptHere } from '../../shared/kept-here';
import type { Live, Plug } from '../plug';
import { totalOf } from '../base/total';
import type { Get, Store } from './store';

/**
 * The picture is a file in the browser's own store. Beside it lies a note that says whose it is and where it stands: without one nobody finds the file. Everything
 * in `localStorage` is read before the page's first picture, so nothing large belongs there.
 */
export const STORE = 'intafaced.last-picture';
const own = (user: string | null, name: string): string => `intafaced.next.${user ?? 'visitor'}.${name}`;
/** The desk's, and that of Home, on a computer or on the phone. All of them go together. */
export type Of = 'last' | 'home';
export const nameOf = (user: string | null, of: Of): string => own(user, `${of}-picture`);
const namesOf = (user: string | null): string[] => [nameOf(user, 'last'), nameOf(user, 'home')];
const NOTE = /^intafaced\.next\..+\.(?:last|home)-picture$/;
/**
 * The account this person chose last on this device. The tab in which it changes says so, because another one goes on standing on the account before: that one
 * may not leave a picture any more.
 */
export const chosenOf = (user: string | null): string => own(user, 'last-account');
const CHOSEN = /^intafaced\.next\..+\.last-account$/;
const AFTER_MS = 4_000;
/** So long somebody has seen it, and its small charts are drawn one after the other. */
export const DRAWN_MS = 1_000;
/** By then everything on the page is of after a trade, a stop or a payment: each is asked for again at once, and at the latest every two seconds. */
export const SETTLED_MS = 6_000;
/** After this long it isn't shown any more (`frame/last.ts`, which comes alone and so says it for itself), and nobody has to come back for it to go. */
export const TOO_OLD_MS = 7 * 24 * 3_600_000;
const old = (note: string | null): boolean => {
  try {
    return !(Date.now() - (JSON.parse(note!) as { at: number }).at < TOO_OLD_MS);
  } catch {
    return true;
  }
};
const notes = (is = NOTE): string[] => keptHere.names().filter((name) => is.test(name));
const fileOf = (note: string | null): string[] => {
  try {
    return [(JSON.parse(note!) as { in: readonly [store: string, file: string] }).in[1]];
  } catch {
    return [];
  }
};
/** Takes away every file that no note names. A file is written before its note, and a page may be closed in between. */
export async function sweep(): Promise<void> {
  if (typeof caches === 'undefined') return;
  const named = notes().flatMap((name) => fileOf(keptHere.get(name)));
  if (!named.length) return void (await caches.delete(STORE));
  const all = await caches.open(STORE);
  for (const one of await all.keys()) if (!named.includes(new URL(one.url).pathname)) await all.delete(one);
}

/**
 * What stands on Home is of now, and not from their last visit or from an answer that can't be read again. As long as nobody can say what they have in all,
 * the curve of that isn't drawn anew, and may be one of another account of theirs.
 */
export function ofNow(get: Get, { account, holdings, positions, ...others }: NonNullable<Plug['seen']>): boolean {
  const sum = get(account);
  return (
    sum.is === 'known' &&
    totalOf(sum.value) !== null &&
    get(holdings).is === 'known' &&
    positions !== undefined &&
    get(positions).is === 'known' &&
    Object.values<Live<unknown>>(others).every((one) => get(one).is !== 'old')
  );
}

/** What an account holds, each part as a short sign that another trade, order or payment changes and a price doesn't. A part nobody has read is left out. */
export type Stands = Readonly<Record<string, number>>;
const short = (all: readonly (readonly unknown[])[]): number => {
  let n = 0;
  for (const c of JSON.stringify(all)) n = (n * 31 + c.charCodeAt(0)) | 0;
  return n;
};
/** The last trade says it too: somebody can be in and out again between two looks. */
export function tradesOf(get: Get, { positions, orders, fills }: Pick<Plug, 'positions' | 'orders' | 'fills'>): Stands {
  const [held, waits, made] = [get(positions), get(orders), get(fills)];
  return {
    ...(held.is === 'known' ? { positions: short(held.value.map((p) => [p.market, p.side, p.size, p.entry])) } : {}),
    ...(waits.is === 'known' ? { orders: short(waits.value.map((o) => [o.id, o.size, o.filled, o.price, o.trigger]).sort()) } : {}),
    ...(made.is === 'known' ? { fills: short([[made.value[0]?.id]]) } : {}),
  };
}
/** The dollars in trading change with every price, so of those only the trades and the moves tell. */
export function liesOf(get: Get, holdings: Plug['holdings']): Stands {
  const all = get(holdings);
  return all.is === 'known'
    ? {
        holdings: short(
          all.value
            .flatMap((h) => (h.asset === 'USDC' && h.where === 'trading' ? [] : [[h.asset, h.where, h.amount, h.onItsWay ? 1 : 0]]))
            .sort(),
        ),
      }
    : {};
}
const differs = (a: Stands, b: Stands): boolean => Object.keys(a).some((part) => b[part] !== undefined && a[part] !== b[part]);

export interface Whose {
  /** Null for a visitor, and as long as nobody knows. */
  readonly userId: Store<string | null>;
  /** The server has said that nobody is signed in. */
  readonly visits: Store<boolean>;
  /** The person, their wallet, the exchange and the account behind it. Null while one of them isn't known. */
  readonly account: Store<string | null>;
  readonly hidden: Store<boolean>;
  /** What stands on Home is of now (`ofNow`), or it is a visitor's. */
  readonly fresh: Store<boolean>;
  /** What is open, waits and was traded. */
  readonly trades: Store<Stands>;
  /** What lies where. Home reads it anyway, and nothing else should have to for this. */
  readonly lies: Store<Stands>;
}
/** Gives the picture and what belongs on its note, or null when there is nothing worth keeping. It is asked only while the room stands. */
export type Draw = (user: string | null) => Promise<{ readonly picture: Blob } | null>;

export function createLastPicture({ userId, visits, account, hidden, fresh, trades, lies }: Whose) {
  /**
   * The page shows whoever is here now. When that changes, its charts stand as they were until they are drawn again, and a tab that nobody looks at draws
   * nothing. So there is no picture of it until it has been seen since.
   */
  let drawn = true,
    changes = 0,
    /** So many orders and payments are on their way. */
    sending = 0,
    /** By then what the last trade or payment changed is read. */
    settled = 0;
  const changed = (): void => {
    const mine = ++changes,
      done = (): void => {
        if (mine === changes) drawn = true;
      };
    drawn = false;
    requestAnimationFrame(() => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(done)), DRAWN_MS));
  };
  /** Whose screen this is. Null: nobody can say it yet, or it may not be kept. */
  const whose = (): string | null => {
    if (hidden.read() || !drawn || sending > 0 || Date.now() < settled) return null;
    const user = userId.read(),
      now = account.read();
    if (user === null) return visits.read() ? 'visitor' : null;
    return now !== null && keptHere.get(chosenOf(user)) === now ? now : null;
  };
  /** The notes, the files and the picture that may stand on this page right now, each by itself. */
  const forget = (moved?: true): void => {
    for (const name of notes()) keptHere.drop(name);
    window.__ifcFrame?.away?.(moved);
    sweep().catch(() => undefined);
  };
  /** Whoever isn't here any more leaves nothing. */
  const only = (user: string | null): void => {
    const theirs = [...namesOf(user), chosenOf(user)];
    for (const name of [...notes(), ...notes(CHOSEN)]) if (!theirs.includes(name)) keptHere.drop(name);
    if (window.__ifcFrame?.who !== user) window.__ifcFrame?.away?.();
    sweep().catch(() => undefined);
  };
  /** Whom this tab knew last (null: a visitor), and which account of theirs. */
  let was: string | null | undefined,
    had: string | null = null,
    /** The chosen accounts when this tab began: what another one wrote since is newer than what this one opened with. */
    began = new Map<string, string | null>();
  const signedOut = (): void => {
    for (const name of notes(CHOSEN)) keptHere.drop(name);
    began.clear();
    forget();
  };
  /** `follow` has begun. */
  let follows = false;
  /** What they hold as this tab knew it last. */
  let stood: Stands = {};
  /** Their account isn't any more what the picture shows, so it goes at once: the page may be closed in the next moment. */
  const moved = (): void => {
    forget(true);
    settled = Date.now() + SETTLED_MS;
    changed();
  };
  const moves = (): void => {
    if (!follows || userId.read() === null || account.read() === null) return;
    const now = { ...trades.read(), ...lies.read() },
      was = namesOf(userId.read()).flatMap((name): Stands[] => {
        try {
          return [(JSON.parse(keptHere.get(name)!) as { stands?: Stands }).stands ?? {}];
        } catch {
          return [];
        }
      }),
      another = differs(stood, now);
    stood = { ...stood, ...now };
    if (another || was.some((one) => differs(one, now))) moved();
  };
  /** An order or a payment leaves. Until its answer is there, and what it changed is read, nothing is kept. */
  async function sends<T>(send: () => Promise<T>): Promise<T> {
    sending += 1;
    moved();
    try {
      return await send();
    } finally {
      sending -= 1;
      moved();
    }
  }
  const look = (): void => {
    const user = userId.read(),
      now = account.read(),
      // Until the server has answered nobody can say it.
      who = user ?? (visits.read() ? null : undefined);
    if (who !== was) {
      // The first one finds a page on which nobody was before.
      if (was !== undefined || changes) changed();
      // Somebody was signed in here a moment ago.
      if (was) signedOut();
      if (who !== undefined) only(who);
      was = who;
      had = null;
      stood = {};
    }
    if (user !== null && now !== null) {
      const chosen = chosenOf(user);
      if (had !== null && now !== had) {
        changed();
        stood = {};
      }
      if (now !== had && (had !== null || keptHere.get(chosen) === (began.get(chosen) ?? null))) keptHere.set(chosen, now);
      had = now;
      // What a note begins with says whose it is.
      const its = `{"account":${JSON.stringify(now)},`;
      if (keptHere.get(chosen) === now && namesOf(user).some((name) => keptHere.get(name)?.startsWith(its) === false)) forget();
    }
    if (hidden.read()) forget();
    moves();
  };

  function keep(of: Of, draw: Draw): () => void {
    let stop: (() => void) | null = null,
      over = false;
    const still = of === 'home' ? lies.watch(moves) : null;
    const timer = setTimeout(
      () =>
        void import('./last-picture-take').then(
          ({ takes }) => {
            if (!over)
              stop = takes(
                () => ({
                  user: userId.read(),
                  whose: of === 'last' || fresh.read() ? whose() : null,
                  changes,
                  stands: { ...trades.read(), ...lies.read() },
                }),
                of,
                draw,
              );
          },
          () => undefined,
        ),
      AFTER_MS,
    );
    return () => {
      over = true;
      clearTimeout(timer);
      stop?.();
      still?.();
    };
  }
  function start(): () => void {
    began = new Map(notes(CHOSEN).map((name) => [name, keptHere.get(name)]));
    // Before anybody has said who this is.
    if (notes().some((name) => old(keptHere.get(name)))) forget();
    look();
    const stops = [userId.watch(look), visits.watch(look), account.watch(look), hidden.watch(look), onForgetDeviceSessionKeys(signedOut)];
    return () => {
      for (const stop of stops) stop();
    };
  }
  /** Goes with every trade, order and payment. It begins after whatever reads the account by itself, so nothing is asked for sooner because of it. */
  function follow(): () => void {
    follows = true;
    const stop = trades.watch(moves);
    moves();
    // In a room that isn't Home a payment may have come in meanwhile.
    addEventListener('pagehide', moves);
    return () => {
      follows = false;
      removeEventListener('pagehide', moves);
      stop();
    };
  }
  return { keep, start, follow, sends, moved };
}
