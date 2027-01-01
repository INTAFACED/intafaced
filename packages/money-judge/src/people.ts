import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import { pretendFrontDoor } from '@intafaced/feature-test-kit';
import type { Dice } from '@intafaced/pretend-chain';
import { keccak256, toHex, type Address, type Hex } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { sameClock } from './clock.js';
import { Setting } from './bank/past.js';

/** Somebody with a wallet, and mostly with an account. Their key is made from the seed of the day, and is worth nothing anywhere. */
export interface Human {
  readonly key: string;
  /** Without one they only have a wallet, and none of our services knows whose it is. */
  readonly hasAccount: boolean;
  readonly id: string;
  readonly wallet: PrivateKeyAccount;
  readonly address: Address;
  handle: string;
  /** Everything they were ever called. */
  readonly names: Set<string>;
  /** They have frozen everything of theirs. */
  readonly frozen: Setting<boolean>;
}

const lower = (address: string): Address => `0x${address.slice(2).toLowerCase()}`;
/** What our services know each other by on this day. */
export const betweenServices = (seed: number): string => pretendKey(`${seed} between services`).slice(2);
export const pretendKey = (what: string): Hex => keccak256(toHex(`money-judge ${what}`));

/** The front door and the two services that say who people are, as far as the others ask them. */
export class People {
  readonly door = pretendFrontDoor();
  /** Everybody who has an account. */
  readonly all: Human[] = [];
  /** Whoever only has a wallet. Nobody signs in with it, freezes it or sets it a limit. */
  readonly guests: Human[] = [];
  private server: Server | null = null;
  url = '';
  /** How whoever knows about a freeze answers. `silent`: not at all. `broken`: nothing that helps. */
  freezes: 'fine' | 'silent' | 'broken' = 'fine';
  /** The network's own time. */
  /** Somebody has just frozen everything of theirs, or ended that. */
  readonly onFreeze: ((who: Human, is: boolean) => void)[] = [];
  /** The next question whether this person has frozen everything is answered only after that, and as it is by then. */
  waits: { readonly who: Human; readonly until: () => Promise<void> } | null = null;
  /** When they froze it last, or ended that. */
  private readonly changed = new Map<Human, number>();
  /** What one of our services was told last about somebody. */
  readonly told = new Map<string, boolean>();

  constructor(
    private readonly seed: string,
    private readonly secret: string,
  ) {}

  add(key: string): Human {
    const human = this.somebody(key, this.door.account(key));
    this.all.push(human);
    return human;
  }
  guest(key: string): Human {
    const human = this.somebody(key, null);
    this.guests.push(human);
    return human;
  }
  private somebody(key: string, account: string | null): Human {
    const wallet = privateKeyToAccount(pretendKey(`${this.seed} ${key}`));
    return {
      key,
      hasAccount: account !== null,
      id: account ?? '',
      wallet,
      address: lower(wallet.address),
      handle: key,
      names: new Set([key]),
      frozen: new Setting(false),
    };
  }
  /** Who has this name now. */
  named = (handle: string): Human | undefined => this.all.find((h) => h.handle.toLowerCase() === handle.toLowerCase().replace(/^@/, ''));
  withWallet = (address: string): Human | undefined => this.all.find((h) => h.address === lower(address));
  /** One gets another name, and now and then somebody else takes the one that is free. */
  rename(dice: Dice): string {
    const one = dice.one(this.all);
    const old = one.handle;
    one.handle = `${one.key}_${dice.whole(2, 999)}`;
    const other = dice.chance(0.5) ? dice.one(this.all.filter((h) => h !== one)) : null;
    one.names.add(one.handle);
    if (other !== null) other.names.add((other.handle = old));
    return `${old} is called ${one.handle} now${other === null ? '' : `, and ${other.key} is called ${old}`}`;
  }

  /** Somebody freezes everything of theirs, or thaws it: that is one moment. */
  freeze(who: Human, is: boolean): void {
    const now = Date.now();
    who.frozen.begins(is, now).over(now);
    this.changed.set(who, now);
    for (const hears of this.onFreeze) hears(who, is);
  }
  /** Only a service of ours is told whether somebody has. `account-pause` says besides when that began, or when the last one ended. */
  private isFrozen(req: IncomingMessage, res: ServerResponse, { id, about }: { id: string; about: string }): void {
    const say = (status: number, body: unknown) =>
      void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (this.freezes === 'silent') return;
    if (this.freezes === 'broken') return say(503, { error: 'not now' });
    // What a question without a body has signed is that there is none.
    const { service } = verifyServiceRequest(Object.assign(req, { body: '' }), { legacySecret: this.secret });
    const who = this.all.find((h) => h.id === id);
    if (service === null || who === undefined) return say(service === null ? 401 : 404, { error: 'no' });
    const frozen = who.frozen.now;
    this.told.set(`${service} ${who.key}`, frozen);
    const at = this.changed.get(who);
    const changedAt = at === undefined ? null : new Date(at).toISOString();
    say(200, about === 'account-pause' ? { userId: id, now: frozen, changedAt } : { userId: id, frozen, since: frozen ? changedAt : null });
  }

  /** Whose accounts a wallet belongs to. Only a service of ours is told. */
  private ownersOf(req: IncomingMessage, res: ServerResponse, wallet: string): void {
    const say = (status: number, body: unknown) =>
      void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    const { service } = verifyServiceRequest(Object.assign(req, { body: '' }), { legacySecret: this.secret });
    if (service === null) return say(401, { error: 'no' });
    say(200, { wallet, owners: this.all.filter((h) => h.address === wallet).map((h) => h.id) });
  }

  async listen(): Promise<void> {
    const { settings } = this.door;
    const read = createEdgeContext({
      edgePublicKey: settings.EDGE_PRINCIPAL_PUBLIC_KEY,
      principalLimits: {
        maxLifetimeSeconds: Number(settings.EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS),
        clockSkewSeconds: Number(settings.EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS),
      },
      serviceName: 'money-judge',
    });
    const hears = sameClock((req: IncomingMessage, res: ServerResponse): void => {
      const say = (status: number, body: unknown) =>
        void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      const good = (data: unknown) => say(200, { result: { data } });
      const [, about, whom] = /^\/internal\/(self-freeze|account-pause)\/([0-9a-f-]{36})$/.exec(req.url ?? '') ?? [];
      if (about !== undefined && whom !== undefined) {
        const { waits } = this;
        const answers = (): void => this.isFrozen(req, res, { id: whom, about });
        if (waits?.who.id !== whom) return answers();
        this.waits = null;
        return void waits.until().then(answers);
      }
      const [, asked] = /^\/internal\/wallet-owners\/(0x[0-9a-f]{40})$/.exec(req.url ?? '') ?? [];
      if (asked !== undefined) return this.ownersOf(req, res, asked);
      const id = read({ headers: req.headers }).principal?.userId;
      const me = this.all.find((h) => h.id === id);
      if (me === undefined) return say(401, { error: { data: { code: 'UNAUTHORIZED' } } });
      const url = new URL(req.url ?? '/', 'http://people');
      if (url.pathname === '/trpc/me') return good({ userId: me.id, handle: me.handle });
      if (url.pathname === '/trpc/embeddedWallet.status') return good({ ...STATUS, wallet: { ...WALLET, address: me.wallet.address } });
      const { handle } = JSON.parse(url.searchParams.get('input') ?? '{}');
      const hit = this.named(String(handle));
      return good(hit === undefined ? { found: false } : { found: true, userId: hit.id, handle: hit.handle, self: hit === me });
    });
    const server = createServer(hears);
    this.server = server;
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
    const at = server.address();
    if (at === null || typeof at === 'string') throw new Error('nobody says who people are');
    this.url = `http://127.0.0.1:${at.port}`;
  }
  close(): void {
    this.server?.close();
    this.server?.closeAllConnections();
  }
}

const STATUS = {
  provider: { id: 'test', displayName: 'TEST', test: true, capabilities: { export: false, recovery: false } },
  gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' },
};
const WALLET = {
  providerWalletId: 'w',
  provider: 'test',
  idempotencyKey: 'k',
  createdAt: '2026-12-30T00:00:00.000Z',
  test: true,
  holdsKey: false,
};
