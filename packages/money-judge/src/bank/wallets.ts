import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { hexOf, lowerHex } from '@intafaced/feature-kit';
import { freePort, pretendFrontDoor, type PretendFrontDoor } from '@intafaced/feature-test-kit';
import * as call from '@intafaced/money-contract';
import { SPEND_SIGN, SPEND_WORDS } from '@intafaced/personal-pay-contract';
import { CALM, Provider, Usdc, World } from '@intafaced/pretend-chain';
import type { Address, Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type postgres from 'postgres';
import { LinkVault } from '../link-vault.js';
import { PayOnce } from '../pay-once.js';
import { pretendKey } from '../people.js';
import { Station } from '../power.js';
import { centsOf, dollars, type Moved, type Somebody } from './people.js';
import { at, parsed, type Keys, type Said } from './wires.js';

const TOKEN = '0x000000000000000000000000000000000000d011';
/** Who pays out of a wallet: people who pay each other, and links. Neither knows of the other, nor of the bank. */
const ROOMS = { 'people-pay': 'svc-personal-pay', 'get-paid': 'svc-get-paid' } as const;
export type Room = keyof typeof ROOMS;
/** What leaves a wallet, and so counts into the same day as what leaves Spending. */
export interface Paid extends Moved {
  readonly room: Room;
  readonly terms: call.Terms;
}
const HTTP_MS = 20_000;
const CENT = 10_000n;
/** What everybody has from the beginning, so that a day's limit is never about an empty wallet. */
const PLENTY = 1_000_000_000_000n;
/** Who sends dollars from the partner's side, and where our part of a payment goes one day. */
const PARTNER: Address = '0x00000000000000000000000000000000000be9a4';
const HOUSE: Address = '0x00000000000000000000000000000000000040e5';
/** A network that keeps the time of the town: a block each second, and final soon after. */
const LIVE = { blockMs: 1_000, finalSeconds: 6 } as const;
const TICK_MS = 250;

/** One move out of Spending to somebody's own wallet, as the bank's partner was asked for it. */
interface Delivery {
  readonly to: Address;
  readonly units: bigint;
  readonly tx: Hex;
}
export interface WalletsOptions {
  readonly folder: string;
  readonly database: string;
  readonly seed: number;
  /** Also svc-personal-pay, built, with an empty database of its own: then people pay shops straight from their wallet. */
  readonly pay?: { readonly folder: string; readonly database: string } | undefined;
  /** Who signs in there. */
  readonly front?: PretendFrontDoor | undefined;
}

/**
 * The wallets of the same people, and the real svc-money, which counts a person's whole day together. Every wallet has more than enough. What was promised
 * for other parts of the app never leaves here: of those only the day is what this is about. With svc-personal-pay beside it dollars really move: home from
 * Spending, to shops and back.
 */
export class Wallets {
  readonly stations: readonly Station[];
  /** Whose promises are made up here. The real svc-personal-pay speaks for itself. */
  readonly rooms: readonly Room[];
  /** What the partner sent to somebody's wallet, by the name of each move. */
  readonly deliveries = new Map<string, Delivery>();
  /** Asked for a second time as something else. */
  readonly strange: string[] = [];
  private ticks: NodeJS.Timeout | null = null;
  private turning: Promise<void> = Promise.resolve();
  private constructor(
    private readonly network: {
      readonly world: World;
      readonly usdc: Usdc;
      readonly once: PayOnce;
      readonly providers: readonly Provider[];
    },
    private readonly secret: string,
    readonly station: Station,
    readonly pay: Station | null,
    private readonly front: PretendFrontDoor,
  ) {
    this.stations = pay === null ? [station] : [station, pay];
    this.rooms = pay === null ? ['people-pay', 'get-paid'] : ['get-paid'];
  }
  static async open(
    { folder, database, seed, pay, front = pretendFrontDoor() }: WalletsOptions,
    { keys, identity, files }: { readonly keys: Keys; readonly identity: string; readonly files: string },
  ): Promise<Wallets> {
    const now = Math.floor(Date.now() / 1000);
    const world = new World({ chainId: 84532, speed: pay === undefined ? 'brisk' : LIVE, seed, start: pay === undefined ? now : now - 60 });
    const usdc = new Usdc(world, TOKEN);
    const once = world.add(new PayOnce(world.chainId, usdc.address, HOUSE));
    world.add(new LinkVault(world.chainId, usdc.address));
    const provider = new Provider(world, { ...CALM, seed: `${seed} money` });
    const asked = new Provider(world, { ...CALM, seed: `${seed} pay` });
    const shared = {
      APP_ENV: 'test',
      NODE_ENV: 'test',
      LOG_LEVEL: 'error',
      IDENTITY_URL: identity,
      INTERNAL_SERVICE_SECRET: keys.inside,
      INTERNAL_SERVICE_BODY_BIND: 'accept-both',
      ...front.settings,
    };
    await world.blocks(16);
    const url = `http://127.0.0.1:${await freePort()}`;
    const command = [process.execPath, 'dist/index.js'] as const;
    const station = new Station({
      name: 'svc-money',
      folder,
      command,
      database,
      ready: '/ready',
      url,
      env: {
        ...shared,
        MONEY_RPC_URL: await provider.listen(),
        MONEY_TOKEN: usdc.address,
        MONEY_ROOMS: Object.keys(ROOMS).join(','),
        MONEY_POLL_MS: '200',
        MONEY_DAY_MOST: '1000',
        MONEY_BILLS_MOST: '5000',
      },
    });
    let payer: Station | null = null;
    if (pay !== undefined) {
      const relayer = join(files, 'relayer.json');
      writeFileSync(relayer, JSON.stringify({ relayer: pretendKey(`${seed} relayer`) }), { mode: 0o600 });
      payer = new Station({
        name: 'svc-personal-pay',
        folder: pay.folder,
        command,
        database: pay.database,
        ready: '/ready',
        url: `http://127.0.0.1:${await freePort()}`,
        env: {
          ...shared,
          PROTOCOL_URL: identity,
          LEDGER_URL: identity,
          PERSONAL_PAY_RPC_URL: await asked.listen(),
          PERSONAL_PAY_TOKEN: usdc.address,
          PERSONAL_PAY_RELAYER_KEY_FILE: relayer,
          PERSONAL_PAY_HOUSE: HOUSE,
          PERSONAL_PAY_BLOCKS_ON_TOP: '0',
          PERSONAL_PAY_POLL_MS: '200',
          PERSONAL_PAY_RETRY_SECONDS: '2',
          PERSONAL_PAY_MONEY_URL: url,
        },
      });
    }
    return new Wallets({ world, usdc, once, providers: [provider, asked] }, keys.inside, station, payer, front);
  }
  /** Nobody gets a yes before each part has said what it had promised before. */
  async begins(people: readonly Somebody[]): Promise<void> {
    const { usdc } = this.network;
    for (const who of people) usdc.give(lowerHex(hexOf(who.wallet)), PLENTY);
    usdc.give(PARTNER, PLENTY * 1_000n);
    await this.grows(2);
    if (this.pay !== null) this.ticks = setInterval(() => void this.turns(), TICK_MS);
    await this.station.start();
    for (const room of this.rooms) {
      const said = await this.asks(room, call.MONEY_CARRY.path, { rows: [], last: true });
      if (said?.status !== 200) throw new Error(`svc-money doesn’t begin: ${said?.text ?? 'no answer'}`);
    }
    await this.pay?.start();
  }

  // ---- what really moved
  /** What somebody's wallet has more than at the beginning, in cents. Less: below zero. */
  hasMore(who: Somebody): bigint {
    return this.cents(this.network.usdc.units(lowerHex(hexOf(who.wallet))) - PLENTY);
  }
  /** What lies in our contract for payments: all that waits for a partner, and our part of what was paid. */
  get inContract(): bigint {
    return this.cents(this.network.usdc.units(this.network.once.address));
  }
  /** All that came into and left the other wallets of this network since the beginning: those of the partners who were paid. */
  withPartners(people: readonly Somebody[]): bigint {
    const ours = new Set<Address>([...people.map((who) => lowerHex(hexOf(who.wallet))), this.network.once.address, PARTNER]);
    const { balances } = this.network.world.stateOf(this.network.usdc);
    return this.cents([...balances].reduce((sum, [who, units]) => (ours.has(who) ? sum : sum + units), 0n));
  }
  private cents(units: bigint): bigint {
    if (units % CENT !== 0n) this.strange.push(`${units} millionths aren’t whole cents`);
    return units / CENT;
  }
  /** The partner sends dollars from Spending to somebody's own wallet, once under each name. Null: that name stands for something else. */
  async delivers({ key, to, amount }: { readonly key: string; readonly to: string; readonly amount: string }): Promise<Hex | null> {
    const [wallet, units] = [lowerHex(hexOf(to)), centsOf(amount) * CENT];
    const known = this.deliveries.get(key);
    if (known !== undefined) {
      if (known.to === wallet && known.units === units) return known.tx;
      this.strange.push(`${key} was sent as ${known.units} to ${known.to}, and is asked for as ${units} to ${wallet}`);
      return null;
    }
    const tx = this.network.usdc.pay(PARTNER, wallet, units);
    this.deliveries.set(key, { to: wallet, units, tx });
    return Promise.resolve(tx);
  }

  // ---- paying a shop from the wallet
  /** They read what their wallet shows for this payment, and sign it. Null: nobody heard. Otherwise what it says then, or why it says no. */
  async signs(who: Somebody, id: string): Promise<string | null> {
    if (this.pay === null || who.key === null) return null;
    const read = await this.person(who, SPEND_WORDS.path.replace(':id', id), {});
    if (read?.status !== 200) return read === null ? null : String(at(parsed(read.text), 'code') ?? read.status);
    const words = SPEND_WORDS.output.parse(parsed(read.text));
    const [one] = words.toSign;
    if (one === undefined) return words.spend.state;
    const { EIP712Domain: _, ...types } = one.typedData.types;
    const domain = { ...one.typedData.domain, verifyingContract: hexOf(one.typedData.domain.verifyingContract) };
    const { primaryType, message } = one.typedData;
    const signature = await privateKeyToAccount(who.key).signTypedData({ domain, types, primaryType, message });
    const said = await this.person(who, SPEND_SIGN.path.replace(':id', id), { signature });
    if (said === null) return null;
    return String(at(parsed(said.text), said.status === 200 ? 'state' : 'code') ?? said.status);
  }
  private person(who: Somebody, path: string, what: unknown): Promise<Said | null> {
    const headers = { ...this.front.says(who.name), 'content-type': 'application/json' };
    return this.reach(path, { headers, body: JSON.stringify(what) }, this.pay);
  }

  // ---- what other parts of the app promise
  /** What the bank asks goes through here word for word. */
  passes(path: string, init: { readonly headers: Readonly<Record<string, string>>; readonly body: string }): Promise<Said | null> {
    return this.reach(path, init);
  }
  /** The same of what it asks about a payment from a wallet. */
  passesSpend(path: string, init: { readonly headers: Readonly<Record<string, string>>; readonly body: string }): Promise<Said | null> {
    return this.reach(path, init, this.pay);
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
      // Nobody cashes it in here, and as long as somebody could, it takes up room of each day.
      diesAt: call.toInstant(BigInt(this.network.world.seconds) + 7_200n),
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
  /** Whether its own time is over, by the clock of the network, or since a night that only the books went through. */
  isOver({ terms, asked }: Paid, night = 0): boolean {
    return night > asked || Date.parse(terms.diesAt) <= Math.max(Date.now(), this.network.world.seconds * 1000);
  }
  /** Whether whoever counts has it in its book, whatever it answered before. `null`: nobody says. */
  async counts(who: Somebody, { room, key }: Paid): Promise<boolean | null> {
    const said = await this.asks(room, call.MONEY_PROMISE_READ.path, { userId: who.id, wallet: who.wallet, key });
    if (said?.status === 404) return false;
    if (said?.status !== 200) return null;
    const one = parsed(said.text);
    // One whose time ran out was in there, and no more than that.
    return at(one, 'state') !== 'released' || at(one, 'why') === 'ran_out';
  }
  private asks(room: Room, path: string, what: unknown): Promise<Said | null> {
    const body = JSON.stringify(what);
    const url = new URL(path, this.station.url);
    const signs = serviceCallSigner({ service: ROOMS[room], audience: 'svc-money', legacySecret: this.secret, s2s: undefined });
    const headers = signs(body, { method: 'POST', url, contentType: 'application/json' });
    return this.reach(path, { headers: { ...headers, 'content-type': 'application/json' }, body });
  }
  private async reach(
    path: string,
    init: { headers: Readonly<Record<string, string>>; body: string },
    station: Station | null = this.station,
  ): Promise<Said | null> {
    if (station?.on !== true) return null;
    try {
      const said = await fetch(new URL(path, station.url), { method: 'POST', ...init, signal: AbortSignal.timeout(HTTP_MS) });
      return { status: said.status, text: await said.text() };
    } catch {
      return null;
    }
  }

  // ---- time
  /** The network has the time that everybody reads. After a night it makes one block for all of it. */
  private turns(): Promise<void> {
    this.turning = this.turning.then(async () => {
      const { world } = this.network;
      const behind = (Date.now() - world.ms) / 1000;
      if (behind > 600) await world.jump(behind);
      else if (behind > 0) await world.pass(behind);
    });
    return this.turning;
  }
  /** The network goes on. */
  async grows(blocks = 1): Promise<void> {
    if (this.pay === null) await this.network.world.blocks(blocks);
    else await this.turns();
  }
  /** So much later on the network too. Only where everybody reads one clock. */
  async passesBy(ms: number): Promise<void> {
    if (this.pay === null) await this.network.world.jump(Math.floor(ms / 1000));
    else await this.turns();
  }
  /** Whatever it counted was a day earlier. It is off while that happens. */
  static async night(book: postgres.Sql): Promise<void> {
    await book.begin(async (tx) => {
      await tx`UPDATE money.elsewhere SET at = at - interval '1 day'`;
      await tx`UPDATE money.promises SET taken_at = taken_at - interval '1 day', dies_at = dies_at - 86400`;
    });
  }
  async close(): Promise<void> {
    if (this.ticks !== null) clearInterval(this.ticks);
    for (const station of this.stations) await station.stop();
    for (const provider of this.network.providers) await provider.close();
  }
}
