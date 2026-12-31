/** What the page behind a link knows and can do. It asks again while something is on its way, and every call of it can be made twice. */
import * as get from '@intafaced/get-paid-contract';
import type { Page, PracticeChat, Purchase, Signed, ToSign } from '@intafaced/get-paid-contract';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DiscoveredWallet } from '../../shared/eip1193';
import { toGoOn, wrongToBuy, wrongToStop } from '../get-paid/may-sign';
import { isAhead, isBought } from '../get-paid/words';
import { ask, boughtHere, browserOf, chatAccount, mark, privateLink, rememberBought, takePrivate, type Own } from './calls';
import { openMade, openWallet, watchWallets, type Payer } from './wallets';

const QUICK_MS = 900,
  CALM_MS = 6_000;
export interface Now {
  /** Null: it is still being read. */
  readonly page: Page | null;
  /** The link leads nowhere. */
  readonly nothing: boolean;
  /** Why it can't be read right now. */
  readonly unread: string | null;
  readonly bought: Purchase | null;
  readonly wallets: readonly DiscoveredWallet[];
  readonly payer: Payer | null;
  /** What is being done, in words for the button. */
  readonly doing: string | null;
  readonly no: string | null;
}
/** So much is put into a wallet that this page makes: enough for all that can be signed at once, and never less than $500. */
export const playSum = ({ amount, months }: Pick<Page, 'amount' | 'months'>): string => {
  const [whole = '0', rest = ''] = amount.split('.');
  return String(Math.max(500, (Number(whole) + (/[1-9]/.test(rest) ? 1 : 0)) * months));
};
const inviteOf = (): string | undefined => new URLSearchParams(location.search).get('for') ?? undefined;
/** The same link in our own app. Whoever was brought along keeps the place that waits for them. */
export const inOurApp = (code: string, invite = inviteOf()): string =>
  `/my/get-paid/buy-${code}${invite === undefined || !/^[\w-]{1,40}$/.test(invite) ? '' : `.${invite}`}`;
export const codeOf = (path: string): string | null => /^\/pay\/([A-Za-z0-9_-]{12,40})\/?$/.exec(path)?.[1] ?? null;
const isMoving = (p: Purchase): boolean =>
  ['door', 'going', 'short'].includes(p.state) || p.payments.some((x) => ['sending', 'stopping'].includes(x.state)) || p.every === 'minute';

export function usePayPage(code: string | null) {
  const [now, set] = useState<Now>({
      page: null,
      nothing: code === null,
      unread: null,
      bought: null,
      wallets: [],
      payer: null,
      doing: null,
      no: null,
    }),
    latest = useRef(now),
    /** The purchase that is being made, with the key that will open it. Pressed again after a lost answer, it is the same one. */
    making = useRef<Own | null>(null);
  latest.current = now;
  const put = useCallback((some: Partial<Now>) => set((was) => ({ ...was, ...some })), []);

  // Before anything is read: a private link says which purchase this is.
  useState(() => (code === null ? null : takePrivate(code)));
  /** What opens the purchase of this page. */
  const key = useCallback((): string => (code === null ? null : boughtHere(code))?.key ?? '', [code]);

  const readPage = useCallback(async (): Promise<void> => {
    if (code === null) return;
    const said = await ask(get.PAGE_READ, { params: { code } });
    if (said.ok) put({ page: said.value, nothing: false, unread: null });
    else if (said.code === 'get_paid.not_found') put({ nothing: true });
    else put({ unread: said.words });
  }, [code, put]);
  /** Null: there is none that anybody signed. */
  const readBought = useCallback(async (): Promise<Purchase | null> => {
    const own = code === null ? null : boughtHere(code);
    if (code === null || own === null) return null;
    const said = await ask(get.OPEN_BUY_READ, { params: { id: own.id }, key: own.key });
    if (!said.ok && said.code === 'get_paid.not_found' && own.next !== undefined) {
      // The answer to a change of its key got lost, and the change didn't. The next round reads it with the new one.
      rememberBought(code, { id: own.id, key: own.next });
      return null;
    }
    if (said.ok) {
      const bought = said.value.state === 'to_sign' ? null : said.value;
      put({ bought });
      return bought;
    }
    if (said.code === 'get_paid.not_found') {
      rememberBought(code, null);
      put({ bought: null });
    }
    return null;
  }, [code, put]);

  useEffect(() => watchWallets((wallets) => put({ wallets })), [put]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined,
      over = false;
    const round = async (): Promise<void> => {
      if (!document.hidden)
        await Promise.all([latest.current.page === null || latest.current.bought === null ? readPage() : null, readBought()]);
      if (!over) timer = setTimeout(() => void round(), latest.current.bought && isMoving(latest.current.bought) ? QUICK_MS : CALM_MS);
    };
    void round();
    const seen = (): void => {
      if (document.hidden) return;
      clearTimeout(timer);
      void round();
    };
    document.addEventListener('visibilitychange', seen);
    return () => {
      over = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', seen);
    };
  }, [readPage, readBought]);

  /** One thing at a time. What it says when it can't stays until the next press. */
  const act = useCallback(
    async (doing: string, work: () => Promise<string | null>): Promise<void> => {
      if (latest.current.doing !== null) return;
      latest.current = { ...latest.current, doing };
      put({ doing, no: null });
      const no = await work().catch(() => 'Something went wrong here. Nothing was sent. Try again.');
      put({ doing: null, no });
    },
    [put],
  );
  const signAll = async (payer: Payer, toSign: readonly ToSign[]): Promise<readonly Signed[] | string> => {
    const done: Signed[] = [];
    for (const [i, one] of toSign.entries()) {
      if (payer.asks)
        put({ doing: toSign.length === 1 ? `Say yes in ${payer.name}` : `Say yes in ${payer.name}, ${i + 1} of ${toSign.length}` });
      const said = await payer.sign(one);
      if ('no' in said) return said.no;
      done.push({ id: one.id, signature: said.signature });
    }
    return done;
  };
  const choose = (wallet: DiscoveredWallet | null) =>
    act('Opening your wallet', async () => {
      const { page } = latest.current;
      if (page === null) return null;
      if (wallet !== null) {
        const opened = await openWallet(wallet, page.network.chainId);
        if ('no' in opened) return opened.no;
        put({ payer: opened });
        return null;
      }
      const made = await openMade();
      put({ doing: 'Putting dollars in it' });
      const has = await ask(get.PRACTICE_DOLLARS, { body: { wallet: made.address, amount: playSum(page) } });
      if (!has.ok) return has.words;
      put({ payer: made });
      return null;
    });
  const leave = (): void => put({ payer: null, no: null });
  const readOf = (page: Page, payer: Payer) => ({
    wallet: payer.address,
    to: page.leader.wallet,
    amount: page.amount,
    every: page.every,
    network: page.network,
    freeDays: 0,
  });

  /** `months`: so many of them are signed now. */
  const buy = ({ months, name }: { months: number; name: string }) =>
    act('Getting it ready', async () => {
      const { page, payer } = latest.current;
      if (page === null || payer === null) return null;
      const own = (making.current ??= { id: crypto.randomUUID(), key: mark() });
      const made = await ask(get.OPEN_BUYS_CREATE, {
        params: { code: page.code },
        key: own.key,
        body: {
          id: own.id,
          wallet: payer.address,
          ...(name.trim() === '' ? {} : { name: name.trim() }),
          ...(inviteOf() === undefined ? {} : { invite: inviteOf() }),
        },
      });
      if (!made.ok) {
        if (!made.lost) making.current = null;
        // Bought in another browser, or this one has forgotten it. The wallet that paid opens it.
        return made.code === 'get_paid.have_it' ? openTheirs(page, payer) : made.words;
      }
      const { purchase } = made.value,
        toSign = made.value.toSign.slice(0, page.kind === 'member' ? months : 1);
      // It was pressed before, and only the answer got lost. What comes next would be months that nobody was shown.
      if (isBought(purchase)) return take(own, page, purchase);
      if (purchase.amount !== page.amount) {
        await readPage();
        return 'The price has just changed. Look at it again. Nothing was signed.';
      }
      const wrong = await wrongToBuy(toSign, purchase, {
        ...readOf(page, payer),
        freeDays: page.freeDays,
        invited: inviteOf() !== undefined,
      });
      if (wrong !== null) return wrong;
      return finish(own, page, await signAll(payer, toSign));
    });
  const take = ({ id, key: by }: Own, page: Page, bought: Purchase): null => {
    if (boughtHere(page.code)?.id !== id) rememberBought(page.code, { id, key: by });
    making.current = null;
    put({ bought });
    return null;
  };
  const finish = async ({ id, key: by }: Own, page: Page, signatures: readonly Signed[] | string): Promise<string | null> => {
    if (typeof signatures === 'string') return signatures;
    put({ doing: 'Sending it' });
    const signed = await ask(get.OPEN_BUY_SIGN, { params: { id }, body: { signatures }, key: by });
    // Signed and unanswered may still have been taken: it is looked up under the same number, and never made anew.
    if (signed.ok) return take({ id, key: by }, page, signed.value);
    if (!signed.lost) {
      making.current = null;
      return signed.words;
    }
    if (boughtHere(page.code)?.id !== id) rememberBought(page.code, { id, key: by });
    const found = await readBought();
    return found !== null && signatures.every((s) => found.payments.some((p) => p.id === s.id && p.state !== 'to_sign'))
      ? take({ id, key: by }, page, found)
      : signed.words;
  };
  /** What this wallet bought by this link, in whichever browser that was. Its yes to one sentence opens it here, and moves nothing. */
  const openTheirs = async (page: Page, payer: Payer): Promise<string | null> => {
    const at = Math.floor(Date.now() / 1000),
      opens = mark();
    const typedData = get.findData({
      wallet: payer.address,
      code: page.code,
      at,
      browser: await browserOf(opens),
      network: page.network,
    });
    if (payer.asks) put({ doing: `Say yes in ${payer.name}` });
    const said = await payer.sign({ id: crypto.randomUUID(), typedData });
    if ('no' in said) return said.no;
    const found = await ask(get.OPEN_BUY_FIND, {
      params: { code: page.code },
      body: { wallet: payer.address, at, signature: said.signature },
      key: opens,
    });
    if (!found.ok)
      return found.code === 'get_paid.not_found'
        ? 'This wallet bought nothing here without an account. Look in your INTAFACED account.'
        : found.words;
    rememberBought(page.code, { id: found.value.id, key: opens });
    put({ bought: found.value });
    return null;
  };
  const find = () =>
    act('Looking for it', async () => {
      const { page, payer } = latest.current;
      return page === null || payer === null ? null : openTheirs(page, payer);
    });
  /** Where the buyer's other devices find this, and whether they have been asked to keep it. */
  const own = (): { readonly link: string; readonly kept: boolean } | null => {
    const has = code === null ? null : boughtHere(code);
    return code === null || has === null ? null : { link: privateLink(code, has), kept: has.kept === true };
  };
  const keptIt = (): void => {
    const has = code === null ? null : boughtHere(code);
    if (code === null || has === null) return;
    rememberBought(code, { ...has, kept: true });
    put({});
  };
  /** Another link, and the old one opens nothing any more. */
  const anew = () =>
    act('Making a new link', async () => {
      const has = code === null ? null : boughtHere(code);
      if (code === null || has === null) return null;
      const next = has.next ?? mark();
      // Kept before it is asked for: whatever happens to the answer, one of the two opens it.
      rememberBought(code, { ...has, next });
      const said = await ask(get.OPEN_BUY_REKEY, { params: { id: has.id }, body: { browser: await browserOf(next) }, key: has.key });
      if (said.ok) rememberBought(code, { id: has.id, key: next, kept: true });
      return said.ok ? null : said.words;
    });
  /** The wallet that signed it signs the rest of it too. */
  const withPayer = (work: (page: Page, bought: Purchase, payer: Payer) => Promise<string | null>) => async (): Promise<string | null> => {
    const { page, bought, payer } = latest.current;
    if (page === null || bought === null) return null;
    if (payer === null) return 'Open the wallet you paid with first.';
    return work(page, bought, payer);
  };
  const renew = (months: number) =>
    act(
      'Getting it ready',
      withPayer(async (page, bought, payer) => {
        const said = await ask(get.OPEN_BUY_WORDS, { params: { id: bought.id }, key: key() });
        if (!said.ok) return said.words;
        if (isAhead(said.value.purchase, bought)) {
          put({ bought: said.value.purchase });
          return null;
        }
        if (said.value.purchase.amount !== bought.amount) {
          put({ bought: said.value.purchase });
          return 'The price has just changed. Look at it again. Nothing was signed.';
        }
        const toSign = toGoOn(said.value.toSign, { now: said.value.purchase, shown: bought, months });
        if (toSign.length === 0) {
          put({ bought: said.value.purchase });
          return null;
        }
        const wrong = await wrongToBuy(toSign, said.value.purchase, { ...readOf(page, payer), amount: bought.amount });
        if (wrong !== null) return wrong;
        return finish({ id: bought.id, key: key() }, page, await signAll(payer, toSign));
      }),
    );
  const stop = () =>
    act('Stopping', async () => {
      const { page, bought, payer } = latest.current;
      if (page === null || bought === null) return null;
      // From this call on nothing more is sent, with or without the wallet.
      const said = await ask(get.OPEN_BUY_STOP, { params: { id: bought.id }, key: key() });
      if (!said.ok) return said.words;
      await readBought();
      if (said.value.toSign.length === 0) return null;
      if (payer === null) return null;
      const wrong = await wrongToStop(said.value.toSign, bought, { wallet: payer.address, network: page.network });
      if (wrong !== null) return wrong;
      const signatures = await signAll(payer, said.value.toSign);
      if (typeof signatures === 'string') return `${signatures} We send nothing more of it either way.`;
      const done = await ask(get.OPEN_BUY_STOP_SIGN, { params: { id: bought.id }, body: { signatures }, key: key() });
      if (!done.ok) return done.words;
      put({ bought: done.value });
      return null;
    });
  const stay = () =>
    act('One moment', async () => {
      const { bought } = latest.current;
      if (bought === null) return null;
      const said = await ask(get.OPEN_BUY_STAY, { params: { id: bought.id }, key: key() });
      if (!said.ok) return said.words;
      put({ bought: said.value });
      return null;
    });
  /** After it is over, the same page sells it again. */
  const again = (): void => {
    if (code !== null) rememberBought(code, null);
    making.current = null;
    put({ bought: null, no: null });
    void readPage();
  };
  const chat =
    (door: string) =>
    async (what: string): Promise<PracticeChat | { readonly no: string }> => {
      const said = await ask(get.PRACTICE_CHAT, { body: { door, account: chatAccount(), do: what } });
      return said.ok ? said.value : { no: said.words };
    };
  return { now, choose, leave, buy, find, own, keptIt, anew, renew, stop, stay, again, chat, look: readBought };
}
export type PayPage = ReturnType<typeof usePayPage>;
