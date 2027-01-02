import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { edgeEnvSchema, edgeTrustFromEnv } from '@intafaced/config';
import { pretendFrontDoor } from '@intafaced/feature-test-kit';
import { MoneyUnanswered, type Take } from '@intafaced/money-contract';
import { MemoryMoney } from '@intafaced/money-contract/memory';
import type { DeskRoom, RoomDesk, RoomPayout, TypedData } from '@intafaced/payout-desk-contract';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { parseAbiItem, type Hex } from 'viem';
import { TOKEN } from '../../src/chain/network.js';
import { accountReader } from '../../src/domain/accounts.js';
import { newWorld, startAlone } from './side-by-side.js';
import { usdc, type World } from './world.js';

const CANCELED = parseAbiItem('event AuthorizationCanceled(address indexed authorizer, bytes32 indexed nonce)');

export interface Answer<T> {
  readonly status: number;
  readonly body: T & { readonly error?: { readonly code: string; readonly message: string } };
}
interface Town {
  readonly url: string;
  readonly server: ReturnType<typeof createServer>;
}

const bodyOf = async (req: IncomingMessage): Promise<string> => {
  let body = '';
  for await (const piece of req) body += String(piece);
  return body;
};

/**
 * Everything the desk asks when it is a room of the app, on one address: who somebody is, which wallet is theirs, whether they froze their account, whether
 * payments are stopped, what is promised out of a wallet, and the app's own practice network.
 */
export class AppTown {
  private readonly door = pretendFrontDoor();
  private readonly who = accountReader(edgeTrustFromEnv(edgeEnvSchema.parse(this.door.settings)), 'svc-payout-desk');
  private readonly wallets = new Map<string, PrivateKeyAccount>();
  private readonly names = new Map<string, string>();
  private readonly pauses = new Map<string, { now: boolean; changedAt: string }>();
  readonly money = new MemoryMoney(BigInt(Math.floor(Date.now() / 1000)));
  /** Every question for dollars, in the order they came. */
  readonly takes: Take[] = [];
  /** Payments are stopped for everybody. */
  stopped = false;
  /** Nobody says whether an account is frozen. */
  silent = false;
  /** Nobody says whether dollars are kept. */
  noMoney = false;
  /** So many of the next answers about dollars get lost after they were kept. Only these: the desk also tells svc-money every two seconds what is promised. */
  losesTakes = 0;
  private town!: Town;
  private constructor(readonly world: World) {}

  static async open(): Promise<AppTown> {
    const town = new AppTown(await newWorld({ blockSeconds: 0.2 }));
    const server = createServer((req, res) => void town.answer(req, res).catch(() => res.destroy()));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const at = server.address();
    if (at === null || typeof at === 'string') throw new Error('the town has no address');
    town.town = { url: `http://127.0.0.1:${at.port}`, server };
    await startAlone(town.world, { env: town.settings });
    await town.world.until('svc-money to have heard', async () => (await fetch(`${town.world.server.url}/ready`)).status === 200, {
      mine: false,
    });
    return town;
  }
  private readonly secret = randomBytes(32).toString('hex');
  get settings(): Record<string, string> {
    const { url } = this.town;
    return {
      PAYOUT_DESK_IN_APP: 'on',
      PAYOUT_DESK_RPC_URL: url,
      PAYOUT_DESK_TOKEN: TOKEN,
      PAYOUT_DESK_SECRET_FILE: '',
      PAYOUT_DESK_RELAYER_KEY_FILE: '',
      PAYOUT_DESK_TWO_APPROVERS_FROM: '1000',
      PAYOUT_DESK_MONEY_URL: url,
      IDENTITY_URL: url,
      PROTOCOL_URL: url,
      LEDGER_URL: url,
      INTERNAL_SERVICE_SECRET: this.secret,
      ...this.door.settings,
    };
  }

  private async answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const [path = '', body] = [req.url, await bodyOf(req)];
    const say = (status: number, what: unknown) =>
      void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(what));
    const person = () => this.who(req.headers as IncomingHttpHeaders)?.id ?? '';
    if (path === '/health') return say(200, { ok: true, postingEnabled: !this.stopped });
    if (path === '/trpc/me') return say(200, { result: { data: { userId: person(), handle: this.names.get(person()) } } });
    if (path === '/trpc/embeddedWallet.status') {
      const own = this.wallets.get(person());
      const wallet = own && { address: own.address, ...KEPT };
      return say(200, {
        result: { data: { provider: null, wallet: wallet ?? null, gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' } } },
      });
    }
    const asked = /^\/internal\/account-pause\/([0-9a-f-]{36})$/.exec(path)?.[1];
    if (asked !== undefined) {
      if (this.silent) return say(503, {});
      return say(200, { userId: asked, now: false, changedAt: null, ...this.pauses.get(asked) });
    }
    if (path.startsWith('/s2s/v1/takes')) {
      const input = JSON.parse(body);
      const door = this.money.door('payouts');
      if (path.endsWith('/carry')) return say(200, { kept: input.rows.length, held: await door.carry(input) });
      if (this.noMoney) return say(503, { code: 'money.unseen', message: 'not now' });
      await this.hearsCancelled();
      this.takes.push(input);
      try {
        const said = await door.take(input);
        if (this.losesTakes > 0) {
          this.losesTakes--;
          return say(503, { code: 'money.unseen', message: 'the answer got lost' });
        }
        return said.ok ? say(200, { promises: said.promises }) : say(409, { code: said.code, message: 'no' });
      } catch (err) {
        if (!(err instanceof MoneyUnanswered)) throw err;
        return say(503, { code: 'money.unseen', message: 'not now' });
      }
    }
    if (path !== '/') return say(404, {});
    const { id, method } = JSON.parse(body);
    // The network in memory says that it is no Anvil, and everybody has coins for the fees there.
    if (method === 'web3_clientVersion') return say(200, { jsonrpc: '2.0', id, result: 'anvil/v1.0 in memory' });
    if (method === 'anvil_setBalance') return say(200, { jsonrpc: '2.0', id, result: null });
    const headers = { 'content-type': 'application/json' };
    const answer = await fetch(this.world.chain.url, { method: 'POST', headers, body, signal: AbortSignal.timeout(300_000) });
    res.writeHead(answer.status, headers).end(await answer.text());
  }

  private heard = new Set<string>();
  /** What svc-money reads on the network for itself: which numbers the token took for nothing. */
  private async hearsCancelled(): Promise<void> {
    for (const { args } of await this.world.chain.client.getLogs({ address: TOKEN, event: CANCELED, fromBlock: 0n })) {
      const [wallet, nonce] = [args.authorizer!.toLowerCase(), args.nonce!];
      if (this.heard.has(nonce)) continue;
      this.heard.add(nonce);
      this.money.cancel(wallet, nonce);
      // The real one leaves it out from the newest block on, this one only once it is final.
      this.money.pass(200);
    }
  }

  /** Somebody with an account under this name, and with a wallet that holds so much. Null: they have none yet. */
  async person(name: string, holds: number | null = 0): Promise<Someone> {
    const id = this.door.account(name);
    this.names.set(id, handleOf(name));
    if (holds !== null) {
      const wallet = privateKeyToAccount(generatePrivateKey());
      this.wallets.set(id, wallet);
      if (holds > 0) await this.pay(wallet, holds);
    }
    return new Someone(this, name, id);
  }
  async pay(wallet: Pick<PrivateKeyAccount, 'address'>, amount: number): Promise<void> {
    await this.world.chain.mint(wallet.address, usdc(amount));
    this.money.give(wallet.address.toLowerCase(), String(amount));
  }
  walletOf = (id: string): PrivateKeyAccount => {
    const wallet = this.wallets.get(id);
    if (wallet === undefined) throw new Error('they have no wallet');
    return wallet;
  };
  freeze(one: Someone, now: boolean): void {
    this.pauses.set(one.id, { now, changedAt: new Date().toISOString() });
    this.money.freeze(one.id, now);
  }
  headers = (name: string): Record<string, string> => this.door.says(name);
  async close(): Promise<void> {
    await this.world.stop();
    this.town.server.closeAllConnections();
    await new Promise((resolve) => this.town.server.close(resolve));
  }
}
const KEPT = {
  providerWalletId: 'w',
  provider: 'test',
  idempotencyKey: 'k',
  createdAt: '2027-01-01T00:00:00.000Z',
  test: true,
  holdsKey: false,
};

/** What the app calls them: names there have no dash. */
const handleOf = (name: string): string => name.replaceAll('-', '_');

/** One signed-in person and what they press. */
export class Someone {
  constructor(
    private readonly town: AppTown,
    readonly name: string,
    readonly id: string,
  ) {}
  get handle(): string {
    return handleOf(this.name);
  }
  get wallet(): PrivateKeyAccount {
    return this.town.walletOf(this.id);
  }
  async call<T = object>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Answer<T>> {
    const answer = await fetch(`${this.town.world.server.url}/v1/room${path}`, {
      method,
      headers: { ...this.town.headers(this.name), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(60_000),
    });
    return { status: answer.status, body: (await answer.json()) as Answer<T>['body'] };
  }
  /** What has to work. While the newest blocks are read, the service says "try again in a moment", and so does a person. */
  async does<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const answer = await this.asked<T>(method, path, body);
    if (answer.status !== 200) throw new Error(`${this.name}: ${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`);
    return answer.body;
  }
  private asked = <T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Answer<T>> =>
    this.town.world.until(
      `${method} ${path}`,
      async () => {
        const answer = await this.call<T>(method, path, body);
        return answer.body.error?.code !== 'payout_desk.not_up_to_date' && answer;
      },
      { mine: false },
    );
  room = () => this.does<DeskRoom>('GET', '');
  opens = (approver: string | null, name = 'North Studio') => this.does<RoomDesk>('POST', '/desk', { name, approver });
  joins = (code: string) => this.does('POST', `/join/${code}`, {});
  payout = (id: string) => this.does<RoomPayout>('GET', `/payouts/${id}`);
  makes = (lines: readonly object[], id: string = randomUUID()) =>
    this.does<RoomPayout>('POST', '/payouts', { id, title: 'January', list: { lines } });
  asks = ({ id, version, warnings }: RoomPayout) =>
    this.does<RoomPayout>('POST', `/payouts/${id}/ask`, { version, acceptWarnings: warnings });
  async signature(payout: RoomPayout, by: PrivateKeyAccount = this.wallet): Promise<{ version: number; signature: Hex }> {
    // While the newest blocks are read, what was just asked for still stands as a draft. Then a person looks again in a moment.
    const { toSign } = await this.town.world.until(
      `${this.name} to read ${payout.id} once it is asked for`,
      async () => {
        const now = await this.payout(payout.id);
        return now.state !== 'draft' && now;
      },
      { mine: false },
    );
    if (toSign === null) throw new Error(`${this.name} has nothing to sign`);
    return { version: payout.version, signature: await by.signTypedData(toSign as TypedData as never) };
  }
  cancels = ({ id }: RoomPayout) => this.does<RoomPayout>('POST', `/payouts/${id}/withdraw`, {});
  /** What their wallet signs so that one cancelled version can never come any more. */
  async stop({ held }: RoomPayout, by: PrivateKeyAccount = this.wallet): Promise<{ version: number; signature: Hex }> {
    const [one] = held;
    if (!one?.toStop) throw new Error(`${this.name} has nothing to stop`);
    return { version: one.version, signature: await by.signTypedData(one.toStop as TypedData as never) };
  }
  stops = async (payout: RoomPayout) => this.does<RoomPayout>('POST', `/payouts/${payout.id}/stop`, await this.stop(payout));
  untilFree = (id: string) =>
    this.town.world.until(
      `${this.name} to have the dollars of ${id} back`,
      async () => {
        const payout = await this.payout(id);
        return payout.held.length === 0 && payout;
      },
      { mine: false },
    );
  signs = async (payout: RoomPayout) => this.does<RoomPayout>('POST', `/payouts/${payout.id}/sign`, await this.signature(payout));
  /** The same, whatever the answer is. */
  tries = async (payout: RoomPayout, signed?: { version: number; signature: Hex }) =>
    this.asked<RoomPayout>('POST', `/payouts/${payout.id}/sign`, signed ?? (await this.signature(payout)));
  until = (id: string, state: RoomPayout['state']) =>
    this.town.world.until(
      `${this.name} to see it ${state}`,
      async () => {
        const payout = await this.payout(id);
        return payout.state === state && payout;
      },
      { mine: false },
    );
}
