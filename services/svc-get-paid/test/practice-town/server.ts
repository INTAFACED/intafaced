import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import type { PracticeChat } from '@intafaced/get-paid-contract';
import { until } from '@intafaced/feature-test-kit';
import { z } from 'zod';
import { keptDiscord, PretendDiscord, type Guild, type Person } from './discord.js';
import { linkIn, People } from './people.js';
import { keptTelegram, LostAnswer, PretendTelegram, type Chat, type User } from './telegram.js';

/**
 * The town in which people practise getting paid: chats like Telegram and Discord with a doorman in them, and made-up people who buy. It is a program of its own on
 * this machine, and the service talks to it as it would to the real chat, by the same calls. Another address and another key, and it is the real one.
 * tooling/beta/beta-rooms.mjs runs it beside the service. It says READY with the moment it first began.
 *
 *   TOWN_PORT      where it listens, on this machine only
 *   TOWN_SERVICE   where the service is, so that the made-up people can open its links
 *   TOWN_KEEP      the file that holds it all. Unreadable, it is set aside, and another town begins
 */
const setting = (name: string): string => process.env[name]?.trim() ?? '';
const [port, service, file] = [Number(setting('TOWN_PORT')), setting('TOWN_SERVICE'), setting('TOWN_KEEP')];
if (!Number.isInteger(port) || port <= 0 || service === '' || file === '')
  throw new Error('TOWN_PORT, TOWN_SERVICE and TOWN_KEEP have to be set');
const here = `http://127.0.0.1:${port}`;

const keptSchema = z.object({
  epoch: z.string(),
  telegram: keptTelegram,
  accounts: z.array(z.tuple([z.string(), z.number()])),
  /** Not in what was kept before there was one. */
  discord: keptDiscord.optional(),
  inDiscord: z.array(z.tuple([z.string(), z.string()])).default([]),
});
function kept(): z.infer<typeof keptSchema> | null {
  if (!existsSync(file)) return null;
  try {
    return keptSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    renameSync(file, `${file}.unreadable-${Date.now()}`);
    return null;
  }
}
const before = kept();
const epoch = before?.epoch ?? String(Date.now());
const telegram = PretendTelegram.begin(`${here}/telegram`, before?.telegram);
const discord = PretendDiscord.begin(`${here}/discord`, before?.discord);
/** Which person of each chat a browser is. */
const accounts = new Map(before?.accounts ?? []);
const inDiscord = new Map(before?.inDiscord ?? []);
const people = new People(service, { telegram, discord }, (words) => console.error(words));

let last = '';
function keep(): void {
  const now = JSON.stringify({
    epoch,
    telegram: telegram.keep(),
    accounts: [...accounts],
    discord: discord.keep(),
    inDiscord: [...inDiscord],
  });
  if (now === last) return;
  writeFileSync(`${file}.new`, now, { mode: 0o600 });
  chmodSync(`${file}.new`, 0o600);
  renameSync(`${file}.new`, file);
  last = now;
}

const chatAsk = z.object({ door: z.string(), account: z.string(), do: z.string() });
const peopleAsk = z.object({ code: z.string(), count: z.number().int().min(1).max(10) });

function meOf(account: string): User {
  const known = telegram.keep().users.find((u) => u.id === accounts.get(account));
  if (known) return known;
  const user = telegram.user(`guest_${telegram.keep().users.length + 1}`);
  accounts.set(account, user.id);
  return user;
}
/** A browser opens a door. Null: it leads nowhere. */
async function visit(ask: z.infer<typeof chatAsk>): Promise<PracticeChat | null> {
  const { door, account, do: what } = ask;
  if (door.startsWith(`${here}/discord/`) && URL.canParse(door)) return visitDiscord(ask);
  if (!door.startsWith(`${here}/telegram/`) || !URL.canParse(door)) return null;
  const me = meOf(account);
  const { searchParams } = new URL(door);
  const [bring, start] = [searchParams.get('startgroup'), searchParams.get('start')];
  const mine = telegram.keep().chats.find((c) => c.members[me.id]?.status === 'creator');
  if (what === 'open' && bring !== null) {
    const chat = mine && !telegram.isBotIn(mine) ? mine : telegram.group('My trading group', me);
    telegram.start(me, bring);
    telegram.letBotIn(me, chat, bring);
  } else if (what === 'open_channel' && start !== null) {
    telegram.start(me, start);
    // The doorman has to have heard who they are before it is let in.
    await answered(me, telegram.toldTo(me.id).length);
    telegram.letBotIn(me, telegram.group('My trading channel', me, 'channel'), null);
  } else if (what === 'open' && start !== null) telegram.start(me, start);
  if (what === 'open' || what === 'open_channel') await answered(me, telegram.toldTo(me.id).length);

  const words = telegram.toldTo(me.id);
  const link = linkIn(words);
  const chat: Chat | undefined =
    (bring !== null || what === 'open_channel'
      ? telegram.keep().chats.findLast((c) => c.members[me.id]?.status === 'creator')
      : undefined) ??
    telegram.chatOfLink(door) ??
    (link === null ? undefined : telegram.chatOfLink(link)) ??
    mine;
  if (chat) act(what, chat, me);
  return {
    chat: 'telegram',
    title: chat?.title ?? 'Group bot',
    people: chat ? peopleOf(chat, me) : [],
    said: words.slice(-6).map((text) => ({ from: `@${telegram.bot.username}`, words: text })),
    faults: {
      slow: chat?.fault === 'slow',
      wait: chat?.fault === 'wait',
      lost: chat?.fault === 'lost',
      noRights: chat !== undefined && !telegram.isBotIn(chat),
    },
    back: null,
  };
}
/** Which server a door leads to is known only to the service, so somebody sees the one they came into last. */
function visitDiscord({ door, account, do: what }: z.infer<typeof chatAsk>): PracticeChat | null {
  const known = discord.keep().people.find((p) => p.id === inDiscord.get(account));
  const me: Person = known ?? discord.person(`guest_${discord.keep().people.length + 1}`);
  if (!known) inDiscord.set(account, me.id);
  const yes = what === 'open' ? discord.sayYes(me, door) : null;
  if (what === 'open' && yes === null) return null;
  const leads = new URL(door).searchParams.get('scope')?.split(' ').includes('bot') ?? false;
  const server: Guild | undefined = leads
    ? discord.ownedBy(me)
    : discord.keep().guilds.findLast((g) => g.members[me.id] !== undefined && g.owner_id !== me.id);
  if (what === 'join') {
    // By an invitation of anybody's, into the one they were in before.
    const before = discord.keep().guilds.findLast((g) => g.joined[me.id] !== undefined && g.members[me.id] === undefined);
    if (before) discord.comeIn(before, me.id);
  }
  if (server) {
    if (what === 'leave') discord.leave(me, server);
    if (server.owner_id === me.id) {
      if (what === 'remove_doorman') discord.removeBot(server);
      if (what === 'slow' || what === 'wait' || what === 'lost') discord.break(server, what);
      if (what === 'well') discord.break(server, null);
    }
  }
  const rooms = server?.rooms.find((r) => r.name === 'members')?.sees ?? [];
  const isOf = (id: string) =>
    id === server?.owner_id
      ? 'owner'
      : id === discord.bot.id
        ? 'doorman'
        : server?.members[id]?.some((r) => rooms.includes(r))
          ? 'member'
          : 'out';
  return {
    chat: 'discord',
    title: server?.name ?? 'Discord',
    people: Object.keys(server?.members ?? {}).map((id) => ({ name: discord.nameOf(id), is: isOf(id), me: id === me.id })),
    said: discord
      .toldTo(me.id)
      .slice(-6)
      .map((words) => ({ from: discord.bot.username, words })),
    faults: {
      slow: server?.fault === 'slow',
      wait: server?.fault === 'wait',
      lost: server?.fault === 'lost',
      noRights: server !== undefined && !discord.isBotIn(server),
    },
    back: yes === null ? null : { chat: 'discord', code: yes.code, state: yes.state },
  };
}
/** The doorman answers in its own time. Nobody waits long for it. */
async function answered(me: User, had: number): Promise<void> {
  await until('the doorman to answer', () => telegram.toldTo(me.id).length, { good: (now) => now > had, seconds: 3, everyMs: 100 }).catch(
    () => 0,
  );
}
function act(what: string, chat: Chat, me: User): void {
  if (what === 'join') telegram.ask(me, chat);
  if (what === 'leave') telegram.leave(me, chat);
  // What goes wrong in a group is up to whoever runs it.
  if (chat.members[me.id]?.status !== 'creator') return;
  if (what === 'remove_doorman') telegram.removeBot(me, chat);
  if (what === 'let_doorman_back') telegram.letBotIn(me, chat, null);
  if (what === 'slow' || what === 'wait' || what === 'lost') telegram.break(chat, what);
  if (what === 'well') telegram.break(chat, null);
}
function peopleOf(chat: Chat, me: User): PracticeChat['people'] {
  const is = { creator: 'owner', administrator: 'doorman', member: 'member', left: 'out', kicked: 'out' } as const;
  const inside = Object.entries(chat.members).map(([id, m]) => ({
    name: telegram.nameOf(Number(id)),
    is: is[m.status],
    me: Number(id) === me.id,
  }));
  const asking = chat.asking.map((id) => ({ name: telegram.nameOf(id), is: 'asking' as const, me: id === me.id }));
  return [...inside, ...asking];
}

async function bodyOf(req: IncomingMessage): Promise<unknown> {
  const isForm = req.headers['content-type'] === 'application/x-www-form-urlencoded';
  let text = '';
  for await (const part of req) {
    text += String(part);
    if (text.length > 64_000) throw new Error('too long');
  }
  return text === '' ? {} : isForm ? Object.fromEntries(new URLSearchParams(text)) : JSON.parse(text);
}
const record = z.record(z.string(), z.unknown());

const server = createServer((req, res) => {
  const say = (status: number, body: unknown) =>
    void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  void (async () => {
    const path = new URL(req.url ?? '/', here).pathname;
    if (path === '/ready') return say(200, { status: 'ok', epoch });
    const [, method] = /^\/telegram\/bot[^/]+\/(\w+)$/.exec(path) ?? [];
    if (method !== undefined) {
      const { status, body, afterMs = 0 } = await telegram.answer(method, record.parse(await bodyOf(req)));
      return void setTimeout(() => say(status, body), afterMs);
    }
    if (path.startsWith('/discord/api/')) {
      const {
        status,
        body,
        afterMs = 0,
      } = await discord.answer({
        method: req.method ?? 'GET',
        path: path.slice('/discord/api'.length),
        authorization: req.headers.authorization ?? '',
        body: record.parse(await bodyOf(req)),
      });
      return void setTimeout(() => say(status, body), afterMs);
    }
    if (path === '/town/people') {
      const { code, count } = peopleAsk.parse(await bodyOf(req));
      people.come(code, count);
      return say(200, {});
    }
    if (path === '/town/chat') {
      const chat = await visit(chatAsk.parse(await bodyOf(req)));
      return chat === null ? say(404, {}) : say(200, chat);
    }
    return say(404, {});
  })().catch((err: unknown) => {
    if (err instanceof LostAnswer) return void res.destroy();
    console.error(String(err).slice(0, 300));
    if (!res.headersSent) say(500, {});
  });
});
await new Promise<void>((ready) => server.listen(port, '127.0.0.1', ready));
keep();
const keeps = setInterval(keep, 1_000);
const stop = () => {
  clearInterval(keeps);
  keep();
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
process.stdout.write(`READY ${JSON.stringify({ epoch })}\n`);
