import { announcedWallet } from '../../features/protocol/embedded-wallet/announced-wallet';
import { announce, FIRST_WALLET_RDNS } from '../../features/protocol/embedded-wallet/embedded-provider';
import {
  asksOlder,
  createEmbeddedWalletApi,
  lateDoor,
  networkLabel,
  runSignRequest,
  type NodeRead,
  type SignRequest,
  type SignResult,
  type TicketFor,
} from '../../features/protocol/plain';
import { onForgetDeviceSessionKeys } from '../../shared/device-session-key';
import { firstAddress, type DiscoveredWallet } from '../../shared/eip1193';
import type { OwnWallet, Refused } from '../plug';
import { cutWords } from '../base/brought';
import { cell } from './cell';
import { chosenOf } from './chosen';
import { api, choice, made, madeWallet, passkeyHere, signIn, userId, wallet, walletNow } from './services';
import type { Get } from './store';
import { lateWords, shutWords, foundShut, isShut, shutWallet, walletName } from './wallet-shut';

const OWN = 'INTAFACED wallet';
const FIRST = 'INTAFACED wallet with a passkey';
/** Once a page: a person who closes their wallet keeps it closed. */
let opened = false;
/** The one we announced ourselves. Any extension can take its name, so only this very provider counts as ours. */
let ours: DiscoveredWallet['provider'] | null = null;
/** They have one of ours, and nothing in this app can open it. */
let shut = false;
/** The card where somebody says which wallet is theirs stands over the page. */
export const picking = cell<boolean>({ is: 'known', value: false, at: 0 });
/** Whose wallet is being made or looked for at this moment: until that is over nobody is asked to create one. */
const making = cell<string | null>({ is: 'known', value: null, at: 0 });
export const isMaking = (get: Get): boolean => {
  const now = get(making),
    user = get(userId);
  return user !== null && 'value' in now && now.value === user;
};
export async function whileMaking(work: () => Promise<void>): Promise<void> {
  const user = userId.read();
  making.set({ is: 'known', value: user, at: Date.now() });
  try {
    await work();
  } finally {
    const now = making.read();
    if ('value' in now && now.value === user) making.set({ is: 'known', value: null, at: Date.now() });
  }
}
export const pick = (on: boolean): void => picking.set({ is: 'known', value: on, at: Date.now() });

export const isOurs = (one: DiscoveredWallet): boolean => one.provider === ours;
/** The wallet they trade with is one they brought: it shows them each thing it signs. */
export const asksThem = (): boolean => {
  const held = walletNow.read().connected;
  return !!held && !isOurs(held);
};
/** Its name. Null: the open one is ours, or none is open. */
export const broughtName = (get: Get): string | null => {
  const held = get(walletNow).connected;
  return held && !isOurs(held) ? walletName(held.info.name) : null;
};
const LISTEN_MS = 5_000;
/** Whether it lets this page in without a question. */
async function letsIn(one: DiscoveredWallet): Promise<boolean> {
  const late = new Promise<null>((resolve) => setTimeout(resolve, LISTEN_MS, null));
  return firstAddress(await Promise.race([one.provider.request({ method: 'eth_accounts' }), late]).catch(() => null)) !== null;
}

/** So long the front has to open a wallet that lets it in, and a wallet to answer before the page says that it waits for it. */
const OPENS_MS = 3_000;
/** The one that is listened to. `over`: what came of it is known. */
let heard: { readonly one: DiscoveredWallet['provider']; over: boolean; readonly end: () => void } | null = null;
function unhear(): void {
  heard?.end();
  heard = null;
}
/**
 * The wallet they chose may be locked, and nobody else finds out: the front waits for it, and their balance with it. It is asked once whether it lets
 * this page in, which opens no window. Shut, it is said, and it connects by itself as soon as they unlock it. Open, as in a second tab, it connects.
 */
function hear(): void {
  const { status, wallets } = walletNow.read(),
    one = chosenOf(wallets, choice.read()),
    user = userId.read();
  if (user === null || !one || status === 'connected') {
    if (status === 'connected' || !one) foundShut(null);
    return unhear();
  }
  if (status === 'restoring') return;
  const { provider, info } = one;
  if (heard?.one === provider) {
    if (heard.over) foundShut(info.rdns);
    return;
  }
  unhear();
  const unlocked = (accounts: unknown): void => {
    if (heard === mine && walletNow.read().status === 'disconnected' && firstAddress(accounts) && userId.read() === user)
      void wallet.connect(one);
  };
  const mine = { one: provider, over: false, end: () => provider.removeListener?.('accountsChanged', unlocked) };
  heard = mine;
  provider.on?.('accountsChanged', unlocked);
  void letsIn(one).then(async (lets) => {
    if (lets) await new Promise((resolve) => setTimeout(resolve, OPENS_MS));
    if (heard !== mine) return;
    mine.over = true;
    // It lets this page in and nobody opened it: it isn't closed, so it is opened, which asks them nothing. Only when that fails is it said.
    if (lets && walletNow.read().status === 'disconnected' && userId.read() === user) await wallet.connect(one);
    if (heard === mine) hear();
  });
}

/** What lies on the chain, asked through our service: a wallet that opens with a passkey can't say it itself. */
const onChain: NodeRead = (...asked) => createEmbeddedWalletApi(api.read()).read(...asked);
/** Our service hands on what such a wallet signed. */
const outward = lateDoor(async () => createEmbeddedWalletApi(api.read()).door);
const ticketFor: TicketFor = (...asked) => createEmbeddedWalletApi(api.read()).ticketFor(...asked);

/** The wallet INTAFACED made for this person stands beside the ones their browser brings, as in every other wallet list. */
async function offer(): Promise<void> {
  const own = made.read(),
    user = userId.read();
  if (!own?.provider || !own.wallet) return;
  // Whoever tells of the wallet goes on telling others first, and by then somebody else may sit here.
  await Promise.resolve();
  if (userId.read() !== user) return;
  const passkeys = own.ways?.passkeys.map((each) => each.credentialId);
  const one = announcedWallet(own.provider, { ...own.wallet, passkeys }, OWN, undefined, undefined, onChain, outward, ticketFor);
  shut = !one;
  if (!one) return;
  ours = one.provider;
  announce(window, one);
  const first =
    own.first && announcedWallet(own.first.provider, own.first.wallet, FIRST, undefined, FIRST_WALLET_RDNS, onChain, outward, ticketFor);
  if (first) announce(window, first);
  if (walletNow.read().status !== 'disconnected' || opened) return;
  opened = true;
  const other = chosenOf(walletNow.read().wallets, choice.read());
  // the wallet we made for them asks nothing to open: it signs nothing by itself, so nobody has to press for it. Another one is opened only when it asks nothing either.
  if ((!other || (await letsIn(other))) && userId.read() === user) await wallet.connect(other ?? one);
}

export const connected = (): string | null => walletNow.read().address?.toLowerCase() ?? null;

/**
 * The one they chose, else the wallet we made for them, else the only other one where none can be made. `choose`: only the person can say. `unread`: nobody
 * has said yet whether we made them one, or it is still on its way, and until then none is offered. Otherwise the press meant for theirs opens MetaMask.
 */
export function suggested(get: Get = (one) => one.read()): DiscoveredWallet | 'unread' | 'choose' {
  const { wallets } = get(walletNow);
  const theirs = chosenOf(wallets, get(choice)) ?? wallets.find(isOurs);
  if (theirs) return theirs;
  const user = get(userId);
  const said = user === null ? null : get(madeWallet(user)).data?.value;
  if (!said || (said.wallet && said.provider && !shut) || (!said.wallet && said.provider && isMaking(get))) return 'unread';
  return wallets.length === 1 && (said.wallet || !said.provider) ? wallets[0]! : 'choose';
}

export async function connect(): Promise<Refused | null> {
  await offer();
  const one = suggested();
  if (one === 'unread') return { refused: 'next.wallet_unread', words: 'Still looking for your wallet. Try again in a moment.' };
  if (one === 'choose') pick(true);
  else await wallet.connect(one);
  return null;
}

/**
 * The wallet they chose stands shut. `name`: which one. `line`: the same as `words`, for where the balance itself stands beside it. `other`: the one we made opens at once, and where there is none the card has every way on.
 * `asks`: it is being asked right now. Null: nothing stands shut.
 */
export function shutNow(
  get: Get = (one) => one.read(),
): { name: string; line: string; words: string; other: OtherWay; asks: boolean } | null {
  const { wallets, status, connecting } = get(walletNow),
    one = chosenOf(wallets, get(choice));
  get(shutWallet);
  if (!one || (status !== 'connecting' && status !== 'disconnected') || !isShut(one.info.rdns)) return null;
  const name = walletName(one.info.name);
  const asked = connecting?.provider === one.provider ? `Waiting for ${name}. Confirm there.` : null;
  return {
    name,
    line: asked ?? `${name} isn’t connected.`,
    words: asked ?? shutWords(name),
    other: otherWay(wallets),
    asks: asked !== null,
  };
}
/** The one we made, opened from a press that says so. Where this browser has none of ours, the card has every way on. */
export const openOurs = (): Promise<void> => otherWay(walletNow.read().wallets).start();
type OtherWay = { words: string; ours?: true; start(): Promise<void> };
/** Beside what their open or chosen wallet asks: the one we made opens at once, and where that one is open or there is none the card has every way on. */
function otherWay(wallets: readonly DiscoveredWallet[]): OtherWay {
  const own = wallets.find(isOurs);
  return own && walletNow.read().connected?.provider !== own.provider
    ? { words: `Use your ${OWN}`, ours: true, start: async () => void (await use(own)) }
    : { words: 'Use another wallet', start: async () => pick(true) };
}
/** The open wallet was never connected for trading, so the exchange's answer for it is nobody's to see: said where the balance would stand. `refused`: why the last press didn't change that. */
export function neverConnected(get: Get, refused: string | null = null): { words: string; other: OtherWay } | null {
  const { wallets, connected: held } = get(walletNow);
  return held
    ? {
        words: refused ?? `${isOurs(held) ? `Your ${OWN}` : walletName(held.info.name)} isn’t connected for trading yet.`,
        other: otherWay(wallets),
      }
    : null;
}

/** They trade from this one from now on, also the next time on this device. When it says no, the wallet before it stays. */
export async function use(one: DiscoveredWallet): Promise<'used' | 'declined' | 'silent'> {
  const { status, connected: before } = walletNow.read(),
    user = userId.read();
  if (status !== 'connected' || before?.provider !== one.provider) {
    await wallet.connect(one);
    if (userId.read() !== user) return 'silent';
    const { status: now, connected: held, problem } = walletNow.read();
    if (now !== 'connected' || held?.provider !== one.provider) {
      // While another one is being asked since, that is the one they want.
      if (status === 'connected' && before && now === 'disconnected') await wallet.connect(before);
      return problem === 'connectRejected' ? 'declined' : 'silent';
    }
  }
  choice.set(isOurs(one) ? null : one.info.rdns);
  const address = connected();
  if (isOurs(one) && address) passkeyHere.set(address);
  return 'used';
}
/** Waits until our service has told this page of the wallet that was made. */
async function told(has: () => boolean): Promise<void> {
  if (has()) return;
  await new Promise<void>((resolve) => {
    const end = (): void => {
      clearTimeout(late);
      stop();
      resolve();
    };
    const late = setTimeout(end, LISTEN_MS);
    const stop = made.watch(() => {
      if (has()) end();
    });
  });
}
/** Opens the wallet that was made a moment ago. `second`: it was made beside another one, which leaves the list as ours and comes back as their first. */
export async function useOurs(second = false): Promise<void> {
  await told(() => !!(second ? made.read()?.first : made.read()?.wallet));
  if (second) leave();
  await offer();
  const one = walletNow.read().wallets.find(isOurs);
  if (one) await use(one);
}

/** The wallet they had before signs this one thing, and the open one stays open. Whatever else `address` is signs nothing. */
async function signByFirst(request: SignRequest, chainId: number, address: string): Promise<SignResult> {
  const { first } = made.read() ?? {};
  const one =
    first?.wallet.address.toLowerCase() === address.toLowerCase()
      ? announcedWallet(first.provider, first.wallet, FIRST, undefined, FIRST_WALLET_RDNS, onChain, outward, ticketFor)
      : null;
  if (!one) return { status: 'failed', reason: 'not_connected', message: 'The wallet you had before can’t be opened here.' };
  await one.provider.request({ method: 'eth_requestAccounts' });
  await one.provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: `0x${chainId.toString(16)}` }] });
  return runSignRequest(one.provider, first!.wallet.address, request, undefined, chainId);
}
/** It was asked to switch, and given the network if it never heard of it. It stays elsewhere: the card has ours, which is on the right one by itself. */
function elsewhere(answer: SignResult, chainId: number, theirs: string): SignResult {
  if (answer.status !== 'failed' || answer.reason !== 'chain_mismatch') return answer;
  pick(true);
  const { known, name } = networkLabel(chainId);
  return {
    ...answer,
    message: `${theirs} is on another network. Switch it to ${known ? name : 'the right one'}, or choose another wallet, then press again. Nothing was signed or sent.`,
  };
}
/** A wallet that was cut off while it asked answers like one in which somebody said no. Only an empty list says so: no answer says nothing. */
async function isCut({ provider }: DiscoveredWallet): Promise<boolean> {
  const late = new Promise<null>((resolve) => setTimeout(resolve, LISTEN_MS, null)),
    accounts = await Promise.race([provider.request({ method: 'eth_accounts' }), late]).catch(() => null);
  return Array.isArray(accounts) && accounts.length === 0;
}
/**
 * `by`: the address that has to sign, where that can be the wallet they had before. Left out: the open one. `left`: they went back, so a wallet they brought
 * isn't waited for any more.
 */
export async function sign(request: SignRequest, chainId: number, by?: string, left?: AbortSignal): Promise<SignResult> {
  // They went back while it was still being prepared: nothing is asked at all.
  if (left?.aborted) return { status: 'rejected' };
  const { connected: held, address, chainId: on } = walletNow.read();
  if (by && by.toLowerCase() !== address?.toLowerCase()) return signByFirst(request, chainId, by);
  if (!held || !address) {
    // Another one was chosen here and stays shut, or theirs never opened on this device: the card has both, one press away.
    if (userId.read() === null) return { status: 'failed', reason: 'not_connected', message: 'No wallet is connected.' };
    pick(true);
    return { status: 'failed', reason: 'not_connected', message: 'Your wallet isn’t open here. Open it on the card, then press again.' };
  }
  const maybeElsewhere = isOurs(held) && !!made.read()?.second;
  // A browser asks for a passkey it doesn't have in a window that helps nobody. Where this wallet never opened, the card comes first and has both ways.
  if (maybeElsewhere && !passkeyHere.is(address)) {
    pick(true);
    return { status: 'failed', reason: 'not_connected', message: 'Choose on the card how your wallet opens, then press again.' };
  }
  const asks = async (): Promise<SignResult> => {
    if (on !== chainId) await wallet.switchNetwork(chainId);
    if (left?.aborted) return { status: 'rejected' };
    return runSignRequest(held.provider, address, request, undefined, chainId);
  };
  if (!isOurs(held)) {
    const theirs = walletName(held.info.name),
      said = await whileAsking(theirs, asksOlder(held.provider, address, request), asks, left);
    // A transaction may have gone all the same, and whoever asked for it looks for it. A signature that comes late is heard by nobody.
    if (said.status === 'failed' && said.reason === 'timeout' && request.kind !== 'transaction')
      return { ...said, message: lateWords(theirs) };
    if (said.status === 'rejected' && !left?.aborted && (await isCut(held)))
      return { status: 'failed', reason: 'not_connected', message: `${cutWords(theirs)} Nothing was sent.` };
    return elsewhere(said, chainId, theirs);
  }
  const answer = await asks();
  // They closed the question, or it isn't here after all: the card has the way on without it.
  if (answer.status === 'rejected' && maybeElsewhere) pick(true);
  return answer;
}

/**
 * The wallet they brought shows a question and waits for their yes. `older`: another one that nobody here waits for any more stands before it. `left`: they
 * went back from this one, and a page can't take it away there. `stays`: nobody can go back from it here. Null: it is asked for nothing. Our own wallet asks in this page, so nobody has to be sent to it.
 */
type Asking = { readonly name: string; readonly older: boolean; readonly left?: true; readonly stays?: true };
export const askingThem = cell<Asking | null>({ is: 'known', value: null, at: 0 });
/** One question after another can be open at once, so each takes back only its own word. */
function whileAsking(name: string, older: boolean, work: () => Promise<SignResult>, left?: AbortSignal): Promise<SignResult> {
  let mine: Asking = { name, older, ...(left ? {} : { stays: true }) };
  const say = (value: Asking | null): void => askingThem.set({ is: 'known', value, at: Date.now() }),
    isMine = (): boolean => {
      const now = askingThem.read();
      return 'value' in now && now.value === mine;
    };
  say(mine);
  const said = work().finally(() => {
    if (isMine()) say(null);
  });
  const gone = new Promise<SignResult>((resolve) =>
    left?.addEventListener('abort', () => {
      if (isMine()) say((mine = { name, older, left: true }));
      resolve({ status: 'rejected' });
    }),
  );
  return Promise.race([said, gone]);
}

const SHOWN = 24;
/**
 * The wallets of a browser in which nobody is signed in. Each gives its address after a yes in the wallet itself: it signs nothing, and it isn't the
 * wallet of this tab afterwards. Which one it was is kept nowhere.
 */
export const ownWallets = (): readonly OwnWallet[] =>
  userId.read() !== null
    ? []
    : walletNow.read().wallets.map(({ info, provider }) => ({
        name: info.name.trim().slice(0, SHOWN) || 'your wallet',
        async address() {
          try {
            return firstAddress(await provider.request({ method: 'eth_requestAccounts' }));
          } catch {
            return null;
          }
        },
      }));

/** Whose wallet this tab holds. */
let whose: string | null = null;
function leave(): void {
  unhear();
  foundShut(null);
  opened = false;
  ours = null;
  shut = false;
  wallet.startAfresh();
}
/** The wallet of one person is never the next one's: it closes when nobody is signed in, and when it is somebody else. While that is still being asked, it stays. */
function whoIsIn(): void {
  const { session, restoring, restoreFailed } = signIn.read();
  if (session ? whose !== null && whose !== session.userId : !restoring && !restoreFailed) leave();
  if (session) whose = session.userId;
}

export function startWallet(): () => void {
  const again = () => void offer();
  // Hears a sign-out in any tab, and before the page knows of it: a front that closes at that very moment would miss it otherwise.
  const stops = [signIn.watch(whoIsIn), onForgetDeviceSessionKeys(leave), made.watch(again), walletNow.watch(hear), choice.watch(hear)];
  window.addEventListener('eip6963:requestProvider', again);
  whoIsIn();
  wallet.start();
  again();
  hear();
  return () => {
    unhear();
    for (const stop of stops) stop();
    window.removeEventListener('eip6963:requestProvider', again);
    wallet.stop();
  };
}
