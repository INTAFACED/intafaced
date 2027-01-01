import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, createHmac } from 'node:crypto';
import { SCOPES, type Principal } from '@intafaced/auth';
import { router, type Context } from '@intafaced/contracts/trpc';
import { fetchRequestHandler } from '@trpc/server/adapters/fetch';
import { getAddress, keccak256, parseTransaction, toHex, type Address, type Hex } from 'viem';
import type { PrivateKeyAccount } from 'viem/accounts';
import { z } from 'zod';
import { createProtectedAccountRouter, type ProtectedAccounts } from './router.js';
import type { Numbers, StoryNet } from './story-net.testkit.js';
import type { Recovery, Vouch, VouchStore } from './vouch.js';

/** The people of a random story, for `random.test.ts`: each in a browser of their own with the app's own engine, over our own service. */

// ---- what the app is, as far as the story needs it. The app's own types stay with the app: its code is loaded where the test runs.
export interface Store<T> {
  read(): T;
  watch(onChange: () => void): () => void;
}
type Known<T> = { is: 'known'; value: T; at: number } | { is: 'loading' } | { missing: string; why: string };
interface Who {
  readonly address: string;
  readonly name: string | null;
}
export interface Shown {
  readonly address: string;
  readonly now: number;
  readonly key: string | null;
  readonly owner: string;
  readonly everyday: string | null;
  readonly everydayHere: boolean;
  readonly restsUntil: number | null;
  readonly coins: readonly { asset: string; holds: string | null; aDay: string; perPayee: string; left: string }[];
  readonly inside: string | null;
  readonly guardians: readonly Who[];
  readonly need: number;
  readonly overrule: number;
  readonly stand: number;
  readonly heir: { who: Who; from: number; silence: number; opens: number | null } | null;
  readonly next: { key: string; by: string; from: number; until: number; overrules: boolean; yours: boolean } | null;
  readonly waiting: readonly { id: string; deed: { what: string }; from: number; until: number }[];
  readonly happened: readonly { what: string; at: number; tx: string }[];
  readonly whole: boolean;
  readonly unwarned?: true;
}
export interface Request {
  readonly chainId: number;
  readonly account: string;
  readonly newKey: string;
  readonly overrules: boolean;
  readonly until: number;
}
export interface Asked {
  readonly request: Request;
  readonly for: 'bring back' | 'stand with';
  readonly owner: string | null;
  readonly claim: string | null;
  readonly need: number;
  readonly signed: readonly Who[];
  readonly me: string;
  readonly over: string | null;
}
export interface Settings {
  readonly everyday: string | null;
  readonly limits: readonly { asset: string; aDay: string; perPayee: string }[];
  readonly guardians: readonly Who[];
  readonly need: number;
  readonly overrule: number;
  readonly heir: Who | null;
  readonly silence: number;
}
export type Order = (
  | ({ do: 'protect' } & Settings)
  | ({ do: 'take'; as: 'new key' | 'heir' } & Settings)
  | { do: 'pay'; asset: string; amount: string; to: string; slowly?: true }
  | { do: 'limit'; asset: string; aDay: string; perPayee: string }
  | { do: 'cap'; asset: string; payee: Who; aDay: string }
  | { do: 'guardians'; guardians: readonly Who[]; need: number; overrule: number }
  | { do: 'heir'; heir: Who | null; silence: number }
  | { do: 'everyday'; wallet: string | null }
  | { do: 'finish'; id: string }
  | { do: 'move key' | 'leave'; to: string }
  | { do: 'stop' | 'alive' | 'bring back' | 'accept' | 'inherit' }
) & { readonly account: string };
export type Refused = { readonly refused: string; readonly words: string };
export type Outcome = { result: 'done' | 'unanswered'; words: string } | { result: 'refused'; code: string; words: string };
export interface Reviewed {
  readonly waits: number | null;
  readonly signs: string;
}
export interface Engine {
  readonly offer: Store<Known<unknown>>;
  readonly accounts: Store<Known<readonly Shown[]>>;
  readonly looked: Store<Known<readonly Shown[]>>;
  readonly helps: Store<Known<readonly { guardian: boolean; heir: boolean; account: Shown }[]>>;
  readonly mine: Store<Known<readonly Request[]>>;
  makeKey(): Promise<{ address: string } | Refused>;
  findKey(): Promise<{ address: string } | Refused>;
  review(order: Order): Promise<Reviewed | Refused>;
  send(reviewed: Reviewed): Promise<Outcome>;
  takesIn(account: string): Promise<true | Refused>;
  follow(address: string): Promise<true | Refused>;
  help(address: string, name: string): Promise<true | Refused>;
  ask(account: string, old: 'lost' | 'taken'): Promise<Request | Refused>;
  asked(request: Request): Store<Known<Asked>>;
  vouch(seen: Asked): Promise<Outcome>;
}
type Fetcher = (to: string | URL | globalThis.Request, how?: RequestInit) => Promise<Response>;
export interface App {
  readonly createProtected: (deps: Record<string, unknown>) => Engine;
  readonly createApiClient: (options: { fetch: Fetcher }) => unknown;
  readonly keeper: (who: Store<string | null>) => (name: string, first: unknown) => unknown;
  /** What a page needs for a wallet that we made. */
  readonly own: OwnCode;
  /** The one place that says what became of a number, over a network. */
  readonly asksOver: (node: () => Asks, ours?: () => (call: Call & { nonce: number }) => Promise<Sent>) => Record<string, unknown>;
  readonly alone: (...of: [locks: unknown, owner: string, work: () => Promise<unknown>, waits: boolean]) => Promise<unknown>;
}

export const valueOf = <T>(one: Store<Known<T>>): T | null => {
  const now = one.read();
  return 'value' in now ? now.value : null;
};
export function box<T>(first: T): Store<T> & { set(next: T): void } {
  let now = first;
  const watchers = new Set<() => void>();
  return {
    read: () => now,
    watch: (tell) => (watchers.add(tell), () => void watchers.delete(tell)),
    set(next) {
      now = next;
      for (const tell of watchers) tell();
    },
  };
}

// ---- what somebody confirmed, and what went out of it
export interface Press {
  readonly by: Person;
  readonly order: Order;
  /** Of what was signed for the order itself, whether or not it ever got anywhere. */
  readonly hashes: Set<Hex>;
  /** What a call that waited was, when it is confirmed the second time. */
  readonly call: Hex | null;
  out: Outcome | null;
  /** Nobody pressed: our service hands in once more what the network lost. */
  readonly isByItself?: true;
}
interface Doing {
  readonly person: Person;
  readonly press: Press | null;
}
export const doing = new AsyncLocalStorage<Doing>();

// ---- what svc-identity says about somebody's account
type Heard = { readonly is: 'free' | 'paused' | 'silent'; readonly asked: number; readonly at: number };
export class Identity {
  silent = false;
  private readonly pauses = new Map<string, { readonly now: boolean; readonly changedAt: Date | null }>();
  private readonly said = new WeakMap<Press, Map<string, Heard>>();
  private next: { left: number; readonly does: () => void } | null = null;
  constructor(private readonly net: StoryNet) {}
  /** Whatever stops an account: its person, the security lock or us. It is the same to everybody who asks. */
  sets(user: string, now: boolean): void {
    this.pauses.set(user, { now, changedAt: new Date(Date.now()) });
  }
  isPaused = (user: string): boolean => this.pauses.get(user)?.now === true;
  /** When it last changed. Null: it never did. */
  since = (user: string): number | null => this.pauses.get(user)?.changedAt?.getTime() ?? null;
  /** At the question after so many others, before it is answered. */
  at(question: number, does: () => void): void {
    this.next = { left: question, does };
  }
  /** What the last question of this press heard about somebody. Undefined: nobody asked. */
  heard = (press: Press, user: string): Heard | undefined => this.said.get(press)?.get(user);
  paused = async (user: string): Promise<{ now: boolean; changedAt: Date | null }> => {
    if (this.next && (this.next.left -= 1) <= 0) {
      const { does } = this.next;
      this.next = null;
      does();
    }
    const is = this.pauses.get(user) ?? { now: false, changedAt: null };
    const press = doing.getStore()?.press;
    if (press) {
      const all = this.said.get(press) ?? new Map<string, Heard>();
      this.said.set(
        press,
        all.set(user, { is: this.silent ? 'silent' : is.now ? 'paused' : 'free', asked: this.net.asked, at: Date.now() }),
      );
    }
    if (this.silent) throw new Error('identity says nothing');
    return is;
  };
}

// ---- what svc-money says before the wallet that we made pays anybody
type Goes = 'goes' | 'stopped' | 'silent';
export class Payments {
  silent = false;
  private readonly stopped = new Set<string>();
  private readonly said = new WeakMap<Press, Map<string, Goes>>();
  private next: { left: number; readonly does: () => void } | null = null;
  sets(user: string, stopped: boolean): void {
    if (stopped) this.stopped.add(user);
    else this.stopped.delete(user);
  }
  /** What it would say now. */
  is = (user: string): Goes => (this.silent ? 'silent' : this.stopped.has(user) ? 'stopped' : 'goes');
  /** At the question after so many others, before it is answered. */
  at(question: number, does: () => void): void {
    this.next = { left: question, does };
  }
  /** What the last question of this press heard about somebody. Undefined: nobody asked. */
  heard = (press: Press, user: string): Goes | undefined => this.said.get(press)?.get(user);
  ask = async ({ userId }: { userId: string }): Promise<{ no: 'off' | null; left: null; again: null }> => {
    if (this.next && (this.next.left -= 1) <= 0) {
      const { does } = this.next;
      this.next = null;
      does();
    }
    const is = this.is(userId);
    const press = doing.getStore()?.press;
    if (press) this.said.set(press, (this.said.get(press) ?? new Map<string, Goes>()).set(userId, is));
    if (is === 'silent') throw new Error('svc-money says nothing');
    return { no: is === 'stopped' ? 'off' : null, left: null, again: null };
  };
}

interface Passkey {
  readonly id: Uint8Array<ArrayBuffer>;
  readonly secret: Uint8Array<ArrayBuffer>;
}
export class Person {
  readonly user: string;
  readonly session = box<string | null>(null);
  /** Their sign-in now, and those that they ended. */
  visit: string = crypto.randomUUID();
  readonly ended = new Set<string>();
  readonly names = box<ReadonlyMap<string, string>>(new Map());
  /** On the device they have now. */
  passkeys: Passkey[] = [];
  /** Every main key that was ever theirs, or that they got hold of, in small letters. */
  readonly keys = new Set<string>();
  tabs: Tab[] = [];
  /** The wallet in their browser: it sends, it only signs, or it isn't open. */
  readonly has = box<'sends' | 'only signs' | 'closed'>('sends');
  /** Where we made that wallet with them. Null: their browser brings it. */
  own: OwnWallet | null = null;
  /** Where it is the one for the test networks: what keeps its key, and signs. */
  test: TestWallet | null = null;
  /** For now our service doesn't take that they want to be warned. */
  unheard = false;
  constructor(
    readonly name: string,
    at: number,
    readonly wallet: PrivateKeyAccount,
  ) {
    this.user = `${String(at).repeat(8)}-0000-4000-8000-000000000000`;
    this.session.set(this.user);
    this.session.watch(() => {
      if (this.session.read() === null) this.ended.add(this.visit);
      else this.visit = crypto.randomUUID();
    });
  }
  get address(): Address {
    return this.wallet.address;
  }
  holds = (address: string | null): boolean =>
    address !== null && (address.toLowerCase() === this.address.toLowerCase() || this.keys.has(address.toLowerCase()));
  /** Whatever this person does, the browser knows who is at it. */
  as = <T>(work: () => Promise<T>, press: Press | null = null): Promise<T> => doing.run({ person: this, press }, work);
}

// ---- the wallet that we made: it only signs, and our service hands in
const hexOf = z.custom<Hex>((one) => typeof one === 'string' && one.startsWith('0x'));
type Said = { status: number; body: unknown };
type Asks = (method: string, params: unknown[]) => Promise<unknown>;
interface Call {
  readonly to: string;
  readonly data: string;
  readonly value: string;
  readonly chainId: number;
}
type Sent =
  | { readonly ok: true; readonly data: { readonly hash: string } }
  | { readonly ok: false; readonly failure: string; readonly nothingSent?: unknown; readonly waits?: { readonly since: number } };
interface Door {
  maySign(what: object): Promise<string | null>;
  handIn(chainId: number, id: string, signed: string): Promise<unknown>;
}
interface TestProvider {
  ticketFor(of: { walletId: string; ownerRef: string; sessionId: string; act: string; hash: string }): Said;
  act(action: string, body: unknown): Promise<Said>;
  snapshot(): { ticketKey: string };
}
/** The app's own code around such a wallet, and the provider for the test networks. */
export interface OwnCode {
  readonly createTestWalletProvider: (how: Record<string, unknown>) => TestProvider;
  readonly testProviderClient: (deps: Record<string, unknown>) => { sendTransaction(walletId: string, tx: object): Promise<Sent> };
  readonly sendAsOwner: (deps: object, wallet: object, tx: object) => Promise<Sent>;
  readonly walletDoor: (api: object, forget: () => void) => Door;
  readonly nextNumber: (...asked: [deps: object, address: string, chainId: number, urgent?: true]) => Promise<number | null>;
  readonly stillOut: (...asked: [deps: object, address: string, chainId: number, taking: number | null]) => Promise<boolean | null>;
  readonly whatBecame: (deps: object, wallet: object, tx: object) => Promise<Sent>;
  readonly payWords: (failure: string, waits?: object) => string;
  readonly lostWords: (sent: object) => string | null;
  readonly viem: () => Promise<unknown>;
}
/** What our service answers to a wallet that is about to sign. Null: it may. */
export type Stays = (asked: { userId: string; ticket: { at: number; sessionId: string } | null; act: unknown }) => Promise<string | null>;
export type OurService = (who: { user: string; sid: string }, what: string, input: unknown) => Promise<{ readonly ok: boolean }>;

/** What stands for the provider on the test networks: its own code. */
export class TestWallet {
  static readonly id = 'testw_story';
  private provider: TestProvider;
  constructor(
    private readonly of: Person,
    private readonly how: {
      readonly code: OwnCode;
      readonly stays: Stays;
      readonly chainId: number;
      readonly keyOf: (of: Person) => object;
    },
  ) {
    this.provider = this.starts(null);
  }
  /** It comes back with what it had written down. */
  startsAgain(): void {
    this.provider = this.starts(this.provider.snapshot());
  }
  private starts(before: ReturnType<TestProvider['snapshot']> | null): TestProvider {
    const { of } = this;
    const { code, stays, chainId, keyOf } = this.how;
    const wallet = { walletId: TestWallet.id, ownerRef: of.user, privateKey: 'its own', passkeys: [], exportedAt: null };
    return code.createTestWalletProvider({
      origins: [],
      noPasskey: true,
      accounts: { ...keyOf(of), keccak256 },
      staysHere: async (asked: Parameters<Stays>[0]) => stays(z.custom<Parameters<Stays>[0]>().parse(JSON.parse(JSON.stringify(asked)))),
      saved: { ...JSON.parse(JSON.stringify(before ?? {})), wallets: [wallet] },
      rpc: async (method: string) => {
        if (method === 'eth_chainId') return toHex(chainId);
        throw new Error('it asks its node nothing more');
      },
    });
  }
  /** What stands for their passkey, for this one act and exactly what it says, as our service gives it to whoever is signed in. */
  ticket(action: string, payload: unknown): string {
    const hash = createHash('sha256')
      .update(JSON.stringify([action, payload]))
      .digest('base64url');
    return this.ticketFor(action, hash);
  }
  ticketFor(act: string, hash: string): string {
    const said = this.provider.ticketFor({ walletId: TestWallet.id, ownerRef: this.of.user, sessionId: this.of.visit, act, hash });
    return z.object({ ticket: z.string() }).parse(said.body).ticket;
  }
  act = (action: string, body: object): Promise<Said> => this.provider.act(action, { ...body, walletId: TestWallet.id });
  /** Past every page: somebody who has such a ticket asks for a signature. True: they got something. */
  gives = async (action: 'signtx' | 'sign' | 'signtyped', payload: unknown, ticket: string): Promise<boolean> =>
    (await this.act(action, { payload, ticket })).status === 200;
}

/** Such a wallet, as the pages of the person who has it use it. */
export class OwnWallet {
  private opened = 0;
  /** Whatever our service got of them, and when last. */
  readonly given = new Map<Hex, number>();
  /** While our service hands in once more what the network lost. */
  readonly again = new Set<Promise<object>>();
  constructor(
    private readonly of: Person,
    private readonly around: { readonly net: StoryNet; readonly code: OwnCode; readonly service: OurService },
  ) {}
  /** The page asks our service. A question or its answer can be lost. Whoever signed out since is another visit, and that page hears nothing more. */
  private api(visit: string) {
    const { of } = this;
    const { net, service } = this.around;
    const lost = { ok: false, reason: 'uncertain', message: 'no answer' };
    const asks = async (what: string, input: unknown): Promise<object> => {
      if (of.session.read() === null || of.visit !== visit) return lost;
      const luck = net.luck();
      if (luck < 0.03) return lost;
      await net.later(net.deps.r.whole(0, 3));
      const said = await service({ user: of.user, sid: visit }, what, input);
      if (!said.ok || what === 'send')
        net.tell?.(`      our service on ${what} of ${of.name}: ${JSON.stringify(said).slice(0, 150)} (${luck.toFixed(2)})`);
      return luck < 0.07 ? lost : said;
    };
    return {
      call: ({ path }: { path: string }, input: unknown): Promise<object> => {
        const what = path.split('.').at(-1) ?? '';
        if (what !== 'again') return asks(what, input);
        const press: Press = { by: of, order: { do: 'alive', account: '' }, hashes: new Set(), call: null, out: null, isByItself: true };
        const goes = doing.run({ person: of, press }, () => asks(what, input));
        this.again.add(goes);
        return goes.finally(() => this.again.delete(goes));
      },
    };
  }
  /** For one page, which remembers what it had signed. */
  client(node: Asks) {
    const { of } = this;
    const { net, code } = this.around;
    const { visit, address } = of;
    const id = `${of.user}/${(this.opened += 1)}`;
    const whole = code.walletDoor(this.api(visit), () => undefined);
    const door: Door = {
      ...whole,
      handIn: (chainId, press, signed) => {
        const hash = keccak256(hexOf.parse(signed));
        if ((parseTransaction(hexOf.parse(signed)).data ?? '0x') !== '0x') doing.getStore()?.press?.hashes.add(hash);
        this.given.set(hash, Date.now());
        return whole.handIn(chainId, press, signed);
      },
    };
    const read = (method: string, params: unknown[]) => node(method, params).catch(() => undefined);
    const here = { read, door, wait: (ms: number) => net.later(Math.ceil(ms / 150)) };
    const isGone = () => of.session.read() === null || of.visit !== visit;
    const owned = { address, walletId: id };
    /** The passkey, our service that counts it, and then the provider. */
    const sign = async (unsigned: string, count: () => Promise<string | null>) => {
      const luck = net.luck();
      if (luck < 0.02) return { ok: false, failure: 'cancelled', nothingSent: true };
      const no = await count().catch(() => 'down');
      if (no || isGone()) return { ok: false, failure: no ?? 'refused', nothingSent: true };
      const { type: _, ...fields } = parseTransaction(hexOf.parse(unsigned));
      const raw = await of.wallet.signTransaction(
        z.custom<Parameters<PrivateKeyAccount['signTransaction']>[0]>().parse({ ...fields, type: 'eip1559' }),
      );
      return luck < 0.05 ? { ok: false, failure: 'down' } : { ok: true, data: raw };
    };
    const { test } = of;
    const tester =
      test &&
      code.testProviderClient({
        ...here,
        noPasskey: true,
        wallet: { address, providerWalletId: id },
        loadViem: code.viem,
        ticketFor: async (act: string, hash: string) => {
          await net.later(net.deps.r.whole(0, 2));
          return net.luck() < 0.05 || isGone() ? null : test.ticketFor(act, hash);
        },
        post: async (path: string, body: object) => {
          const luck = net.luck();
          if (luck < 0.05) return null;
          await net.later(net.deps.r.whole(0, 3));
          const said = await test.act(path, JSON.parse(JSON.stringify(body)));
          if (said.status !== 200)
            net.tell?.(`      the TEST wallet of ${of.name} says ${said.status} ${JSON.stringify(said.body).slice(0, 140)}`);
          return luck < 0.12 ? null : JSON.parse(JSON.stringify(said));
        },
      });
    return {
      send: (tx: Call & { nonce: number; urgent?: true }): Promise<Sent> =>
        tester ? tester.sendTransaction(id, tx) : code.sendAsOwner({ ...here, viem: code.viem, sign }, owned, tx),
      next: (chainId: number, urgent?: true) => code.nextNumber(here, address, chainId, urgent),
      waits: (chainId: number, taking: number | null) => code.stillOut(here, address, chainId, taking),
      became: (tx: Call & { nonce: number }) => code.whatBecame({ ...here, viem: code.viem }, owned, tx),
    };
  }
}

// ---- the browser
const kept = new Map<string, string>();
class Credential {
  constructor(
    readonly rawId: ArrayBuffer,
    readonly response: Assertion | object,
    private readonly results: object,
  ) {}
  getClientExtensionResults = () => this.results;
}
class Assertion {
  readonly authenticatorData = new Uint8Array(37).fill(5).buffer;
}
const asksPrf = z.object({ prf: z.object({ eval: z.object({ first: z.instanceof(Uint8Array) }) }) });
const answerOf = ({ secret }: Passkey, extensions: unknown) => {
  const said = createHmac('sha256', secret).update(asksPrf.parse(extensions).prf.eval.first).digest();
  return { prf: { enabled: true, results: { first: Uint8Array.from(said).buffer } } };
};
const at = () => {
  const now = doing.getStore();
  if (!now) throw new Error('nobody is at this browser');
  return now.person;
};
/** What a page finds in its browser. One for all of them: what is kept is kept under a name, and a passkey answers whoever holds it. */
export const BROWSER = {
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  isSecureContext: true,
  PublicKeyCredential: Credential,
  AuthenticatorAssertionResponse: Assertion,
  location: { hostname: 'app.intafaced.test', origin: 'https://app.intafaced.test', host: 'app.intafaced.test' },
  localStorage: {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  },
  navigator: {
    credentials: {
      async create({ publicKey: q }: { publicKey: { extensions: unknown } }) {
        const one = { id: crypto.getRandomValues(new Uint8Array(16)), secret: crypto.getRandomValues(new Uint8Array(32)) };
        at().passkeys.push(one);
        return new Credential(one.id.buffer, {}, answerOf(one, q.extensions));
      },
      async get({ publicKey: q }: { publicKey: { extensions: unknown; allowCredentials: readonly { id: Uint8Array }[] } }) {
        const wanted = q.allowCredentials.map((one) => one.id.join());
        const one = at().passkeys.findLast(({ id }) => wanted.length === 0 || wanted.includes(id.join()));
        if (!one) throw new Error('no passkey here');
        return new Credential(one.id.buffer, new Assertion(), answerOf(one, q.extensions));
      },
    },
  },
};
/** Everything the browser keeps for them is gone: a phone in the river, or what signing out takes away. */
export function forget(person: Person, but: RegExp = /^$/): void {
  for (const key of kept.keys()) if (key.includes(person.user) && !but.test(key)) kept.delete(key);
}
export const forgetAll = (): void => {
  kept.clear();
  beside.clear();
};
/** What each of them keeps on the device that they don't have in their hands. */
const beside = new Map<string, Map<string, string>>();
/** They take up their other device. Their passkeys are on both, and whatever else a page keeps stays where it is. */
export function changeDevice(person: Person): void {
  const here = new Map([...kept].filter(([key]) => key.includes(person.user)));
  for (const key of here.keys()) kept.delete(key);
  for (const [key, value] of beside.get(person.user) ?? []) kept.set(key, value);
  beside.set(person.user, here);
}
/** The browser's own locks: whoever asks waits in line, until they give up. */
function locks() {
  const lines = new Map<string, Promise<unknown>>();
  return {
    async request(name: string, how: { signal?: AbortSignal }, work: (lock: object) => Promise<unknown>) {
      const before = lines.get(name) ?? Promise.resolve();
      let over: () => void = () => undefined;
      lines.set(name, Promise.all([before, new Promise<void>((done) => (over = done))]));
      try {
        await Promise.race([before, new Promise((_, no) => how.signal?.addEventListener('abort', () => no(how.signal?.reason)))]);
        return await work({ name });
      } finally {
        over();
      }
    },
  };
}

// ---- our service, and the line to it
export function memoryVouches(): VouchStore & { all: { of: Recovery; vouch: Vouch }[] } {
  const all: { of: Recovery; vouch: Vouch }[] = [];
  const name = (of: Recovery) => JSON.stringify([of.chainId, of.account, of.newOwner, of.overrules, of.claim, of.deadline]);
  return {
    all,
    async add(of, vouch, most) {
      const others = all.filter((one) => one.vouch.signer === vouch.signer && one.of.account === of.account && name(one.of) !== name(of));
      if (others.length >= most) return false;
      const same = all.findIndex((one) => name(one.of) === name(of) && one.vouch.signer === vouch.signer);
      if (same >= 0) all.splice(same, 1);
      all.push({ of, vouch });
      return true;
    },
    of: async (of) => all.filter((one) => name(one.of) === name(of)).map((one) => one.vouch),
    async asking(chainId, newOwner, now) {
      const open = all.map((one) => one.of).filter((of) => of.chainId === chainId && of.newOwner === newOwner && of.deadline > now);
      const each = new Map(open.map((of) => [name({ ...of, claim: '' }), of]));
      return [...each.values()].sort((a, b) => b.deadline - a.deadline).slice(0, 20);
    },
  };
}
const principalOf = (user: string): Principal => ({
  sub: user,
  userId: user,
  sid: '33333333-3333-4333-8333-333333333333',
  scopes: [...SCOPES],
  tier: 'full',
  mfa: true,
  expiresAt: new Date('2099-01-01T00:00:00Z'),
});
const signedIn = z.object({ signed: z.string() });
const typed = z.object({ typedData: z.object({ primaryType: z.string(), message: z.record(z.string(), z.unknown()) }).loose() });
const isHex = (one: string): one is Hex => one.startsWith('0x');

export interface World {
  readonly app: App;
  readonly net: StoryNet;
  readonly r: Numbers;
  readonly accounts: ProtectedAccounts;
  /** What somebody's wallet signed, beside a transaction. */
  readonly signed: { by: Person; what: string; message: Record<string, unknown> }[];
}
interface Read {
  readonly now: ReturnType<typeof box<{ data: unknown; failure: unknown; at: number }>>;
  load(): void;
}

/** One page with the app open. */
export class Tab {
  readonly engine: Engine;
  private readonly reads = new Map<string, Read>();
  private busy = 0;

  constructor(
    readonly person: Person,
    private readonly world: World,
    line: ReturnType<typeof locks>,
  ) {
    const { app } = world;
    const mine = <T>(value: T): Store<T | null> => ({
      read: () => (person.session.read() === null ? null : value),
      watch: person.session.watch,
    });
    const keep = app.keeper(person.session);
    const client = app.createApiClient({ fetch: this.line });
    this.engine = app.createProtected({
      api: () => client,
      userId: person.session,
      everyday: mine(person.address),
      wallet: {
        read: () => (person.session.read() === null || person.has.read() === 'closed' ? null : person.address.toLowerCase()),
        watch: (tell: () => void) => {
          const stops = [person.session.watch(tell), person.has.watch(tell)];
          return () => stops.forEach((stop) => stop());
        },
      },
      sends: { read: () => person.has.read() === 'sends', watch: person.has.watch },
      // One they brought. It asks a node of its own, so the engine has to find out that both are on one network.
      made: () => person.own !== null,
      // Told as one that an account may go with already: these stories are about what becomes of the money then, with a stop right behind whatever hangs.
      brought: box(false),
      paysAhead: () => person.own !== null && process.env.BEHIND_IT !== '1',
      on: box(world.net.deps.chainId),
      node: () => (method: string, params: unknown[]) => this.node(method, params),
      sign: this.sign,
      // For one that their browser brings, what is on its way is what the node says, and nobody else knows more.
      ...(person.own ? this.ownWays(person.own) : { pay: this.pay, ...app.asksOver(() => (method, params) => this.node(method, params)) }),
      reach: async () => (method: string, params: unknown[]) => this.node(method, params),
      alone: (owner: string, work: () => Promise<unknown>) => app.alone(line, owner, work, true),
      read: this.read,
      again: (...keys: string[]) => keys.forEach((key) => this.reads.get(key)?.load()),
      tokens: box([]),
      price: box(() => null),
      names: person.names,
      call: async (address: string, name: string) =>
        person.names.set(new Map([...person.names.read(), [address.toLowerCase(), name] as const])),
      byName: box(false),
      key: keep('main-key', null),
      shown: keep('main-key-shown', null),
      draft: keep('protected-draft', null),
      theirs: keep('protected-theirs', []),
      requests: keep('protected-requests', []),
      flights: keep('protected-flights', []),
      wait: () => world.net.later(2),
    });
  }

  /** From the app to our service: a question or its answer can be lost, and an answer can be late. */
  private readonly line: Fetcher = async (to, how) => {
    const { net, r, accounts } = this.world;
    const url = String(to).replace('/api/protocol', 'http://service');
    const body = typeof how?.body === 'string' ? how.body : null;
    if (body !== null && url.endsWith('protectedAccount.send')) {
      const { signed } = signedIn.parse(JSON.parse(body));
      if (isHex(signed)) doing.getStore()?.press?.hashes.add(keccak256(signed));
    }
    if (this.person.unheard && url.includes('protectedAccount.follow') && !url.includes('followed'))
      throw new TypeError('our service is away');
    const luck = net.luck();
    if (luck < 0.03) throw new TypeError('the question was lost');
    const context: Context = { principal: principalOf(this.person.user), service: null, region: 'DE', requestId: 'story' };
    const said = await fetchRequestHandler({
      endpoint: '/trpc',
      req: new Request(url, {
        method: how?.method ?? 'GET',
        ...(body === null ? {} : { body, headers: { 'content-type': 'application/json' } }),
      }),
      router: router({ protectedAccount: createProtectedAccountRouter(accounts) }),
      createContext: () => context,
    });
    if (luck < 0.06) throw new TypeError('the answer was lost');
    if (luck < 0.12) await this.world.net.later(r.whole(2, 25));
    return luck > 0.12 && luck < 0.13 ? new Response('<html>Bad gateway</html>', { status: 502 }) : said;
  };
  private node(method: string, params: unknown[]): Promise<unknown> {
    const { net } = this.world;
    if (net.luck() < 0.02) return Promise.reject(new Error('the node is away'));
    return net.reader
      .request<{ Method: string; Parameters: unknown[]; ReturnType: unknown }>({ method, params })
      .then((said) => net.withHanging(method, params, said));
  }

  // ---- the wallet that is open here
  private readonly sign = async (asked: unknown) => {
    const { net, r, signed } = this.world;
    const { typedData } = typed.parse(asked);
    await this.world.net.later(r.whole(0, 3));
    if (net.luck() < 0.08) return { status: 'rejected' };
    const { primaryType: what, message } = typedData;
    signed.push({ by: this.person, what, message });
    const whole = z.custom<Parameters<PrivateKeyAccount['signTypedData']>[0]>().parse(typedData);
    return { status: 'signed', signature: await this.person.wallet.signTypedData(whole) };
  };
  /** As `pay.ts` in `moves/sending` asks a wallet that we made, and what it makes of the answers. */
  private ownWays(own: OwnWallet) {
    const { app } = this.world;
    const mine = own.client((method, params) => this.node(method, params));
    const no = (refused: string, words: string) => ({ is: 'no', refused, words });
    return {
      ...app.asksOver(
        () => (method, params) => this.node(method, params),
        () => mine.became,
      ),
      next: (_: string, chainId: number, how?: { urgent?: true }) => mine.next(chainId, how?.urgent),
      waits: (_: string, chainId: number, taking: number | null) => mine.waits(chainId, taking),
      pay: async (...[call, , nonce, how]: [call: Call, from: string, nonce: number, how?: { urgent?: true }]) => {
        const sent = await mine.send({ ...call, nonce, ...(how?.urgent ? { urgent: true as const } : {}) });
        if (sent.ok) {
          // It can be the one of an earlier press, which is the answer to this one too.
          if (call.data !== '0x') doing.getStore()?.press?.hashes.add(hexOf.parse(sent.data.hash));
          return { is: 'sent', hash: sent.data.hash };
        }
        this.world.net.tell?.(`      ${this.person.name}'s wallet: ${JSON.stringify(sent).slice(0, 150)}`);
        if (sent.failure === 'replaced' && !sent.nothingSent)
          return no('wallet.replaced', 'Another transaction of your wallet went in instead of this one, so this one can’t go in any more.');
        if (!sent.nothingSent) {
          const words = app.own.lostWords(sent);
          return { is: 'lost', ...(words ? { words } : {}) };
        }
        const at = sent.failure === 'twice' ? sent.waits?.since : undefined;
        return { ...no(`wallet.${sent.failure}`, app.own.payWords(sent.failure, sent.waits)), ...(at === undefined ? {} : { at }) };
      },
    };
  }
  private readonly pay = async (call: { to: string; data: string; value: string; chainId: number }, _: string, nonce: number) => {
    const { net, r } = this.world;
    const no = { is: 'no', refused: 'next.wallet_rejected', words: 'You turned it down in your wallet. Nothing left.' };
    await this.world.net.later(r.whole(0, 3));
    if (net.luck() < 0.05) return no;
    if (this.person.has.read() !== 'sends')
      return { is: 'no', refused: 'wallet.unsupported', words: 'Your wallet can’t send this. Nothing left.' };
    const data = isHex(call.data) ? call.data : '0x';
    const fees = { gas: 3_000_000n, maxFeePerGas: 3_000_000_000n, maxPriorityFeePerGas: 1n };
    const tx = {
      type: 'eip1559',
      chainId: call.chainId,
      to: getAddress(call.to),
      data,
      value: BigInt(call.value),
      nonce,
      ...fees,
    } as const;
    const raw = await this.person.wallet.signTransaction(tx);
    const hash = keccak256(raw);
    if (data !== '0x') doing.getStore()?.press?.hashes.add(hash);
    const luck = net.luck();
    if (luck < 0.06) return { is: 'lost' };
    if (luck < 0.12) net.hold(raw);
    else {
      const wrong = await net.give(raw);
      if (wrong !== null) return { is: 'no', refused: 'next.wallet_failed', words: 'Your wallet couldn’t send it. Nothing left.' };
    }
    return luck < 0.18 ? { is: 'lost' } : { is: 'sent', hash };
  };

  // ---- what the page reads
  private readonly read = (key: string, load: (signal: AbortSignal) => Promise<{ ok: boolean; data?: unknown }>) => {
    const known = this.reads.get(key);
    if (known) return known.now;
    const now = box<{ data: unknown; failure: unknown; at: number }>({ data: null, failure: null, at: 0 });
    let last = 0;
    const go = () => {
      const mine = (last += 1);
      this.busy += 1;
      void this.person
        .as(() => load(new AbortController().signal))
        .catch(() => ({ ok: false }) as const)
        .then((said) => {
          this.busy -= 1;
          if (mine !== last) return;
          now.set(said.ok && 'data' in said ? { data: said.data, failure: null, at: Date.now() } : { ...now.read(), failure: said });
        });
    };
    this.reads.set(key, { now, load: go });
    go();
    return now;
  };
  /** Until the page has read what it needs, everything anew. `false`: something still can't be read. */
  async look(more: () => unknown = () => null): Promise<boolean> {
    for (const { load } of this.reads.values()) load();
    const { accounts, helps, looked, mine, offer } = this.engine;
    for (let n = 0; n < 40; n += 1) {
      const all = [offer, accounts, helps, looked, mine].map((one) => valueOf<unknown>(one));
      const more_ = more();
      if (this.busy === 0 && more_ !== undefined && all.every((one) => one !== null)) break;
      const before = this.reads.size;
      while (this.busy > 0) await this.world.net.later(1);
      if (this.reads.size === before && n > 5) break;
    }
    return [...this.reads.values()].every(({ now }) => now.read().failure === null) && valueOf(accounts) !== null;
  }
  /** Past the page: what somebody with a program of their own asks our service. */
  async asks(path: string, input: unknown): Promise<boolean> {
    const how = { method: 'POST', body: JSON.stringify(input) };
    return (await this.line(`http://service/trpc/protectedAccount.${path}`, how)).ok;
  }
  /** Of every account they can see here, each once. */
  seen(): { shown: Shown; as: 'theirs' | 'looked' | 'helps' }[] {
    const { accounts, looked, helps } = this.engine;
    return [
      ...(valueOf(accounts) ?? []).map((shown) => ({ shown, as: 'theirs' as const })),
      ...(valueOf(looked) ?? []).map((shown) => ({ shown, as: 'looked' as const })),
      ...(valueOf(helps) ?? []).map(({ account }) => ({ shown: account, as: 'helps' as const })),
    ];
  }
}
const lines = new WeakMap<Person, ReturnType<typeof locks>>();
/** Another page of the same browser, or the same one loaded anew. */
export function open(person: Person, world: World): Tab {
  const line = lines.get(person) ?? locks();
  lines.set(person, line);
  return new Tab(person, world, line);
}
