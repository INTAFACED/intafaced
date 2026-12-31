import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { hexOf } from '@intafaced/feature-kit';
import { until } from '@intafaced/feature-test-kit';
import * as call from '@intafaced/get-paid-contract';
import type { ProcedureRecord } from '@intafaced/contracts/procedure';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { z } from 'zod';
import { toAmount, toUnits } from '../../src/money.js';
import type { Person, PretendDiscord } from './discord.js';
import type { PretendTelegram, User } from './telegram.js';

/**
 * Made-up people who buy. They know a link and nothing else: they open it, sign with a key of their own and walk through the doors like anybody. So
 * what a leader sees when they come is what a leader sees when anybody comes.
 */
type Plan = 'pays' | 'short' | 'leaves' | 'twice';
const FOR_MEMBERS: readonly Plan[] = ['pays', 'pays', 'short', 'leaves', 'pays'];
const FOR_ONCE: readonly Plan[] = ['pays', 'twice', 'pays'];
const NAMES = ['mika', 'juno', 'ravi', 'sol', 'ana', 'theo', 'lin', 'omar', 'kaya', 'nils', 'zoe', 'ivo', 'maya', 'jonas', 'suki', 'dario'];

export async function signWith(wallet: PrivateKeyAccount, data: call.ToSign['typedData']): Promise<`0x${string}`> {
  const { EIP712Domain: _, ...types } = data.types;
  const domain = { ...data.domain, verifyingContract: hexOf(data.domain.verifyingContract) };
  return wallet.signTypedData({ domain, types, primaryType: data.primaryType, message: data.message });
}
export const newKey = (): string => randomBytes(32).toString('base64url');

/** One call as a stranger with a browser of their own. */
export async function askOpen<T>(
  at: string,
  record: ProcedureRecord & { readonly output: z.ZodType<T> },
  { key, params = {}, body }: { key?: string; params?: Record<string, string>; body?: unknown } = {},
): Promise<T> {
  if (record.transport !== 'http') throw new Error('not an http call');
  const path = record.path.replace(/:(\w+)/g, (_, name: string) => params[name] ?? '');
  const answer = await fetch(`${at}${path}`, {
    method: record.method,
    signal: AbortSignal.timeout(30_000),
    headers: {
      ...(key === undefined ? {} : { [call.BUYER_KEY_HEADER]: key }),
      ...(record.method === 'POST' ? { 'content-type': 'application/json' } : {}),
    },
    ...(record.method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
  });
  const text = await answer.text();
  if (!answer.ok) throw new Error(`${record.name} answered ${answer.status}: ${text.slice(0, 300)}`);
  return record.output.parse(JSON.parse(text));
}

/** Null: it didn't come to that. */
const seen = <T>(read: () => T | Promise<T>, good: (value: T) => boolean): Promise<T | null> =>
  until('what they wait for', read, { good, seconds: 90, everyMs: 400 }).catch(() => null);
/** The way in, out of what the doorman wrote. */
export const linkIn = (words: readonly string[]): string | null => /https?:\/\/\S+\/\+\w+/.exec(words.at(-1) ?? '')?.[0] ?? null;

export class People {
  constructor(
    private readonly service: string,
    private readonly chats: { readonly telegram: PretendTelegram; readonly discord: PretendDiscord },
    private readonly say: (words: string) => void,
  ) {}

  /** They come one after the other, as people do. Whoever asked doesn't wait for them. */
  come(code: string, count: number): void {
    const one = (page: call.Page, plan: Plan, name: string) =>
      void this.one(page, { plan, name }).catch((err: unknown) => this.say(`${name} (${plan}) gave up: ${String(err).slice(0, 300)}`));
    void askOpen(this.service, call.PAGE_READ, { params: { code } })
      .then((page) => {
        const plans = (page.kind === 'member' ? FOR_MEMBERS : page.kind === 'once' ? FOR_ONCE : FOR_ONCE.slice(0, 1)).slice(0, count);
        const from = randomInt(NAMES.length);
        for (const [i, plan] of plans.entries())
          setTimeout(() => one(page, plan, `${NAMES[(from + i) % NAMES.length]}_${randomInt(10, 99)}`), i * 1_500);
      })
      .catch((err: unknown) => this.say(`nobody came: ${String(err).slice(0, 300)}`));
  }

  private async one(page: call.Page, { plan, name }: { plan: Plan; name: string }): Promise<void> {
    const { service } = this;
    const [key, wallet] = [newKey(), privateKeyToAccount(generatePrivateKey())];
    // Whoever runs short has enough for the first month and for nothing after it.
    const months = plan === 'short' ? 1 : page.kind === 'member' ? page.months : 2;
    const units = toUnits(page.amount) * BigInt(months);
    await askOpen(service, call.PRACTICE_DOLLARS, {
      body: { wallet: wallet.address, amount: toAmount(units) },
    });
    const { telegram, discord } = this.chats;
    const user = telegram.user(name);
    const inDiscord = page.group?.chat === 'discord' ? discord.person(name) : null;
    const id = await this.buy(page, { key, wallet, name });
    const read = () => askOpen(service, call.OPEN_BUY_READ, { key, params: { id } });
    if (page.group !== null)
      await this.join(read, {
        telegram: (door) => this.ask(user, door),
        discord: (door) => (inDiscord ? this.sayYes(inDiscord, door) : null),
      });
    if (plan === 'twice') {
      await seen(read, (p) => p.state === 'on');
      await this.buy(page, { key, wallet, name });
    }
    if (plan === 'leaves') {
      // Not before their payment is certain, so their leader has seen them come.
      const paid = await seen(read, (p) => p.payments[0]?.final === true);
      const server = paid === null ? undefined : discord.keep().guilds.find((g) => inDiscord && g.members[inDiscord.id] !== undefined);
      if (server && inDiscord) discord.leave(inDiscord, server);
      const chat = paid === null ? undefined : telegram.keep().chats.find((c) => c.members[user.id]?.status === 'member');
      if (chat) telegram.leave(user, chat);
    }
  }
  private async buy(page: call.Page, { key, wallet, name }: { key: string; wallet: PrivateKeyAccount; name: string }): Promise<string> {
    const id = randomUUID();
    const { toSign } = await askOpen(this.service, call.OPEN_BUYS_CREATE, {
      key,
      params: { code: page.code },
      body: { id, wallet: wallet.address, name: `@${name}` },
    });
    const signatures = await Promise.all(toSign.map(async (one) => ({ id: one.id, signature: await signWith(wallet, one.typedData) })));
    await askOpen(this.service, call.OPEN_BUY_SIGN, { key, params: { id }, body: { signatures } });
    return id;
  }
  private async join(
    read: () => Promise<call.Purchase>,
    opens: { telegram(door: string): Promise<void> | null; discord(door: string): Promise<void> | null },
  ): Promise<void> {
    const at = await seen(read, (p) => p.seat?.door != null);
    if (at?.seat?.door) await opens[at.seat.chat](at.seat.door);
  }
  private async ask(user: User, door: string): Promise<void> {
    const { telegram } = this.chats;
    const code = new URL(door).searchParams.get('start');
    if (code === null) return;
    telegram.start(user, code);
    const words = await seen(
      () => telegram.toldTo(user.id),
      (all) => linkIn(all) !== null,
    );
    const link = words === null ? null : linkIn(words);
    const chat = link === null ? undefined : telegram.chatOfLink(link);
    if (chat) telegram.ask(user, chat);
  }
  /** Says yes there, and is sent back to our page with a code, which hands it on. */
  private async sayYes(who: Person, door: string): Promise<void> {
    const yes = this.chats.discord.sayYes(who, door);
    if (yes) await askOpen(this.service, call.OPEN_ARRIVE, { body: { chat: 'discord', code: yes.code, state: yes.state } });
  }
}
