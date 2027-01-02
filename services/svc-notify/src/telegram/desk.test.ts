import type { TakenBack } from '@intafaced/contracts/identity-live-sign-ins-client';
import { describe, expect, it } from 'vitest';
import type { TradeDeskSnapshot, TradeDeskSnapshotResult } from '@intafaced/contracts/trade-desk-snapshot';
import { MemoryTelegramStore } from './store.js';
import { hearTelegram, telegramApi, telegramBot, TelegramBusy, TelegramGone } from './bot.js';
import { TelegramDesk, type TelegramNews } from './desk.js';
import { toldOnTelegram } from './told.js';
import { webhookSecretMatches } from './wire.js';

const T0 = new Date('2026-11-25T10:00:00Z');
const WEEK = '2026-11-23T00:00:00.000Z';
const USER = 'user-1';
const CHAT = '700100';

function snapshot(over: Partial<TradeDeskSnapshot> = {}): TradeDeskSnapshot {
  return {
    state: 'read',
    test: true,
    asOf: T0.toISOString(),
    weekStart: WEEK,
    accounts: [
      {
        owner: '0x1111111111111111111111111111111111111111',
        subAccount: null,
        accountValue: '1000',
        marginUsed: '500',
        marginUse: '50',
        unrealisedPnl: '10',
        positions: [
          {
            symbol: 'BTC-PERP',
            side: 'long',
            size: '0.01',
            entryPrice: '90000',
            markPrice: '91000',
            unrealisedPnl: '10',
            margin: '500',
            liquidationPrice: '60000',
          },
        ],
      },
    ],
    fills: [],
    week: { asset: 'USDC', realisedPnl: '0', fees: '0', profit: '0' },
    dayStart: '2026-11-25T00:00:00.000Z',
    today: { asset: 'USDC', realisedPnl: '0', fees: '0', profit: '0' },
    ...over,
  };
}

function rig(opts: { token?: boolean } = {}) {
  let now = T0;
  let takenBack: TakenBack | 'unknown' = null;
  let desk: TradeDeskSnapshotResult = snapshot();
  const sent: { chatId: string; text: string }[] = [];
  const reads: { userId: string; since: string }[] = [];
  const store = new MemoryTelegramStore();
  const news: TelegramNews[] = [];
  const fails = new Map<string, Error>();
  const codes = ['code-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'code-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'code-cccccccccccccccccccccccccccccccc'];
  const service = new TelegramDesk({
    store,
    transport:
      opts.token === false
        ? null
        : {
            send: async (chatId, text) => {
              const wrong = fails.get(chatId);
              if (wrong) throw wrong;
              sent.push({ chatId, text });
            },
            door: async (code) => `https://t.me/our_bot?start=${code}`,
          },
    reader: {
      read: async (input) => {
        reads.push(input);
        return desk;
      },
    },
    takenBackAt: async () => takenBack,
    news: async (_, since) => news.filter((one) => one.at >= since),
    now: () => now,
    bot: '@intafaced_test_bot',
    testBot: true,
    newCode: () => codes.shift() ?? 'code-exhausted',
  });
  return {
    service,
    store,
    sent,
    news,
    fails,
    reads,
    takenBack: (at: TakenBack | 'unknown') => {
      takenBack = at;
    },
    at: (d: Date) => {
      now = d;
    },
    desk: (next: TradeDeskSnapshotResult) => {
      desk = next;
    },
    message: (text: string, chatId = CHAT, type = 'private') =>
      service.handleUpdate({ update_id: 1, message: { chat: { id: Number(chatId), type, username: 'jcd21_trader' }, text } }),
  };
}

async function linked() {
  const r = rig();
  const { code } = await r.service.issueLinkCode(USER);
  await r.message(`/start ${code}`);
  r.sent.length = 0;
  return r;
}

// Catches: somebody who was in the account for a while going on to read its positions and its fills in their own chat, after the person locked them out.
describe('a chat ends when the person takes their account back', () => {
  const LATER = new Date(T0.getTime() + 60_000);

  it('answers nothing more and hears nothing more, and says why', async () => {
    const asks = await linked();
    asks.takenBack(LATER);
    await asks.message('/positions');
    expect(asks.sent.map((m) => m.text)).toEqual([expect.stringContaining('no longer linked')]);
    expect(asks.reads).toEqual([]);
    expect(await asks.store.linkByUser(USER)).toBeNull();

    const hears = await linked();
    await hears.service.sweep();
    hears.news.push({ key: 'fill-1', text: 'Your order filled', at: LATER });
    hears.takenBack(LATER);
    hears.at(LATER);
    await hears.service.sweep();
    await hears.service.sweep();
    expect(hears.sent.map((m) => m.text)).toEqual([expect.stringContaining('no longer linked')]);
  });

  it('a code made before that links nothing, and one made after it does', async () => {
    const r = rig();
    const { code } = await r.service.issueLinkCode(USER);
    r.takenBack(LATER);
    r.at(new Date(LATER.getTime() + 1_000));
    await r.message(`/start ${code}`);
    expect(await r.store.linkByUser(USER)).toBeNull();
    const again = await r.service.issueLinkCode(USER);
    await r.message(`/start ${again.code}`);
    expect(await r.store.linkByUser(USER)).not.toBeNull();
  });

  // Catches: somebody whose account we froze losing an open trade because the warning about it was held back with everything else.
  it('while we hold the account frozen it tells of a trade in danger and of nothing else, and goes on afterwards', async () => {
    const r = await linked();
    r.news.push({ key: 'fill-0', text: 'Your order filled', at: T0 });
    await r.service.sweep();
    r.sent.length = 0;
    r.takenBack({ frozen: true, at: null });
    r.news.push({ key: 'fill-1', text: 'Another order filled', at: T0 });
    r.news.push({ key: 'near', text: 'SOL is near a forced close', at: T0, danger: true });
    await r.message('/positions');
    await r.service.sweep();
    await r.service.sweep();
    expect(r.sent.map((m) => m.text)).toEqual([expect.stringContaining('account is frozen'), 'SOL is near a forced close']);
    expect(r.reads).toEqual([]);
    r.takenBack(null);
    r.news.push({ key: 'fill-2', text: 'A later order filled', at: T0 });
    await r.service.sweep();
    expect(r.sent.map((m) => m.text).slice(2)).toEqual(['A later order filled']);
  });

  it('while nobody can say, it shows no figures and keeps the news for later', async () => {
    const r = await linked();
    r.takenBack('unknown');
    r.news.push({ key: 'fill-1', text: 'Your order filled', at: T0 });
    await r.message('/positions');
    await r.service.sweep();
    expect(r.sent.map((m) => m.text)).toEqual([expect.stringContaining('could not check')]);
    r.takenBack(null);
    await r.service.sweep();
    expect(r.sent.map((m) => m.text)).toContain('Your order filled');
  });
});

describe('linking needs a one-time code from the account settings', () => {
  it('a group or channel chat is never linked and never gets figures, so only the person sees them', async () => {
    const r = rig();
    const { code } = await r.service.issueLinkCode(USER);
    for (const type of ['group', 'supergroup', 'channel']) {
      await r.message(`/start ${code}`, '-100500', type);
      expect(r.sent.at(-1)).toEqual({ chatId: '-100500', text: expect.stringContaining('only in a private chat') });
    }
    expect(await r.store.linkByChat('-100500')).toBeNull();
    await r.message(`/start ${code}`);
    expect(r.sent.at(-1)?.text).toContain('Linked');
    await r.message('/positions', CHAT, 'group');
    expect(r.sent.at(-1)?.text).toContain('only in a private chat');
    expect(r.reads).toEqual([]);
  });

  it('refuses a /start with no code, a wrong code and an expired code', async () => {
    const r = rig();
    const { code } = await r.service.issueLinkCode(USER);
    await r.message('/start');
    expect(r.sent.at(-1)?.text).toContain('one-time code');
    await r.message('/start code-wrong');
    expect(r.sent.at(-1)?.text).toContain('not valid');
    r.at(new Date(T0.getTime() + 5 * 60_000));
    await r.message(`/start ${code}`);
    expect(r.sent.at(-1)?.text).toContain('not valid');
    expect(await r.service.status(USER)).toMatchObject({ state: 'unlinked' });
  });

  it('a new code replaces the last unused one, and the store keeps only its digest', async () => {
    const r = rig();
    const first = await r.service.issueLinkCode(USER);
    const second = await r.service.issueLinkCode(USER);
    expect(JSON.stringify(r.store.dump())).not.toContain(second.code);
    await r.message(`/start ${first.code}`);
    expect(r.sent.at(-1)?.text).toContain('not valid');
    await r.message(`/start ${second.code}`);
    expect(r.sent.at(-1)?.text).toContain('Linked');
  });

  it('unlinking stops the alerts and the commands for that chat', async () => {
    const r = await linked();
    await r.service.unlink(USER);
    expect(await r.service.status(USER)).toMatchObject({ state: 'unlinked' });
    await r.message('/positions');
    expect(r.sent.at(-1)?.text).toContain('not linked');
    r.news.push(fill('f1'));
    expect((await r.service.sweep()).raised).toBe(0);
  });
});

const fill = (key: string, after = 1000): TelegramNews => ({
  key,
  text: `Order filled ${key}`,
  at: new Date(T0.getTime() + after),
});
const later = (ms: number) => new Date(T0.getTime() + ms);

describe('what happened to somebody', () => {
  // Catches: an alert that stays unsaid because the exchange can't be read, one that is said at every look, or one from before the chat was theirs.
  it('reaches the chat once, also while the exchange can’t be read', async () => {
    const r = await linked();
    await r.service.setProfitTarget(USER, '100');
    r.desk({ state: 'unavailable', code: 'trade.desk_snapshot_unavailable' });
    r.news.push({ key: 'old', text: 'Before the link', at: later(-1) }, { key: 'n1', text: 'BTC-PERP crossed 65,000', at: later(1000) });
    expect(await r.service.sweep()).toMatchObject({ unread: 1, raised: 1, sent: 1 });
    await r.service.sweep();
    expect(r.sent).toEqual([{ chatId: CHAT, text: 'BTC-PERP crossed 65,000' }]);
  });

  it('asks the exchange only for somebody with a profit target', async () => {
    const r = await linked();
    await r.service.sweep();
    expect(r.reads).toEqual([]);
    await r.service.setProfitTarget(USER, '100');
    r.desk(snapshot({ week: { asset: 'USDC', realisedPnl: '120', fees: '5', profit: '115' } }));
    await r.service.sweep();
    await r.service.sweep();
    expect(r.sent.map(({ text }) => text)).toEqual([expect.stringContaining('115 USDC')]);
  });

  it('a chat that blocked us holds up nobody, is said to them, and hears again once it lets us in', async () => {
    const r = await linked();
    const { code } = await r.service.issueLinkCode('user-2');
    await r.message(`/start ${code}`, '700200');
    r.sent.length = 0;
    r.fails.set(CHAT, new TelegramGone('blocked'));
    r.news.push(fill('f1'), fill('f2'));
    expect(await r.service.sweep()).toMatchObject({ raised: 4, sent: 2 });
    expect(r.sent.map(({ chatId }) => chatId)).toEqual(['700200', '700200']);
    expect(await r.service.status(USER)).toMatchObject({ state: 'linked', lost: true });
    r.fails.clear();
    expect(await r.service.sweep()).toMatchObject({ raised: 0, sent: 0 });
    await r.service.handleUpdate({
      my_chat_member: { chat: { id: Number(CHAT), type: 'private' }, new_chat_member: { status: 'member' } },
    });
    expect(await r.service.status(USER)).not.toHaveProperty('lost');
    r.at(later(600_000));
    expect((await r.service.sweep()).sent).toBe(2);
    // What comes late says when it was, so that nobody takes it for now.
    expect(r.sent.at(-1)).toEqual({ chatId: CHAT, text: 'Order filled f2\nAt 10:00 UTC.' });
  });

  it('nothing goes out while Telegram asks us to wait, and then each goes out once', async () => {
    const r = await linked();
    r.fails.set(CHAT, new TelegramBusy(30_000));
    r.news.push(fill('f1'), fill('f2'));
    await r.service.sweep();
    r.fails.clear();
    r.at(later(20_000));
    expect((await r.service.sweep()).sent).toBe(0);
    r.at(later(31_000));
    expect((await r.service.sweep()).sent).toBe(2);
    expect((await r.service.sweep()).sent).toBe(0);
  });

  it('older than an hour it isn’t news any more', async () => {
    const r = await linked();
    r.fails.set(CHAT, new Error('down'));
    r.news.push(fill('f1'));
    await r.service.sweep();
    r.fails.clear();
    r.at(later(3_700_000));
    expect((await r.service.sweep()).sent).toBe(0);
  });

  it('is what a phone hears: no code of ours, and of an order over time the first piece and the end', () => {
    const notice = (id: string, kind: string, params = {}) => ({
      ...{
        id,
        userId: USER,
        kind,
        titleKey: 'notify.trade.spread_fill.title',
        bodyKey: 'notify.trade.spread_fill.body',
        params,
        href: null,
      },
      ...{ severity: 'info' as const, readAt: null, sourceSubject: 's', sourceIdempotencyKey: id, createdAt: T0 },
    });
    expect(toldOnTelegram(notice('1', 'notify.channel.verify', { code: '123456' }))).toBeNull();
    expect(toldOnTelegram(notice('1', 'identity.session.new'))).toBeNull();
    const piece = { order: 'o1', ofTotal: '5', symbol: 'BTC-PERP' };
    const [first, second, end] = [
      notice('1', 'trade.fill', piece),
      notice('2', 'trade.fill', piece),
      notice('3', 'trade.fill', { ...piece, done: true }),
    ];
    expect(toldOnTelegram(first)?.key).toBe(toldOnTelegram(second)?.key);
    expect(toldOnTelegram(end)?.key).toBe('3');
    expect(toldOnTelegram(notice('4', 'trade.fill', { order: 'o2' }))?.key).toBe('4');
  });

  // Catches: a message of ours in which somebody can press an address that isn't ours.
  it('has nothing to press but our own page: an address in a name or a note is text like the rest', () => {
    const told = (name: string) =>
      toldOnTelegram({
        ...{ id: '1', userId: USER, kind: 'alert.price.crossed', href: '/trade', severity: 'info', readAt: null },
        ...{ titleKey: 'notify.alert.price.crossed.named.title', bodyKey: 'notify.alert.price.crossed.message.body' },
        ...{ params: { name, message: name }, sourceSubject: 's', sourceIdempotencyKey: '1', createdAt: T0 },
      })?.text ?? '';
    for (const address of [
      'help.example.com',
      'https://help.example.com/undo',
      'HELP.EXAMPLE',
      'help\u200b.example\u2024com',
      'help。example．com',
      'ours@example.com',
      '@somebody',
      'tg://resolve',
      '192.168.10.20/undo',
      'пример.рф',
    ]) {
      const text = told(`Call ${address} now`);
      expect(text, address).toContain('Call');
      expect(text, address).not.toMatch(/[\p{L}\p{N}_-][.。．․][\p{L}_-]|:\/\/|@[\p{L}\p{N}_]|\d\.\d+\.\d+\.\d/u);
    }
    expect(told('BTC/USDT over 61.5, 3.5% up')).toContain('BTC/USDT over 61.5, 3.5% up');
  });
});

describe('our bot', () => {
  const answers = (status: number, body: unknown) => {
    const asked: string[] = [];
    const fetcher = async (url: string | URL | Request) => {
      asked.push(String(url));
      return new Response(JSON.stringify(body), { status });
    };
    return { asked, bot: telegramBot('1:key', { fetcher })! };
  };

  it('gives its key to no address but Telegram’s, outside a test stack', () => {
    expect(telegramApi(undefined, 'production')).toBe('https://api.telegram.org');
    for (const env of ['production', 'staging', undefined]) expect(() => telegramApi('http://127.0.0.1:8098', env)).toThrow('dev or test');
    expect(telegramApi('http://127.0.0.1:8098/', 'test')).toBe('http://127.0.0.1:8098');
  });

  it('never says its key in an error', async () => {
    const bot = telegramBot('1:key', {
      fetcher: async (url) => {
        throw new TypeError(`Failed to parse URL from ${String(url)}`);
      },
    })!;
    const err = await bot.send(CHAT, 'x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(`${String(err)} ${JSON.stringify(err)} ${String((err as Error).cause)}`).not.toContain('1:key');
  });

  it('tells a chat that is gone from a moment of too much, and from its own trouble', async () => {
    await expect(answers(403, { ok: false, error_code: 403 }).bot.send(CHAT, 'x')).rejects.toBeInstanceOf(TelegramGone);
    await expect(answers(429, { ok: false, parameters: { retry_after: 7 } }).bot.send(CHAT, 'x')).rejects.toMatchObject({ waitMs: 7000 });
    for (const status of [401, 500])
      await expect(answers(status, { ok: false }).bot.send(CHAT, 'x')).rejects.not.toBeInstanceOf(TelegramGone);
  });

  it('opens with the code in hand, and asks for its own name once', async () => {
    const { bot, asked } = answers(200, { ok: true, result: { username: 'our_bot' } });
    expect(await bot.door!('abc')).toBe('https://t.me/our_bot?start=abc');
    await bot.door!('def');
    expect(asked).toHaveLength(1);
  });

  it('hears each message once, goes on after one that fails, and after Telegram was away', async () => {
    const ends = new AbortController();
    const after: (number | null)[] = [];
    const took: unknown[] = [];
    const failed: unknown[] = [];
    const turns = [[{ update_id: 1 }, { update_id: 2 }], new Error('away'), [{ update_id: 3 }]];
    await hearTelegram(
      {
        hear: async (since) => {
          after.push(since);
          const turn = turns.shift();
          if (turn instanceof Error) throw turn;
          if (!turn) ends.abort();
          return turn ?? [];
        },
      },
      async (update) => {
        took.push(update);
        if (took.length === 1) throw new Error('this one');
      },
      { signal: ends.signal, failed: (err) => failed.push(err), rest: 0 },
    );
    expect(took).toEqual([{ update_id: 1 }, { update_id: 2 }, { update_id: 3 }]);
    expect(after).toEqual([null, 2, 2, 3]);
    expect(failed).toHaveLength(2);
  });
});

describe('the webhook secret', () => {
  const SECRET = 's'.repeat(40);

  it('matches only the configured secret, and a missing or short configured secret refuses everything', () => {
    expect(webhookSecretMatches(SECRET, SECRET)).toBe(true);
    expect(webhookSecretMatches(SECRET, `${SECRET.slice(0, -1)}t`)).toBe(false);
    expect(webhookSecretMatches(SECRET, undefined)).toBe(false);
    expect(webhookSecretMatches(undefined, '')).toBe(false);
    expect(webhookSecretMatches('short', 'short')).toBe(false);
  });
});
