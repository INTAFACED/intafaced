import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { hearsSince, type TakenBackRead } from '@intafaced/contracts/identity-live-sign-ins-client';
import type { TradeDeskSnapshot, TradeDeskSnapshotPort } from '@intafaced/contracts/trade-desk-snapshot';
import { NOTIFY_TELEGRAM_LINK_CODE_MINUTES, type NotifyTelegramStatus } from '@intafaced/contracts/notify-telegram-procedures';
import { compareDecimalStrings, parseDecimalString } from '../alerts/decimal.js';
import { TelegramBusy, TelegramGone } from './bot.js';
import type { TelegramLink, TelegramStore } from './store.js';

export const TELEGRAM_OFF_TOKEN_UNSET = 'notify.telegram_token_unset' as const;
const TELEGRAM_OFF_OUT_OF_APP = 'notify.out_of_app_off' as const;
export type TelegramOffReason = typeof TELEGRAM_OFF_TOKEN_UNSET | typeof TELEGRAM_OFF_OUT_OF_APP;
const TELEGRAM_TARGET_INVALID = 'notify.telegram_target_invalid' as const;

const PRIVATE_ONLY_REPLY = 'This bot works only in a private chat with you, so no one else sees your figures.';

const READ_ONLY_REPLY = 'This bot is read-only: it answers /positions and /pnl. It never trades, cancels or moves money.';

export const TRADING_OFF_REPLY = 'Trading is off in chat. Open INTAFACED to trade.';

const ENDED_REPLY =
  'This chat is no longer linked: the account got a new password or was locked since. Link it again in the app under Settings, Notifications.';
const FROZEN_REPLY = 'Your account is frozen, so no figures are shown here. This chat still tells you when a trade is in danger.';
const UNSURE_REPLY = 'We could not check your account just now, so no figures are shown. Try again in a moment.';

const TRADING_WORDS = new Set([
  'buy',
  'sell',
  'long',
  'short',
  'close',
  'cancel',
  'cancelall',
  'order',
  'market',
  'limit',
  'stop',
  'tp',
  'sl',
  'leverage',
  'amend',
  'modify',
  'withdraw',
  'transfer',
  'deposit',
  'send',
  'swap',
]);

export class TelegramDeskOffError extends Error {
  constructor(readonly code: TelegramOffReason = TELEGRAM_OFF_TOKEN_UNSET) {
    super(
      code === TELEGRAM_OFF_TOKEN_UNSET
        ? 'Telegram alerts are off on this deployment: no bot token is set'
        : 'Telegram alerts are off on this deployment: messages that leave the platform are switched off',
    );
    this.name = 'TelegramDeskOffError';
  }
}

export class TelegramTargetInvalidError extends Error {
  readonly code = TELEGRAM_TARGET_INVALID;
  constructor(raw: string) {
    super(`The profit target must be a positive decimal like 250 or 250.5, not ${JSON.stringify(raw.slice(0, 40))}`);
    this.name = 'TelegramTargetInvalidError';
  }
}

export interface TelegramTransport {
  send(chatId: string, text: string): Promise<void>;
  /** The address that opens the bot and hands it this code. */
  door?(code: string): Promise<string>;
}

/** Something that happened, in the words of the inbox. Two with one key are told once. */
export interface TelegramNews {
  readonly key: string;
  readonly text: string;
  readonly at: Date;
  /** A trade in danger. It is told even while the account is frozen. */
  readonly danger?: boolean;
}

export interface TelegramDeskDeps {
  readonly store: TelegramStore;
  readonly transport: TelegramTransport | null;
  readonly outOfAppEnabled?: boolean;
  readonly reader: TradeDeskSnapshotPort;
  /** When this person last took their account back. A chat linked before that hears nothing more, as no old sign-in does. */
  readonly takenBackAt: TakenBackRead;
  /** What this person is told outside the app since then, oldest first (`told.ts`). */
  readonly news?: (userId: string, since: Date) => Promise<readonly TelegramNews[]>;
  readonly now?: () => Date;
  readonly bot?: string | null;
  readonly testBot?: boolean;
  readonly newCode?: () => string;
}

export interface TelegramSweepReport {
  readonly linked: number;
  readonly unread: number;
  readonly raised: number;
  readonly sent: number;
}

const TelegramUpdate = z.object({
  message: z.object({
    chat: z.object({
      id: z.union([z.number().int(), z.string().min(1).max(64)]),
      type: z.string().max(32).optional(),
      username: z.string().max(64).optional(),
      first_name: z.string().max(64).optional(),
    }),
    text: z.string().max(4096),
  }),
});

const TelegramMembership = z.object({
  my_chat_member: z.object({
    chat: z.object({ id: z.union([z.number().int(), z.string().min(1).max(64)]), type: z.string() }),
    new_chat_member: z.object({ status: z.string() }),
  }),
});

const handleOf = (chat: { username?: string | undefined; first_name?: string | undefined }): string | null =>
  chat.username ? `@${chat.username}` : chat.first_name?.trim() ? chat.first_name.trim() : null;

const OUTBOX_BATCH = 100;

/** News is news for so long. After a longer rest it stands in the app and no more in the chat. */
const NEWS_MS = 3_600_000;
/** What a danger is kept under, so that it goes out while the account is frozen and nothing else does. */
const DANGER = 'danger:';
/** What comes later than this says when it was. */
const LATE_MS = 120_000;
/** So many failures in a row are Telegram's own trouble, and the rest waits for the next pass. */
const FAILURES = 3;

export const TELEGRAM_SWEEP_INTERVAL_MS = 15_000;

/** So often a chat that has nothing to hear is asked about too, so that it is told when it ends. */
const LOOK_AGAIN_MS = 300_000;

const digestOf = (code: string) => createHash('sha256').update(code, 'utf8').digest('hex');

export class TelegramDesk {
  private readonly now: () => Date;
  private readonly newCode: () => string;
  private quietUntil = 0;
  private readonly looked = new Map<string, number>();

  constructor(private readonly deps: TelegramDeskDeps) {
    this.now = deps.now ?? (() => new Date());
    this.newCode = deps.newCode ?? (() => randomBytes(32).toString('hex'));
  }

  get offReason(): TelegramOffReason | null {
    if (this.deps.transport === null) return TELEGRAM_OFF_TOKEN_UNSET;
    if (this.deps.outOfAppEnabled === false) return TELEGRAM_OFF_OUT_OF_APP;
    return null;
  }

  get on(): boolean {
    return this.offReason === null;
  }

  async status(userId: string): Promise<NotifyTelegramStatus> {
    const off = this.offReason;
    if (off) return { state: 'off', reason: off };
    const [link, profitTarget] = await Promise.all([this.deps.store.linkByUser(userId), this.deps.store.profitTarget(userId)]);
    const bot = this.deps.bot ?? null;
    const test = this.deps.testBot === true;
    return link
      ? {
          state: 'linked',
          bot,
          test,
          linkedAt: link.linkedAt.toISOString(),
          handle: link.handle,
          profitTarget,
          ...(link.lostAt ? { lost: true } : {}),
        }
      : { state: 'unlinked', bot, test, profitTarget };
  }

  async issueLinkCode(userId: string): Promise<{ code: string; command: string; link: string | null; expiresAt: string }> {
    const off = this.offReason;
    if (off) throw new TelegramDeskOffError(off);
    const code = this.newCode();
    const expiresAt = new Date(this.now().getTime() + NOTIFY_TELEGRAM_LINK_CODE_MINUTES * 60_000);
    await this.deps.store.putCode(userId, digestOf(code), expiresAt);
    // Without its name there is no address. The code works all the same, sent by hand.
    const link = (await this.deps.transport?.door?.(code).catch(() => null)) ?? null;
    return { code, command: `/start ${code}`, link, expiresAt: expiresAt.toISOString() };
  }

  async unlink(userId: string): Promise<{ unlinked: boolean }> {
    return { unlinked: await this.deps.store.unlink(userId) };
  }

  async setProfitTarget(userId: string, raw: string | null): Promise<{ profitTarget: string | null }> {
    if (raw === null) {
      await this.deps.store.setProfitTarget(userId, null);
      return { profitTarget: null };
    }
    const p = parseDecimalString(raw);
    if (!p.ok || p.negative || !/^\d+(\.\d+)?$/.test(raw.trim()) || (p.int === '0' && p.frac === ''))
      throw new TelegramTargetInvalidError(raw);
    const target = p.frac ? `${p.int}.${p.frac}` : p.int;
    await this.deps.store.setProfitTarget(userId, target);
    return { profitTarget: target };
  }

  async handleUpdate(update: unknown): Promise<void> {
    const transport = this.deps.transport;
    if (!transport || !this.on) return;
    const moved = TelegramMembership.safeParse(update);
    if (moved.success) {
      const { chat, new_chat_member: bot } = moved.data.my_chat_member;
      if (chat.type === 'private') await this.deps.store.setLost(String(chat.id), bot.status === 'kicked' ? this.now() : null);
      return;
    }
    const parsed = TelegramUpdate.safeParse(update);
    if (!parsed.success) return;
    const { chat, text } = parsed.data.message;
    const chatId = String(chat.id);
    if (chat.type !== 'private') return transport.send(chatId, PRIVATE_ONLY_REPLY);
    await this.deps.store.setLost(chatId, null);
    await transport.send(chatId, await this.reply(chatId, text, handleOf(chat)));
  }

  private async reply(chatId: string, text: string, handle: string | null): Promise<string> {
    const [head = '', ...rest] = text.trim().split(/\s+/);
    const command = head.toLowerCase().replace(/@[a-z0-9_]+$/, '');
    if (command === '/start') return this.link(chatId, rest[0], handle);
    if (TRADING_WORDS.has(command.replace(/^\//, ''))) return TRADING_OFF_REPLY;
    if (command !== '/positions' && command !== '/pnl') return READ_ONLY_REPLY;
    const link = await this.deps.store.linkByChat(chatId);
    if (!link)
      return 'This chat is not linked. Get a one-time code in the app under Settings, Notifications, then send /start <code> here.';
    const stands = await this.stands(link.userId, link.linkedAt);
    if (stands === 'danger') return FROZEN_REPLY;
    if (stands !== true) return stands === 'unknown' ? UNSURE_REPLY : ENDED_REPLY;
    const read = await this.deps.reader.read({ userId: link.userId, since: link.linkedAt.toISOString() });
    if (read.state === 'off') return 'No venue is connected on this deployment, so there are no figures to show.';
    if (read.state === 'unreadable') return `${read.venue} could not be read just now, so no figures are shown. Try again in a moment.`;
    if (read.state !== 'read') return 'Your venue account could not be read just now, so no figures are shown. Try again in a moment.';
    return command === '/positions' ? positionsText(read) : pnlText(read);
  }

  private async link(chatId: string, code: string | undefined, handle: string | null): Promise<string> {
    if (!code) return 'Send /start followed by the one-time code from Settings, Notifications in the app.';
    const out = await this.deps.store.redeemCode(digestOf(code), { chatId, handle }, this.now());
    if (!out.ok && out.reason === 'chat_taken') return 'This chat is already linked to another account. Unlink it there first.';
    if (!out.ok)
      return (await this.deps.store.linkByChat(chatId))
        ? 'That code is not valid: it is wrong, used or expired. This chat stays linked as it was.'
        : 'That code is not valid: it is wrong, used or expired. Nothing was linked. Get a new one in Settings, Notifications.';
    const stands = await this.stands(out.link.userId, out.askedAt);
    if (stands === 'danger') await this.deps.store.unlink(out.link.userId);
    if (stands === false || stands === 'danger') return ENDED_REPLY;
    return `Linked. ${READ_ONLY_REPLY} You hear of your alerts, of orders that fill, of a trade in danger and of low margin.`;
  }

  async sweep(): Promise<TelegramSweepReport> {
    if (!this.on) return { linked: 0, unread: 0, raised: 0, sent: 0 };
    const links = await this.deps.store.links();
    let raised = 0;
    let unread = 0;
    for (const link of links) {
      const hears = !link.lostAt && (await this.looksRight(link));
      if (!hears) continue;
      raised += await this.raiseNews(link, hears === 'danger');
      if (hears === 'danger') continue;
      // Only the profit target needs the exchange. Everything else stands in the inbox already.
      const target = await this.deps.store.profitTarget(link.userId);
      if (target === null) continue;
      const read = await this.deps.reader.read({ userId: link.userId, since: link.linkedAt.toISOString() });
      if (read.state !== 'read') unread += 1;
      else raised += await this.raiseTarget(link.userId, target, read);
    }
    return { linked: links.length, unread, raised, sent: await this.flush() };
  }

  /** Whether a chat linked then still hears of this account, or only of its danger. One that doesn't is unlinked. */
  private async stands(userId: string, since: Date): Promise<boolean | 'danger' | 'unknown'> {
    const back = await this.deps.takenBackAt(userId).catch(() => 'unknown' as const);
    if (back === 'unknown') return back;
    const hears = hearsSince(back, since);
    if (hears !== 'nothing') return hears === 'all' ? true : hears;
    await this.deps.store.unlink(userId);
    return false;
  }

  private async looksRight({ userId, chatId, linkedAt }: TelegramLink): Promise<boolean | 'danger'> {
    const now = this.now().getTime();
    if (now - (this.looked.get(userId) ?? -Infinity) < LOOK_AGAIN_MS) return true;
    const stands = await this.stands(userId, linkedAt);
    if (stands === true) this.looked.set(userId, now);
    if (stands === false) await this.deps.transport?.send(chatId, ENDED_REPLY).catch(() => undefined);
    return stands === 'danger' ? stands : stands !== false;
  }

  /** Once each: its notice gives the key. */
  private async raiseNews({ userId, linkedAt }: TelegramLink, onlyDanger: boolean): Promise<number> {
    if (!this.deps.news) return 0;
    const since = new Date(Math.max(linkedAt.getTime(), this.now().getTime() - NEWS_MS));
    let raised = 0;
    for (const { key, text, at, danger } of await this.deps.news(userId, since))
      if (
        (danger || !onlyDanger) &&
        (await this.deps.store.claimAlert({ userId, alertKey: `${danger ? DANGER : 'rang:'}${key}`, text, at }))
      )
        raised += 1;
    return raised;
  }

  private async raiseTarget(userId: string, target: string, { week, weekStart }: TradeDeskSnapshot): Promise<number> {
    if (compareDecimalStrings(week.profit, target) < 0) return 0;
    const text = `Profit target: this week's realised profit is ${week.profit} ${week.asset}, at or past your target of ${target} ${week.asset}.`;
    return (await this.deps.store.claimAlert({ userId, alertKey: `profit-lock:${weekStart}`, text, at: this.now() })) ? 1 : 0;
  }

  /** One that fails is tried again at the next pass and holds up nobody else. */
  private async flush(): Promise<number> {
    const { transport, store } = this.deps;
    const now = this.now();
    if (!transport || !this.on || now.getTime() < this.quietUntil) return 0;
    const gone = new Set<string>();
    const sure = new Set<string>();
    const links = new Map((await store.links()).map((link) => [link.userId, link]));
    let sent = 0;
    let failures = 0;
    for (const { userId, alertKey, chatId, text, at } of await store.unsent(OUTBOX_BATCH, new Date(now.getTime() - NEWS_MS))) {
      if (gone.has(chatId)) continue;
      const link = links.get(userId);
      const stands = sure.has(chatId) || (link?.chatId === chatId ? await this.stands(userId, link.linkedAt) : 'unknown');
      if (stands === 'danger' && !alertKey.startsWith(DANGER)) continue;
      if (stands === true) sure.add(chatId);
      else if (stands !== 'danger') {
        gone.add(chatId);
        if (stands === false) await transport.send(chatId, ENDED_REPLY).catch(() => undefined);
        continue;
      }
      const late = now.getTime() - at.getTime() > LATE_MS;
      try {
        await transport.send(chatId, late ? `${text}\nAt ${at.toISOString().slice(11, 16)} UTC.` : text);
      } catch (err) {
        if (err instanceof TelegramBusy) {
          this.quietUntil = now.getTime() + err.waitMs;
          break;
        }
        if (err instanceof TelegramGone) {
          gone.add(chatId);
          await store.setLost(chatId, now);
        } else if (++failures === FAILURES) break;
        continue;
      }
      failures = 0;
      await store.markSent(userId, alertKey, this.now());
      sent += 1;
    }
    return sent;
  }
}

const short = (owner: string) => (owner.length > 12 ? `${owner.slice(0, 6)}…${owner.slice(-4)}` : owner);

const utc = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

function positionsText(desk: TradeDeskSnapshot): string {
  const lines = [`Positions, ${utc(desk.asOf)}`];
  let any = false;
  for (const a of desk.accounts) {
    const use = a.marginUse === null ? 'margin use not reported' : `margin use ${a.marginUse}%`;
    lines.push(`Account ${short(a.owner)}${a.subAccount ? `/${a.subAccount}` : ''}: ${use}`);
    for (const p of a.positions) {
      any = true;
      const liq = p.liquidationPrice === null ? 'liquidation not reported' : `liquidation ${p.liquidationPrice}`;
      lines.push(`${p.symbol} ${p.side} ${p.size} · entry ${p.entryPrice} · mark ${p.markPrice} · unrealised ${p.unrealisedPnl} · ${liq}`);
    }
  }
  if (!any) lines.push('No open positions.');
  return lines.join('\n');
}

function pnlText(desk: TradeDeskSnapshot): string {
  const { week, today } = desk;
  return [
    `P&L, ${utc(desk.asOf)}`,
    `Today: realised ${today.realisedPnl}, fees ${today.fees}, profit ${today.profit} ${today.asset}`,
    `This week, from ${desk.weekStart.slice(0, 10)}: realised ${week.realisedPnl}, fees ${week.fees}, profit ${week.profit} ${week.asset}`,
    ...desk.accounts.map((a) => `Account ${short(a.owner)} open positions: unrealised ${a.unrealisedPnl} ${week.asset}`),
  ].join('\n');
}
