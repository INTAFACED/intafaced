import { randomUUID } from 'node:crypto';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { hexOf, lowerHex } from '@intafaced/feature-kit';
import { freePort, pretendFrontDoor } from '@intafaced/feature-test-kit';
import * as call from '@intafaced/money-contract';
import { CALM, Provider, Usdc, World } from '@intafaced/pretend-chain';
import type postgres from 'postgres';
import { Station } from '../power.js';
import { dollars, type Moved, type Somebody } from './people.js';
import { at, parsed, type Keys, type Said } from './wires.js';

const TOKEN = '0x000000000000000000000000000000000000d011';
/** Who pays out of a wallet: people who pay each other, and links. Neither knows of the other, nor of the bank. */
const ROOMS = { 'people-pay': 'svc-personal-pay', 'get-paid': 'svc-get-paid' } as const;
export type Room = keyof typeof ROOMS;
export const WALLET_ROOMS = ['people-pay', 'get-paid'] as const satisfies readonly Room[];
/** What leaves a wallet, and so counts into the same day as what leaves Spending. */
export interface Paid extends Moved {
  readonly room: Room;
  readonly terms: call.Terms;
}
const HTTP_MS = 20_000;

/**
 * The wallets of the same people, and the real svc-money, which counts a person's whole day together. Every wallet has more than enough, and nothing that
 * was promised ever leaves here: only the day is what this is about.
 */
export class Wallets {
  readonly station: Station;
  private constructor(
    private readonly network: { readonly world: World; readonly provider: Provider },
    private readonly secret: string,
    what: { readonly folder: string; readonly database: string; readonly url: string; readonly env: Readonly<Record<string, string>> },
  ) {
    const { folder, database, url, env } = what;
    const command = [process.execPath, 'dist/index.js'] as const;
    this.station = new Station({ name: 'svc-money', folder, command, database, ready: '/ready', url, env });
  }
  static async open(
    what: { readonly folder: string; readonly database: string; readonly seed: number },
    { keys, identity }: { readonly keys: Keys; readonly identity: string },
  ): Promise<Wallets> {
    const world = new World({ chainId: 84532, speed: 'brisk', seed: what.seed, start: Math.floor(Date.now() / 1000) });
    const usdc = new Usdc(world, TOKEN);
    const provider = new Provider(world, { ...CALM, seed: `${what.seed} money` });
    const env = {
      APP_ENV: 'test',
      NODE_ENV: 'test',
      LOG_LEVEL: 'error',
      IDENTITY_URL: identity,
      MONEY_RPC_URL: await provider.listen(),
      MONEY_TOKEN: usdc.address,
      MONEY_ROOMS: Object.keys(ROOMS).join(','),
      MONEY_POLL_MS: '200',
      MONEY_DAY_MOST: '1000',
      MONEY_BILLS_MOST: '5000',
      INTERNAL_SERVICE_SECRET: keys.inside,
      INTERNAL_SERVICE_BODY_BIND: 'accept-both',
      // No person comes in here, but it starts only when it could tell who one is.
      ...pretendFrontDoor().settings,
    };
    await world.blocks(16);
    const url = `http://127.0.0.1:${await freePort()}`;
    const all = new Wallets({ world, provider }, keys.inside, { ...what, url, env });
    all.fills = (who) => usdc.give(lowerHex(hexOf(who.wallet)), 1_000_000_000_000n);
    return all;
  }
  private fills: (who: Somebody) => void = () => undefined;
  /** Nobody gets a yes before each part has said what it had promised before. */
  async begins(people: readonly Somebody[]): Promise<void> {
    for (const who of people) this.fills(who);
    await this.grows(2);
    await this.station.start();
    for (const room of WALLET_ROOMS) {
      const said = await this.asks(room, call.MONEY_CARRY.path, { rows: [], last: true });
      if (said?.status !== 200) throw new Error(`svc-money doesn’t begin: ${said?.text ?? 'no answer'}`);
    }
  }
  /** What the bank asks goes through here word for word. */
  passes(path: string, init: { readonly headers: Readonly<Record<string, string>>; readonly body: string }): Promise<Said | null> {
    return this.reach(path, init);
  }
  meant(who: Somebody, to: Somebody, { room, cents }: { readonly room: Room; readonly cents: bigint }): Paid {
    const key = `payment:${randomUUID()}`;
    const terms: call.Terms = {
      key,
      amount: dollars(cents),
      to: to.wallet,
      toUser: to.id,
      nonce: `0x${randomUUID().replaceAll('-', '')}${randomUUID().replaceAll('-', '')}`,
      validFrom: null,
      diesAt: call.toInstant(BigInt(this.network.world.seconds) + 30n * 86_400n),
      what: { kind: room === 'people-pay' ? 'person' : 'link', title: 'from a wallet', payee: to.name },
      refunds: null,
    };
    return { key, cents, took: null, asked: Date.now(), known: null, room, terms };
  }
  /** `null`: nobody knows. The same one can be asked for again. */
  async pays(who: Somebody, { room, terms }: Paid): Promise<{ readonly took: boolean | null; readonly code: string }> {
    const said = await this.asks(room, call.MONEY_TAKE.path, { userId: who.id, wallet: who.wallet, takes: [terms] });
    if (said === null) return { took: null, code: 'no answer' };
    const code = String(at(parsed(said.text), 'code') ?? said.status);
    if (said.status === 200) return { took: true, code };
    return { took: said.status < 500 && code.startsWith('money.') && code !== 'money.unseen' ? false : null, code };
  }
  /** Whether whoever counts has it in its book, whatever it answered before. `null`: nobody says. */
  async counts(who: Somebody, { room, key }: Paid): Promise<boolean | null> {
    const said = await this.asks(room, call.MONEY_PROMISE_READ.path, { userId: who.id, wallet: who.wallet, key });
    if (said?.status === 404) return false;
    return said?.status === 200 ? at(parsed(said.text), 'state') !== 'released' : null;
  }
  private asks(room: Room, path: string, what: unknown): Promise<Said | null> {
    const body = JSON.stringify(what);
    const url = new URL(path, this.station.url);
    const signs = serviceCallSigner({ service: ROOMS[room], audience: 'svc-money', legacySecret: this.secret, s2s: undefined });
    const headers = signs(body, { method: 'POST', url, contentType: 'application/json' });
    return this.reach(path, { headers: { ...headers, 'content-type': 'application/json' }, body });
  }
  private async reach(path: string, init: { headers: Readonly<Record<string, string>>; body: string }): Promise<Said | null> {
    if (!this.station.on) return null;
    try {
      const said = await fetch(new URL(path, this.station.url), { method: 'POST', ...init, signal: AbortSignal.timeout(HTTP_MS) });
      return { status: said.status, text: await said.text() };
    } catch {
      return null;
    }
  }
  /** The network goes on. */
  async grows(blocks = 1): Promise<void> {
    await this.network.world.blocks(blocks);
  }
  /** So much later on the network too. Only where everybody reads one clock. */
  async passesBy(ms: number): Promise<void> {
    await this.network.world.jump(Math.floor(ms / 1000));
  }
  /** Whatever it counted was a day earlier. It is off while that happens. */
  static async night(book: postgres.Sql): Promise<void> {
    await book.begin(async (tx) => {
      await tx`UPDATE money.elsewhere SET at = at - interval '1 day'`;
      await tx`UPDATE money.promises SET taken_at = taken_at - interval '1 day'`;
    });
  }
  async close(): Promise<void> {
    await this.station.stop();
    await this.network.provider.close();
  }
}
