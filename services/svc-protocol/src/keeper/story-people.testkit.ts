import { AsyncLocalStorage } from 'node:async_hooks';
import { createHmac } from 'node:crypto';
import { SCOPES, type Principal } from '@intafaced/auth';
import { router, type Context } from '@intafaced/contracts/trpc';
import { fetchRequestHandler } from '@trpc/server/adapters/fetch';
import { getAddress, keccak256, toHex, type Address, type Hex } from 'viem';
import type { PrivateKeyAccount } from 'viem/accounts';
import { z } from 'zod';
import { createProtectedAccountRouter, type ProtectedAccounts } from './router.js';
import type { Numbers, StoryNet } from './story-net.testkit.js';
import type { Recovery, Vouch, VouchStore } from './vouch.js';

/** The people of a random story, for `random.test.ts`: each in a browser of their own with the app's own engine, over our own service. */

const hexOf = z.custom<Hex>((one) => typeof one === 'string' && one.startsWith('0x'));
const asksOf = z.object({ to: hexOf, data: hexOf });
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
}
interface Doing {
  readonly person: Person;
  readonly press: Press | null;
}
export const doing = new AsyncLocalStorage<Doing>();

interface Passkey {
  readonly id: Uint8Array<ArrayBuffer>;
  readonly secret: Uint8Array<ArrayBuffer>;
}
export class Person {
  readonly user: string;
  readonly session = box<string | null>(null);
  readonly names = box<ReadonlyMap<string, string>>(new Map());
  /** On the device they have now. */
  passkeys: Passkey[] = [];
  /** Every main key that was ever theirs, or that they got hold of, in small letters. */
  readonly keys = new Set<string>();
  tabs: Tab[] = [];
  /** The wallet in their browser: it sends, it only signs, or it isn't open. */
  readonly has = box<'sends' | 'only signs' | 'closed'>('sends');
  /** For now our service doesn't take that they want to be warned. */
  unheard = false;
  constructor(
    readonly name: string,
    at: number,
    readonly wallet: PrivateKeyAccount,
  ) {
    this.user = `${String(at).repeat(8)}-0000-4000-8000-000000000000`;
    this.session.set(this.user);
  }
  get address(): Address {
    return this.wallet.address;
  }
  holds = (address: string | null): boolean =>
    address !== null && (address.toLowerCase() === this.address.toLowerCase() || this.keys.has(address.toLowerCase()));
  /** Whatever this person does, the browser knows who is at it. */
  as = <T>(work: () => Promise<T>, press: Press | null = null): Promise<T> => doing.run({ person: this, press }, work);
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
      made: () => false,
      on: box(world.net.deps.chainId),
      node: () => (method: string, params: unknown[]) => this.node(method, params),
      sign: this.sign,
      pay: this.pay,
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
    if (method === 'eth_getTransactionCount')
      return net.reader
        .getTransactionCount({ address: getAddress(String(params[0])), blockTag: params[1] === 'latest' ? 'latest' : 'pending' })
        .then((n) => toHex(n));
    if (method === 'eth_getBalance') return net.reader.getBalance({ address: getAddress(String(params[0])) }).then((n) => toHex(n));
    if (method !== 'eth_call') return Promise.reject(new Error(`the wallet's node doesn't know ${method}`));
    const { to, data } = asksOf.parse(params[0]);
    return net.reader.call({ to, data }).then((said) => said.data ?? '0x');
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
