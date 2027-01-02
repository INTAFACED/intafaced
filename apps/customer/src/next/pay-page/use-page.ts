/** What the page behind a link knows and can do. It asks again while something is on its way, and every call of it can be made twice. */
import * as get from '@intafaced/get-paid-contract';
import type { Page, Payment, PracticeChat, Purchase, Signed, ToSign } from '@intafaced/get-paid-contract';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DiscoveredWallet } from '../../shared/eip1193';
import { inviteFor, keepInvite, takeInvite } from '../get-paid/invite';
import { beginsAt, isKeptBack, toGoOn, wrongToBuy, wrongToGiveBack, wrongToSend, wrongToStop } from '../get-paid/may-sign';
import { asksSix, hasLost, isSwapped, isTheirs, linkSays } from '../get-paid/whose';
import { extraOf, freeUsed, INVITE_USED, isAhead, isBought, total } from '../get-paid/words';
import { useOwnSpeech } from '../speech/speaks';
import { ENGLISH } from '../speech/speech';
import {
  ask,
  boughtHere,
  browserOf,
  chatAccount,
  isOut,
  mark,
  privateLink,
  rememberBought,
  rememberSent,
  takePrivate,
  type Own,
} from './calls';
import { openAddress, openMade, openTheirAddress, openWallet, watchWallets, type Payer } from './wallets';

const QUICK_MS = 900,
  CALM_MS = 6_000;
export interface Now {
  /** Null: it is still being read. */
  readonly page: Page | null;
  /** The link leads nowhere. */
  readonly nothing: boolean;
  /** The money would go to another address than the seller said: in the link they gave out, or by what their wallet signed. Nobody pays here. */
  readonly swapped: boolean;
  /** Why it can't be read right now. */
  readonly unread: string | null;
  readonly bought: Purchase | null;
  /** Their leader keeps a place for them. */
  readonly invited: boolean;
  /** The service has said that this wallet had its free days here. */
  readonly hadFree: boolean;
  /** That place, with the day of its first payment. Null: it hasn't been read yet, because it belongs to a wallet. */
  readonly place: { readonly purchase: Purchase; readonly toSign: readonly ToSign[] } | null;
  /** Somebody else has it, so they can only come as somebody new. */
  readonly used: boolean;
  readonly wallets: readonly DiscoveredWallet[];
  readonly payer: Payer | null;
  /** The address that the purchase on this page is paid from, if this browser has its key. */
  readonly signer: Payer | null;
  /** What is being done, in words for the button. */
  readonly doing: string | null;
  readonly no: string | null;
}
/** So much is put into a wallet that this page makes: enough for all that can be signed at once, and never less than $500. */
export const playSum = ({ amount, months }: Pick<Page, 'amount' | 'months'>): string => {
  const [whole = '0', rest = ''] = amount.split('.');
  return String(Math.max(500, (Number(whole) + (/[1-9]/.test(rest) ? 1 : 0)) * months));
};
/**
 * The same link in our own app. A place that waits for them is kept in this browser and doesn't stand in the address. What a shop sells at its till
 * is paid where a scan in Pay leads too, and the seller's address that their app wrote into the link goes along.
 */
export const inOurApp = ({ code, kind }: Pick<Page, 'code' | 'kind'>): string =>
  `${kind === 'sale' ? '/my/till/pay/' : '/my/get-paid/buy-'}${code}${linkSays(location.hash) === undefined ? '' : location.hash}`;
/** Nobody has free days a second time, and whoever has a place kept for them gets in when nobody new does. */
const forThem = (page: Page, { invited, hadFree }: Pick<Now, 'invited' | 'hadFree'>): Page =>
  page.kind !== 'member' || !(invited || hadFree)
    ? page
    : { ...page, freeDays: 0, shut: invited && page.shut === 'closed' ? null : page.shut };
export const codeOf = (path: string): string | null => /^\/pay\/([A-Za-z0-9_-]{12,40})\/?$/.exec(path)?.[1] ?? null;
const isMoving = (p: Purchase): boolean =>
  ['to_fund', 'door', 'going', 'short', 'paused'].includes(p.state) ||
  p.address?.sent.some((x) => !['arrived', 'paid'].includes(x.state) && !x.final) === true ||
  p.payments.some((x) => ['sending', 'stopping'].includes(x.state)) ||
  p.every === 'minute';
/** Until it looks again. The moment that the page names is looked at when it comes, and not some seconds later. */
const nextLook = ({ page, bought }: Pick<Now, 'page' | 'bought'>): number => {
  if (bought && isMoving(bought)) return QUICK_MS;
  const named = [page?.busyUntil, page?.opensAt, page?.freeAt].flatMap((at) => (at ? [Date.parse(at) - Date.now()] : []));
  return Math.min(CALM_MS, ...named.filter((ms) => ms > 0).map((ms) => Math.max(QUICK_MS, ms)));
};

export function usePayPage(code: string | null) {
  const [now, set] = useState<Now>({
      page: null,
      nothing: code === null,
      swapped: false,
      unread: null,
      bought: null,
      invited: code !== null && takeInvite(code) !== undefined,
      hadFree: false,
      place: null,
      used: false,
      wallets: [],
      payer: null,
      signer: null,
      doing: null,
      no: null,
    }),
    latest = useRef(now),
    /** The purchase that is being made, with the key that will open it. Pressed again after a lost answer, it is the same one. */
    making = useRef<Own | null>(null),
    /** The key under which this wallet has signed here. Only to it the service says what the wallet has bought or had for free here before. */
    proven = useRef<{ readonly wallet: string; readonly key: string } | null>(null),
    /** The same for money that goes on from an address. */
    sending = useRef<{ readonly id: string; readonly to: string; readonly amount: string } | null>(null);
  latest.current = now;
  // A shop's sale is read in the language of whoever pays it. Everything else that is sold by a link is written in English only.
  const theirs = useOwnSpeech(),
    speech = now.page !== null && now.page.kind !== 'sale' ? ENGLISH : theirs,
    { say, no: why } = speech,
    tongue = useRef(speech);
  tongue.current = speech;
  const put = useCallback((some: Partial<Now>) => set((was) => ({ ...was, ...some })), []);

  // Before anything is read: a private link says which purchase this is.
  useState(() => (code === null ? null : takePrivate(code)));
  /** What opens the purchase of this page. */
  const key = useCallback((): string => (code === null ? null : boughtHere(code))?.key ?? '', [code]);

  const readPage = useCallback(async (): Promise<void> => {
    if (code === null) return;
    const said = await ask(get.PAGE_READ, { params: { code } });
    if (said.ok && latest.current.page === null) put({ swapped: await isSwapped(said.value, location.hash) });
    if (said.ok) put({ page: forThem(said.value, latest.current), nothing: false, unread: null });
    else if (said.code === 'get_paid.not_found') put({ nothing: true });
    else
      put({
        unread: said.code.startsWith('get_paid.')
          ? tongue.current.no(said.code, said.words)
          : tongue.current.say(
              'We can’t reach INTAFACED for a moment. This page opens by itself as soon as we can. If you have paid already, don’t pay again.',
            ),
      });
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
      const { state, refused } = said.value,
        bought = state === 'to_sign' && extraOf(said.value) === undefined ? null : said.value;
      // It was signed and waited, and then it couldn't be paid from this wallet after all.
      put(
        bought === null && refused && latest.current.bought !== null
          ? { bought, no: tongue.current.no('get_paid.over', refused) }
          : { bought },
      );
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
        await Promise.all([
          latest.current.page === null || latest.current.bought === null || latest.current.bought.state === 'over' ? readPage() : null,
          readBought(),
        ]);
      if (!over) timer = setTimeout(() => void round(), nextLook(latest.current));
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

  // The address that this was paid from signs again without being asked for, wherever its key is. It is no choice of how the next one is paid.
  const from = now.bought?.address?.wallet ?? null;
  useEffect(() => {
    let gone = false;
    if (from === null || code === null) put({ signer: null });
    else
      void openTheirAddress(code, from).then((signer) => {
        if (!gone) put({ signer });
      });
    return () => {
      gone = true;
    };
  }, [from, code, put]);

  /** One thing at a time. What it says when it can't stays until the next press. */
  const act = useCallback(
    async (doing: string, work: () => Promise<string | null>): Promise<void> => {
      if (latest.current.doing !== null) return;
      latest.current = { ...latest.current, doing };
      put({ doing, no: null });
      const no = await work().catch(() => tongue.current.say('Something went wrong. Nothing was sent. Try again.'));
      put({ doing: null, no });
    },
    [put],
  );
  const signAll = async (payer: Payer, toSign: readonly ToSign[]): Promise<readonly Signed[] | string> => {
    const done: Signed[] = [];
    for (const [i, one] of toSign.entries()) {
      if (payer.asks)
        put({
          doing:
            toSign.length === 1
              ? say('Approve in {wallet}', { wallet: payer.name })
              : say('Approve in {wallet}, {n} of {all}', { wallet: payer.name, n: i + 1, all: toSign.length }),
        });
      const said = await payer.sign(one);
      if ('no' in said) return said.no;
      done.push({ id: one.id, signature: said.signature });
    }
    return done;
  };
  const choose = (wallet: DiscoveredWallet | null) =>
    act(say('Opening your wallet'), async () => {
      const { page } = latest.current;
      if (page === null) return null;
      if (wallet !== null) {
        const opened = await openWallet(wallet, page.network.chainId, speech);
        if ('no' in opened) return opened.no;
        const cannot = page.sends === 'buyer' ? await opened.ready(page.network) : null;
        if (cannot !== null) return cannot;
        put({ payer: opened });
        return openPlace(page, opened);
      }
      const made = await openMade();
      put({ doing: say('Adding dollars') });
      const has = await ask(get.PRACTICE_DOLLARS, { body: { wallet: made.address, amount: playSum(page) } });
      if (!has.ok) return why(has.code, has.words);
      put({ payer: made });
      return openPlace(page, made);
    });
  /** They pay from an exchange: it can only send, so this page makes an address that signs for them. */
  const byAddress = () =>
    act('Creating your address', async () => {
      const { page } = latest.current;
      if (page !== null) put({ payer: await openAddress(page.code) });
      return null;
    });
  /** What was made ready is for the wallet that was open then. */
  const leave = (): void => {
    making.current = null;
    const had = latest.current.hadFree;
    latest.current = { ...latest.current, hadFree: false };
    put({ payer: null, no: null, place: null, used: false, hadFree: false });
    // Another wallet may have them still.
    if (had) void readPage();
  };
  const make = async (page: Page, payer: Payer, more: { name?: string; invite?: string; later?: boolean }) => {
    const known = proven.current?.wallet === payer.address ? proven.current.key : mark();
    const own = (making.current ??= { id: crypto.randomUUID(), key: known });
    const asks = (proof?: { at: number; signature: string }) =>
      ask(get.OPEN_BUYS_CREATE, {
        params: { code: page.code },
        key: own.key,
        body: { id: own.id, wallet: payer.address, ...more, ...(proof && { proof }) },
      });
    const made = await asks();
    if (made.ok || made.code !== 'get_paid.prove_wallet') return { own, made };
    // With real money the wallet says first that it is theirs, once in this browser. That moves nothing.
    const said = await saysSo(page, payer, {
      data: get.proveData,
      key: own.key,
      doing: say('Confirm your wallet in {wallet}', { wallet: payer.name }),
    });
    if ('no' in said) return { own, made: { ok: false as const, code: 'next.wallet_rejected', words: said.no, lost: false } };
    proven.current = { wallet: payer.address, key: own.key };
    return { own, made: await asks(said) };
  };
  /** The wallet signs one sentence for this link and this browser. It moves no money. */
  const saysSo = async (
    { code: of, network }: Page,
    payer: Payer,
    { data, key: by, doing }: { data: typeof get.findData; key: string; doing: string },
  ): Promise<{ at: number; signature: string } | { no: string }> => {
    const at = Math.floor(Date.now() / 1000),
      typedData = data({ wallet: payer.address, code: of, at, browser: await browserOf(by), network });
    if (payer.asks) put({ doing });
    const said = await payer.sign({ id: crypto.randomUUID(), typedData });
    return 'no' in said ? said : { at, signature: said.signature };
  };
  /** The day of the first payment is known once the place is theirs, and they read it before they sign. Nobody is in by it yet. */
  const openPlace = async (page: Page, payer: Payer): Promise<string | null> => {
    const invite = inviteFor(page.code);
    // One that is over is no reason not to come back by a new place.
    const { invited, bought } = latest.current;
    if (!invited || invite === undefined || (bought !== null && bought.state !== 'over')) return null;
    put({ doing: 'Finding your invite' });
    const { own, made } = await make(page, payer, { invite });
    if (made.ok) {
      if (isBought(made.value.purchase)) return take(own, page, made.value.purchase);
      put({ place: made.value, used: false });
      return null;
    }
    if (!made.lost) making.current = null;
    if (made.code === 'get_paid.have_it') return openTheirs(page, payer);
    if (made.code !== 'get_paid.not_found') return made.words;
    put({ used: true });
    return INVITE_USED;
  };
  const seePlace = () =>
    act('Finding your invite', async () => {
      const { page, payer } = latest.current;
      return page === null || payer === null ? null : openPlace(page, payer);
    });
  /** They pay what everybody pays, from today on. */
  const asNew = (): void => {
    if (code !== null) keepInvite(code, null);
    making.current = null;
    latest.current = { ...latest.current, invited: false };
    put({ invited: false, place: null, used: false, no: null });
    void readPage();
  };
  const readOf = (page: Page, payer: Payer) => ({
    wallet: payer.address,
    to: page.leader.wallet,
    amount: page.amount,
    every: page.every,
    network: page.network,
    freeDays: 0,
    sends: page.sends === 'buyer',
  });

  /** `months`: so many of them are signed now. */
  const buy = ({ months, name, six = '' }: { months: number; name: string; six?: string }) =>
    act(say('Preparing'), async () => {
      const { page, payer, invited, place } = latest.current;
      if (page === null || payer === null) return null;
      if (await isSwapped(page, location.hash)) {
        put({ swapped: true });
        return null;
      }
      if (hasLost(page, location.hash))
        return say('This link has lost the seller’s address. Nothing was charged. Ask the seller for the whole link.');
      if (asksSix(page, location.hash) && !isTheirs(page.leader.wallet, six))
        return say('Those aren’t the last 6 characters of the address this pays. Don’t pay before the seller has read them to you.');
      if (invited) {
        const has = making.current,
          [first] = place?.purchase.payments ?? [];
        if (place === null || has === null || first === undefined) return openPlace(page, payer);
        if (place.purchase.amount !== page.amount) {
          making.current = null;
          put({ place: null });
          await readPage();
          return 'The price just changed. Review your invite again. Nothing was signed.';
        }
        const toSign = place.toSign.slice(0, months),
          wrong = await wrongToBuy(toSign, place.purchase, {
            ...readOf(page, payer),
            begins: Date.parse(first.startsAt),
          });
        if (wrong !== null) {
          making.current = null;
          put({ place: null });
          return why('next.differs', wrong);
        }
        return finish(has, page, { signatures: await signAll(payer, toSign) });
      }
      const { own, made } = await make(page, payer, {
        ...(name.trim() === '' ? {} : { name: name.trim() }),
        ...(payer.made ? { later: true } : {}),
      });
      if (!made.ok) {
        if (!made.lost) making.current = null;
        // Bought in another browser, or this one has forgotten it. The wallet that paid opens it.
        return made.code === 'get_paid.have_it' ? openTheirs(page, payer) : why(made.code, made.words);
      }
      const { purchase } = made.value,
        toSign = made.value.toSign.slice(0, page.kind === 'member' ? months : 1);
      // It was pressed before, and only the answer got lost. What comes next would be months that nobody was shown.
      if (isBought(purchase)) return take(own, page, purchase);
      // Whatever isn't signed below was made ready for what stood here before, so the next press makes it anew.
      const anew = (words: string): string => {
        making.current = null;
        return words;
      };
      if (purchase.amount !== page.amount) {
        await readPage();
        return anew(say('The price just changed. Review it again. Nothing was signed.'));
      }
      if ((purchase.freeDays ?? 0) < page.freeDays) {
        latest.current = { ...latest.current, hadFree: true };
        put({ hadFree: true, page: { ...page, freeDays: 0 } });
        return anew(freeUsed(page.amount));
      }
      const wrong = await wrongToBuy(toSign, purchase, {
        ...readOf(page, payer),
        freeDays: page.freeDays,
        waits: payer.made !== undefined,
      });
      if (wrong !== null) return anew(why('next.differs', wrong));
      return finish(own, page, { signatures: await signAll(payer, toSign) });
    });
  const take = (own: Own, page: Page, bought: Purchase): null => {
    if (boughtHere(page.code)?.id !== own.id) rememberBought(page.code, own);
    making.current = null;
    proven.current = null;
    // The place is theirs from here on, and its link has done its work.
    keepInvite(page.code, null);
    latest.current = { ...latest.current, bought };
    put({ bought, place: null });
    return null;
  };
  const finish = async (
    { id, key: by }: Own,
    page: Page,
    { signatures, ...yes }: { signatures: readonly Signed[] | string; payNow?: true },
  ): Promise<string | null> => {
    if (typeof signatures === 'string') return signatures;
    const own: Own = { id, key: by, ...(signatures.length === 1 ? { signature: signatures[0]?.signature } : {}) };
    put({ doing: say('Sending') });
    // Kept before it is handed in: whoever closes the page before the answer has signed all the same, and comes back to it here. Something that is sold
    // again and again is free anyway, so there an earlier purchase isn't given up for one that may never have arrived.
    const before = boughtHere(page.code),
      early = before === null || page.kind === 'sale' || page.kind === 'invoice';
    if (early) rememberBought(page.code, own);
    const signed = await ask(get.OPEN_BUY_SIGN, { params: { id }, body: { signatures, ...yes }, key: by });
    // Signed and unanswered may still have been taken: it is looked up under the same number, and never made anew.
    if (signed.ok) {
      take(own, page, signed.value);
      return handIn();
    }
    if (!signed.lost) {
      if (early) rememberBought(page.code, before);
      const { payer } = latest.current;
      making.current = null;
      proven.current = payer && { wallet: payer.address, key: by };
      put({ place: null });
      // The same wallet has opened it in another browser since, and it is that one's now.
      if (signed.code === 'get_paid.not_found')
        return say('You opened this on another device too. Press again to pay here. Nothing was sent.');
      // Bought in another browser, or this one has forgotten it. The wallet that paid opens it.
      return signed.code === 'get_paid.have_it' && payer !== null ? openTheirs(page, payer) : why(signed.code, signed.words);
    }
    if (!early && before.id !== id) rememberBought(page.code, own);
    const found = await readBought();
    if (found === null || !signatures.every((s) => found.payments.some((p) => p.id === s.id && p.state !== 'to_sign')))
      return why('next.no_answer', signed.words);
    take(own, page, found);
    return handIn();
  };
  /**
   * Their own wallet hands in what it signed. One more look first: whether it is still to be paid, and whether the token would take it. Pressed again, or
   * after the page was closed, it is the same payment under the same number.
   */
  const handIn = async (): Promise<string | null> => {
    const { page, payer, bought } = latest.current,
      own = code === null ? null : boughtHere(code);
    if (page === null || payer === null || own === null || bought?.can.includes('send') !== true) return null;
    put({ doing: say('Checking once more') });
    const last = await ask(get.OPEN_BUY_SEND, { params: { id: own.id }, key: own.key });
    if (!last.ok) return why(last.code, last.words);
    put({ bought: last.value.purchase });
    const { send } = last.value;
    if (send === null) return null;
    const wrong = await wrongToSend(send, {
      wallet: payer.address,
      to: page.leader.wallet,
      amount: bought.amount,
      network: page.network,
      lasts: 'minutes',
      signature: own.signature,
    });
    if (wrong !== null) return why('next.differs', wrong);
    put({ doing: payer.asks ? say('Send it in {wallet}', { wallet: payer.name }) : say('Sending') });
    const said = await payer.send(send);
    if ('no' in said) return said.no;
    rememberSent(send.payment);
    put({});
    await readBought();
    return null;
  };
  /** They come back to a payment that they signed. `wallet`: the one they open for it. Null: it is open. */
  const goOn = (wallet: DiscoveredWallet | null) =>
    act(say('Opening your wallet'), async () => {
      const { page } = latest.current;
      if (page === null) return null;
      if (wallet !== null) {
        const opened = await openWallet(wallet, page.network.chainId, speech);
        if ('no' in opened) return opened.no;
        const cannot = await opened.ready(page.network);
        if (cannot !== null) return cannot;
        put({ payer: opened });
        latest.current = { ...latest.current, payer: opened };
      }
      return handIn();
    });
  const receipt = async () => {
    const own = code === null ? null : boughtHere(code),
      said = await ask(get.OPEN_BUY_RECEIPT, { params: { id: own?.id ?? '' }, key: key() });
    return said.ok ? { done: said.value } : { refused: said.code, words: said.words };
  };
  /** The payment that waits for their wallet. Null: none, or it is out already. */
  const unsent = (): Payment | null => {
    const { bought } = latest.current;
    if (bought?.can.includes('send') !== true) return null;
    const pay = bought.payments.find(({ state }) => state === 'held' || state === 'sending');
    return pay === undefined || isOut(pay.id) ? null : pay;
  };
  /** What this wallet bought by this link, in whichever browser that was. Its yes to one sentence opens it here, and moves nothing. */
  const openTheirs = async (page: Page, payer: Payer): Promise<string | null> => {
    const opens = mark(),
      said = await saysSo(page, payer, { data: get.findData, key: opens, doing: say('Approve in {wallet}', { wallet: payer.name }) });
    if ('no' in said) return said.no;
    const found = await ask(get.OPEN_BUY_FIND, { params: { code: page.code }, body: { wallet: payer.address, ...said }, key: opens });
    if (!found.ok)
      return found.code === 'get_paid.not_found'
        ? say('No purchase found for this wallet without an account. Check your INTAFACED account.')
        : why(found.code, found.words);
    rememberBought(page.code, { id: found.value.id, key: opens });
    put({ bought: found.value });
    return null;
  };
  /** The same where the sale is closed: whoever paid it opens their wallet, and it proves that it is theirs. */
  const reopen = (wallet: DiscoveredWallet) =>
    act(say('Finding your purchase'), async () => {
      const { page } = latest.current;
      if (page === null) return null;
      const opened = await openWallet(wallet, page.network.chainId, speech);
      if ('no' in opened) return opened.no;
      put({ payer: opened });
      return openTheirs(page, opened);
    });
  const find = () =>
    act(say('Finding your purchase'), async () => {
      const { page, payer } = latest.current;
      return page === null || payer === null ? null : openTheirs(page, payer);
    });
  /** Where the buyer's other devices find this, and whether they have been asked to keep it. */
  const own = (): { readonly link: string; readonly kept: boolean } | null => {
    const has = code === null ? null : boughtHere(code);
    return code === null || has === null
      ? null
      : { link: privateLink(code, has, latest.current.signer?.made?.key), kept: has.kept === true };
  };
  const keptIt = (): void => {
    const has = code === null ? null : boughtHere(code);
    if (code === null || has === null) return;
    rememberBought(code, { ...has, kept: true });
    put({});
  };
  /** Another link, and the old one opens nothing any more. */
  const anew = () =>
    act(say('Creating a new link'), async () => {
      const has = code === null ? null : boughtHere(code);
      if (code === null || has === null) return null;
      const next = has.next ?? mark();
      // Kept before it is asked for: whatever happens to the answer, one of the two opens it.
      rememberBought(code, { ...has, next });
      const said = await ask(get.OPEN_BUY_REKEY, { params: { id: has.id }, body: { browser: await browserOf(next) }, key: has.key });
      if (said.ok) rememberBought(code, { ...has, key: next, next: undefined, kept: true });
      return said.ok ? null : why(said.code, said.words);
    });
  /** Whoever signs for the purchase that is there, which needn't be how the next one is paid. */
  const holder = (): Payer | null => (latest.current.bought?.address ? latest.current.signer : latest.current.payer);
  /** The wallet that signed it signs the rest of it too. */
  const withPayer = (work: (page: Page, bought: Purchase, payer: Payer) => Promise<string | null>) => async (): Promise<string | null> => {
    const { page, bought } = latest.current,
      payer = holder();
    if (page === null || bought === null) return null;
    if (payer === null) return 'Open the wallet you paid with first.';
    return work(page, bought, payer);
  };
  const renew = (months: number) =>
    act(
      'Preparing',
      withPayer(async (page, bought, payer) => {
        // The address is asked of the link again, as it was when they bought it.
        if ((await isSwapped(page, location.hash)) || page.leader.wallet.toLowerCase() !== bought.leader.wallet.toLowerCase())
          return 'This page names another address than the seller gave. Nothing was signed. Ask the seller for a new link.';
        const said = await ask(get.OPEN_BUY_WORDS, { params: { id: bought.id }, key: key() });
        if (!said.ok) return said.words;
        if (isAhead(said.value.purchase, bought)) {
          put({ bought: said.value.purchase });
          return null;
        }
        if (said.value.purchase.amount !== bought.amount) {
          put({ bought: said.value.purchase });
          return 'The price just changed. Review it again. Nothing was signed.';
        }
        const toSign = toGoOn(said.value.toSign, { now: said.value.purchase, shown: bought, months });
        if (toSign.length === 0) {
          put({ bought: said.value.purchase });
          return null;
        }
        const wrong = await wrongToBuy(toSign, said.value.purchase, {
          ...readOf(page, payer),
          amount: bought.amount,
          waits: bought.address !== null,
          begins: beginsAt(bought),
        });
        if (wrong !== null) return wrong;
        const isKept = toSign.some(({ id }) => isKeptBack(said.value.purchase, id));
        return finish({ id: bought.id, key: key() }, page, {
          signatures: await signAll(payer, toSign),
          ...(isKept ? { payNow: true } : {}),
        });
      }),
    );
  const stop = () =>
    act('Canceling', async () => {
      const { page, bought } = latest.current,
        payer = holder();
      if (page === null || bought === null) return null;
      // From this call on nothing more is sent, with or without the wallet.
      const said = await ask(get.OPEN_BUY_STOP, { params: { id: bought.id }, key: key() });
      if (!said.ok) return said.words;
      await readBought();
      // They choose anew how they pay, if they do.
      if (bought.address) put({ payer: null });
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
  /** What is left at the address that this page made goes where they say. */
  const sendOn = ({ to, amount }: { to: string; amount: string }) =>
    act('Sending', async () => {
      const { page, bought } = latest.current,
        payer = holder();
      if (page === null || bought === null) return null;
      if (payer?.made === undefined) return 'Withdraw it from the browser that made this address, or open your private link.';
      const { isAddress } = await import('viem');
      if (!isAddress(to)) return 'Invalid address. Copy it again from your wallet or exchange.';
      // Pressed again after a lost answer, it is the same one.
      if (sending.current?.to !== to || sending.current.amount !== amount) sending.current = { id: crypto.randomUUID(), to, amount };
      const by = { params: { id: bought.id }, key: key() };
      const made = await ask(get.OPEN_REST_CREATE, { ...by, body: sending.current });
      if (!made.ok) {
        if (!made.lost) sending.current = null;
        return made.words;
      }
      if (made.value.toSign.length > 0) {
        const wrong = await wrongToGiveBack(made.value.toSign, { wallet: to }, { wallet: payer.address, amount, network: page.network });
        if (wrong !== null) return wrong;
        const signatures = await signAll(payer, made.value.toSign);
        if (typeof signatures === 'string') return signatures;
        const signed = await ask(get.OPEN_REST_SIGN, { ...by, body: { signatures } });
        if (!signed.ok) {
          if (!signed.lost) sending.current = null;
          return signed.words;
        }
        put({ bought: signed.value });
      }
      sending.current = null;
      await readBought();
      return null;
    });
  /** Where the money is made up there is an exchange that is made up too. It sends what they say, and knows as little as a real one. */
  const pretend = (amount: string) =>
    act('The exchange is sending it', async () => {
      const at = latest.current.bought?.address;
      if (!at || at.has === null) return null;
      const sent = await ask(get.PRACTICE_DOLLARS, { body: { wallet: at.wallet, amount: total([at.has, amount]) } });
      if (!sent.ok) return sent.words;
      await readBought();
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
  const newDoor = () =>
    act('One moment', async () => {
      const { bought } = latest.current;
      if (bought === null) return null;
      const said = await ask(get.OPEN_BUY_DOOR, { params: { id: bought.id }, key: key() });
      if (!said.ok) return said.words;
      put({ bought: said.value });
      return null;
    });
  /** After it is over, the same page sells it again. */
  const again = (): void => {
    if (code !== null) rememberBought(code, null);
    making.current = null;
    latest.current = { ...latest.current, invited: false };
    put({ bought: null, no: null, invited: false, place: null, used: false });
    void readPage();
  };
  const chat =
    (door: string) =>
    async (what: string): Promise<(PracticeChat & { readonly says?: string }) | { readonly no: string }> => {
      const look = (act: string) => ask(get.PRACTICE_CHAT, { body: { door, account: chatAccount(), do: act } });
      const said = await look(what);
      if (!said.ok) return { no: said.words };
      if (said.value.back === null) return said.value;
      // As if the chat had opened our page again.
      const came = await ask(get.OPEN_ARRIVE, { body: said.value.back });
      if (!came.ok) return { no: came.words };
      const now = await look('look');
      return now.ok ? { ...now.value, says: came.value.says } : { no: now.words };
    };
  return {
    now,
    /** In which language this page speaks. */ speech,
    choose,
    byAddress,
    leave,
    seePlace,
    asNew,
    buy,
    receipt,
    goOn,
    unsent,
    find,
    reopen,
    own,
    keptIt,
    anew,
    renew,
    stop,
    sendOn,
    pretend,
    stay,
    newDoor,
    again,
    chat,
    look: readBought,
  };
}
export type PayPage = ReturnType<typeof usePayPage>;
