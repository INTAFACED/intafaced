import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { TradeDeskSnapshot, TradeDeskSnapshotPort } from '@intafaced/contracts/trade-desk-snapshot';
import { NOTIFY_TELEGRAM_LINK_CODE_MINUTES, type NotifyTelegramStatus } from '@intafaced/contracts/notify-telegram-procedures';
import { compareDecimalStrings, parseDecimalString } from '../alerts/decimal.js';
import type { TelegramLink, TelegramStore } from './store.js';

export const TELEGRAM_OFF_TOKEN_UNSET = 'notify.telegram_token_unset' as const;
const TELEGRAM_OFF_OUT_OF_APP = 'notify.out_of_app_off' as const;
export type TelegramOffReason = typeof TELEGRAM_OFF_TOKEN_UNSET | typeof TELEGRAM_OFF_OUT_OF_APP;
const TELEGRAM_TARGET_INVALID = 'notify.telegram_target_invalid' as const;

const MARGIN_USE_LEVELS = ['80', '90'] as const;

const PRIVATE_ONLY_REPLY = 'This bot works only in a private chat with you, so no one else sees your figures.';

const READ_ONLY_REPLY = 'This bot is read-only: it answers /positions and /pnl. It never trades, cancels or moves money.';

export const TRADING_OFF_REPLY = 'Trading is off in chat. Open INTAFACED to trade.';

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
}

export interface TelegramDeskDeps {
  readonly store: TelegramStore;
  readonly transport: TelegramTransport | null;
  readonly outOfAppEnabled?: boolean;
  readonly reader: TradeDeskSnapshotPort;
  /** The alerts of this person that rang since then, in the words of the inbox. */
  readonly rang?: (userId: string, since: Date) => Promise<readonly { readonly id: string; readonly text: string }[]>;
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

const handleOf = (chat: { username?: string | undefined; first_name?: string | undefined }): string | null =>
  chat.username ? `@${chat.username}` : chat.first_name?.trim() ? chat.first_name.trim() : null;

const OUTBOX_BATCH = 100;

/** An alert is news for so long. After a longer rest it stands in the app and no more in the chat. */
const RANG_NEWS_MS = 3_600_000;

export const TELEGRAM_SWEEP_INTERVAL_MS = 15_000;

const digestOf = (code: string) => createHash('sha256').update(code, 'utf8').digest('hex');

export class TelegramDesk {
  private readonly now: () => Date;
  private readonly newCode: () => string;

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
      ? { state: 'linked', bot, test, linkedAt: link.linkedAt.toISOString(), handle: link.handle, profitTarget }
      : { state: 'unlinked', bot, test, profitTarget };
  }

  async issueLinkCode(userId: string): Promise<{ code: string; command: string; expiresAt: string }> {
    const off = this.offReason;
    if (off) throw new TelegramDeskOffError(off);
    const code = this.newCode();
    const expiresAt = new Date(this.now().getTime() + NOTIFY_TELEGRAM_LINK_CODE_MINUTES * 60_000);
    await this.deps.store.putCode(userId, digestOf(code), expiresAt);
    return { code, command: `/start ${code}`, expiresAt: expiresAt.toISOString() };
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
    const parsed = TelegramUpdate.safeParse(update);
    if (!transport || !this.on || !parsed.success) return;
    const { chat, text } = parsed.data.message;
    const chatId = String(chat.id);
    if (chat.type !== 'private') return transport.send(chatId, PRIVATE_ONLY_REPLY);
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
    const read = await this.deps.reader.read({ userId: link.userId, since: link.linkedAt.toISOString() });
    if (read.state === 'off') return 'No venue is connected on this deployment, so there are no figures to show.';
    if (read.state === 'unreadable')
      return `${read.test ? 'TEST · ' : ''}${read.venue} could not be read just now, so no figures are shown. Try again in a moment.`;
    if (read.state !== 'read') return 'Your venue account could not be read just now, so no figures are shown. Try again in a moment.';
    return command === '/positions' ? positionsText(read) : pnlText(read);
  }

  private async link(chatId: string, code: string | undefined, handle: string | null): Promise<string> {
    if (!code) return 'Send /start followed by the one-time code from Settings, Notifications in the app.';
    const out = await this.deps.store.redeemCode(digestOf(code), { chatId, handle }, this.now());
    if (!out.ok)
      return out.reason === 'chat_taken'
        ? 'This chat is already linked to another account. Unlink it there first.'
        : 'That code is not valid: it is wrong, used or expired. Nothing was linked. Get a new one in Settings, Notifications.';
    return `Linked. ${READ_ONLY_REPLY} Alerts: your price alerts, your fills, margin use at 80% and 90%, and your weekly profit target.`;
  }

  async sweep(): Promise<TelegramSweepReport> {
    if (!this.on) return { linked: 0, unread: 0, raised: 0, sent: 0 };
    const links = await this.deps.store.links();
    let raised = 0;
    let unread = 0;
    for (const link of links) {
      raised += await this.raiseRang(link);
      const read = await this.deps.reader.read({ userId: link.userId, since: link.linkedAt.toISOString() });
      if (read.state !== 'read') {
        unread += 1;
        continue;
      }
      raised += await this.raise(link.userId, read);
    }
    return { linked: links.length, unread, raised, sent: await this.flush() };
  }

  /** Before the exchange is asked, so that an alert arrives also while that can't be read. Once each: its notice gives the key. */
  private async raiseRang({ userId, linkedAt }: TelegramLink): Promise<number> {
    if (!this.deps.rang) return 0;
    const at = this.now();
    const since = new Date(Math.max(linkedAt.getTime(), at.getTime() - RANG_NEWS_MS));
    let raised = 0;
    for (const { id, text } of await this.deps.rang(userId, since))
      if (await this.deps.store.claimAlert({ userId, alertKey: `rang:${id}`, text, at })) raised += 1;
    return raised;
  }

  private async raise(userId: string, desk: TradeDeskSnapshot): Promise<number> {
    const { store } = this.deps;
    const at = this.now();
    const label = desk.test ? 'TEST · ' : '';
    let raised = 0;
    const claim = async (key: string, text: string) => {
      if (await store.claimAlert({ userId, alertKey: key, text: `${label}${text}`, at })) raised += 1;
    };

    for (const f of desk.fills) {
      const realised = f.realisedPnl === null ? '' : `, realised ${f.realisedPnl}`;
      await claim(`fill:${f.fillId}`, `Fill: ${f.symbol} ${f.side} ${f.amount} at ${f.price}${realised}, fee ${f.fee} ${f.feeAsset}.`);
    }

    for (const a of desk.accounts) {
      if (a.marginUse === null) continue;
      const account = `${a.owner}${a.subAccount ? `/${a.subAccount}` : ''}`;
      for (const level of MARGIN_USE_LEVELS) {
        const name = `margin:${account}:${level}`;
        const mark = await store.mark(userId, name);
        const past = compareDecimalStrings(a.marginUse, level) >= 0;
        if (!past) {
          if (!mark.armed) await store.setMark(userId, name, { episode: mark.episode + 1, armed: true });
          continue;
        }
        if (!mark.armed) continue;
        await claim(
          `${name}:${mark.episode}`,
          `Margin use ${level}%: account ${short(a.owner)} is at ${a.marginUse}% (margin ${a.marginUsed} of ${a.accountValue ?? '?'}). ${nearestText(a.positions)} From the venue, as of ${desk.asOf}.`,
        );
        await store.setMark(userId, name, { episode: mark.episode, armed: false });
      }
    }

    const target = await store.profitTarget(userId);
    if (target !== null && compareDecimalStrings(desk.week.profit, target) >= 0) {
      await claim(
        `profit-lock:${desk.weekStart}`,
        `Profit lock: this week's realised profit is ${desk.week.profit} ${desk.week.asset}, at or past your target of ${target} ${desk.week.asset}.`,
      );
    }
    return raised;
  }

  private async flush(): Promise<number> {
    const transport = this.deps.transport;
    if (!transport || !this.on) return 0;
    let sent = 0;
    for (const row of await this.deps.store.unsent(OUTBOX_BATCH)) {
      const link = await this.deps.store.linkByUser(row.userId);
      if (!link) continue;
      try {
        await transport.send(link.chatId, row.text);
      } catch {
        continue;
      }
      await this.deps.store.markSent(row.userId, row.alertKey, this.now());
      sent += 1;
    }
    return sent;
  }
}

const short = (owner: string) => (owner.length > 12 ? `${owner.slice(0, 6)}…${owner.slice(-4)}` : owner);

function positionsText(desk: TradeDeskSnapshot): string {
  const lines = [`${desk.test ? 'TEST · ' : ''}Positions as of ${desk.asOf}`];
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
    `${desk.test ? 'TEST · ' : ''}P&L as of ${desk.asOf}`,
    `Today from ${desk.dayStart}: realised ${today.realisedPnl}, fees ${today.fees}, profit ${today.profit} ${today.asset}`,
    `This week from ${desk.weekStart}: realised ${week.realisedPnl}, fees ${week.fees}, profit ${week.profit} ${week.asset}`,
    ...desk.accounts.map((a) => `Account ${short(a.owner)} open positions: unrealised ${a.unrealisedPnl} ${week.asset}`),
  ].join('\n');
}

type DeskPosition = TradeDeskSnapshot['accounts'][number]['positions'][number];

function onOneScale(...values: string[]): bigint[] {
  const parsed = values.map((v) => {
    const p = parseDecimalString(v);
    if (!p.ok) throw new Error(`invalid decimal from the venue: ${p.reason}`);
    return p;
  });
  const places = Math.max(...parsed.map((p) => p.frac.length));
  return parsed.map((p) => {
    const whole = BigInt(`${p.int}${p.frac}`) * 10n ** BigInt(places - p.frac.length);
    return p.negative ? -whole : whole;
  });
}

const abs = (v: bigint) => (v < 0n ? -v : v);

export function nearestLiquidation(positions: readonly DeskPosition[]): DeskPosition | null {
  let best: DeskPosition | null = null;
  for (const p of positions) {
    if (p.liquidationPrice === null || compareDecimalStrings(p.markPrice, '0') <= 0) continue;
    if (best === null || best.liquidationPrice === null) {
      best = p;
      continue;
    }
    const [m1 = 0n, l1 = 0n, m2 = 0n, l2 = 0n] = onOneScale(p.markPrice, p.liquidationPrice, best.markPrice, best.liquidationPrice);
    if (abs(m1 - l1) * m2 < abs(m2 - l2) * m1) best = p;
  }
  return best;
}

function nearestText(positions: readonly DeskPosition[]): string {
  const p = nearestLiquidation(positions);
  if (!p) return 'The venue reports no liquidation price for any open position.';
  return `Nearest liquidation: ${p.symbol} ${p.side} ${p.size}, mark ${p.markPrice}, liquidation ${p.liquidationPrice}.`;
}
