import { randomInt } from 'node:crypto';
import { z } from 'zod';

/** Telegram's Bot API as far as our doorman uses it, after its documentation. Error texts are made up: the documentation names none. */

const memberSchema = z.object({
  status: z.enum(['creator', 'administrator', 'member', 'left', 'kicked']),
  /** Real unix seconds, 0 for ever. */
  until: z.number().optional(),
  can_invite_users: z.boolean().optional(),
  can_restrict_members: z.boolean().optional(),
});
type Member = z.infer<typeof memberSchema>;
const faultSchema = z.enum(['slow', 'wait', 'lost']);
export type Fault = z.infer<typeof faultSchema>;
const chatSchema = z.object({
  id: z.number(),
  type: z.enum(['supergroup', 'channel']),
  title: z.string(),
  members: z.record(z.string(), memberSchema),
  asking: z.array(z.number()),
  /** What goes wrong when the doorman does something here. */
  fault: faultSchema.nullable(),
});
export type Chat = z.infer<typeof chatSchema>;
const userSchema = z.object({ id: z.number(), username: z.string() });
export type User = z.infer<typeof userSchema>;

export const keptTelegram = z.object({
  chats: z.array(chatSchema),
  links: z.array(z.object({ link: z.string(), chat: z.number() })),
  started: z.array(z.number()),
  messages: z.array(z.object({ to: z.number(), text: z.string() })),
  updates: z.array(z.record(z.string(), z.unknown())),
  nextUpdate: z.number(),
  users: z.array(userSchema),
  nextId: z.number(),
});
export type KeptTelegram = z.infer<typeof keptTelegram>;

/** What the doorman hears back. */
export interface Answer {
  readonly status: number;
  readonly body: unknown;
}
class No extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
/** The work is done, and whoever asked never hears it. */
export class LostAnswer extends Error {}

const numberOf = (value: unknown): number => {
  if (typeof value !== 'number') throw new No(400, 'a number is missing');
  return value;
};
const MOST_MESSAGES = 5_000;
const SLOW_MS = 6_000;
const right = { invite: 'can_invite_users', restrict: 'can_restrict_members' } as const;

export class PretendTelegram {
  readonly bot = { id: 7_000_001, first_name: 'Doorman', username: 'the_doorman_bot' };
  private poller: (() => void) | null = null;
  private wake: (() => void) | null = null;
  private constructor(
    private readonly base: string,
    private readonly kept: KeptTelegram,
  ) {}

  static begin(base: string, kept?: KeptTelegram): PretendTelegram {
    return new PretendTelegram(
      base,
      kept ?? {
        chats: [],
        links: [],
        started: [],
        messages: [],
        updates: [],
        nextUpdate: randomInt(1_000, 9_000),
        users: [],
        nextId: 1_000,
      },
    );
  }
  keep = (): KeptTelegram => this.kept;

  // ------------------------------------------------------------ what people do

  user(username: string): User {
    const user = { id: this.kept.nextId++, username };
    this.kept.users.push(user);
    return user;
  }
  nameOf(id: number): string {
    return id === this.bot.id ? `@${this.bot.username}` : `@${this.kept.users.find((u) => u.id === id)?.username ?? 'somebody'}`;
  }
  /** Somebody opens a group of their own. The doorman isn't in it yet. */
  group(title: string, owner: User, type: Chat['type'] = 'supergroup'): Chat {
    const chat: Chat = {
      id: -1_000_000_000_000 - this.kept.nextId++,
      type,
      title,
      members: { [owner.id]: { status: 'creator' } },
      asking: [],
      fault: null,
    };
    this.kept.chats.push(chat);
    return chat;
  }
  /** Presses Start in the bot, with the code of the link. */
  start(who: User, code: string): void {
    if (!this.kept.started.includes(who.id)) this.kept.started.push(who.id);
    this.push({ message: { text: `/start ${code}`, from: this.personOf(who), chat: { id: who.id, type: 'private' } } });
  }
  /** Lets the bot into a group as an admin. A group is told the code of the link, a channel can't be. */
  letBotIn(who: User, chat: Chat, code: string | null, rights = true): void {
    chat.members[this.bot.id] = { status: 'administrator', can_invite_users: rights, can_restrict_members: rights };
    this.push({ my_chat_member: { chat: this.shortOf(chat), from: this.personOf(who) } });
    if (code !== null && chat.type === 'supergroup')
      this.push({ message: { text: `/start@${this.bot.username} ${code}`, from: this.personOf(who), chat: this.shortOf(chat) } });
  }
  removeBot(who: User, chat: Chat): void {
    chat.members[this.bot.id] = { status: 'left' };
    this.push({ my_chat_member: { chat: this.shortOf(chat), from: this.personOf(who) } });
  }
  chatOfLink(link: string): Chat | undefined {
    const found = this.kept.links.find((l) => l.link === link);
    return this.kept.chats.find((c) => c.id === found?.chat);
  }
  chatById = (id: number): Chat | undefined => this.kept.chats.find((c) => c.id === id);
  /** Opens the way in and asks to join. */
  ask(who: User, chat: Chat): void {
    if (this.isIn(chat, who.id) || this.memberOf(chat, who.id).status === 'kicked') return;
    if (!chat.asking.includes(who.id)) chat.asking.push(who.id);
    if (this.can(chat, right.invite)) this.push({ chat_join_request: { chat: this.shortOf(chat), from: this.personOf(who) } });
  }
  leave(who: User, chat: Chat): void {
    if (!this.isIn(chat, who.id) || this.memberOf(chat, who.id).status === 'creator') return;
    chat.members[who.id] = { status: 'left' };
    this.told(chat, who.id);
  }
  /** Somebody who runs the group does it themselves, without the doorman. */
  byHand(who: User, chat: Chat, status: Member['status']): void {
    chat.members[who.id] = { status, ...(status === 'kicked' ? { until: 0 } : {}) };
    this.told(chat, who.id);
  }
  break(chat: Chat, fault: Fault | null): void {
    chat.fault = fault;
  }
  isIn(chat: Chat, id: number): boolean {
    return ['creator', 'administrator', 'member'].includes(this.memberOf(chat, id).status);
  }
  isBotIn = (chat: Chat): boolean => this.memberOf(chat, this.bot.id).status === 'administrator';
  toldTo = (id: number): string[] => this.kept.messages.filter((m) => m.to === id).map((m) => m.text);

  // ------------------------------------------------------------ the Bot API

  async answer(method: string, p: Record<string, unknown>): Promise<Answer> {
    const chat = typeof p.chat_id === 'number' ? this.chatById(p.chat_id) : undefined;
    if (chat?.fault === 'wait')
      return { status: 429, body: { ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 3 } } };
    // oxlint-disable-next-line garden/no-real-clock-wait-in-tests -- the stand-in is as slow, or holds the line as long, as the real one
    if (chat?.fault === 'slow') await new Promise((done) => setTimeout(done, SLOW_MS));
    try {
      const result = await this.method(method, p, chat);
      if (chat?.fault === 'lost') throw new LostAnswer();
      return { status: 200, body: { ok: true, result } };
    } catch (err) {
      if (!(err instanceof No)) throw err;
      return { status: err.status, body: { ok: false, error_code: err.status, description: err.message } };
    }
  }

  private async method(name: string, p: Record<string, unknown>, chat: Chat | undefined): Promise<unknown> {
    if (name === 'getMe') return { ...this.bot, is_bot: true };
    if (name === 'getUpdates') return this.getUpdates(p);
    if (name === 'sendMessage') return this.sendMessage(p);
    if (!chat || !this.isBotIn(chat)) throw new No(chat ? 403 : 400, 'the bot is not in this chat');
    if (name === 'getChat') return { id: chat.id, type: chat.type, title: chat.title };
    if (name === 'createChatInviteLink') {
      this.needs(chat, right.invite);
      const link = `${this.base}/+way${(this.kept.nextId++).toString(36)}${randomInt(1e9).toString(36)}`;
      this.kept.links.push({ link, chat: chat.id });
      return { invite_link: link };
    }
    const user = numberOf(p.user_id);
    if (name === 'getChatMember') {
      if (chat.members[user] === undefined) throw new No(400, 'participant unknown');
      const m = this.memberOf(chat, user);
      return { ...m, user: { id: user }, ...(m.until === undefined ? {} : { until_date: m.until }) };
    }
    if (name === 'approveChatJoinRequest') {
      this.needs(chat, right.invite);
      if (!chat.asking.includes(user)) throw new No(400, 'nobody asked');
      chat.asking = chat.asking.filter((id) => id !== user);
      chat.members[user] = { status: 'member' };
      this.told(chat, user);
      return true;
    }
    this.needs(chat, right.restrict);
    const m = this.memberOf(chat, user);
    if (name === 'banChatMember') {
      if (m.status === 'creator' || m.status === 'administrator') throw new No(400, 'cannot remove an admin');
      const until = typeof p.until_date === 'number' ? p.until_date : 0;
      const away = until - Date.now() / 1000;
      chat.asking = chat.asking.filter((id) => id !== user);
      // As documented: less than 30 seconds or more than 366 days is for ever.
      chat.members[user] = { status: 'kicked', until: away < 30 || away > 366 * 86_400 ? 0 : until };
      this.told(chat, user);
      return true;
    }
    if (name === 'unbanChatMember') {
      // Without `only_if_banned` this also throws out somebody who is in.
      if (m.status === 'kicked' || p.only_if_banned !== true) chat.members[user] = { status: 'left' };
      return true;
    }
    throw new No(404, `no such method: ${name}`);
  }

  private sendMessage(p: Record<string, unknown>): unknown {
    const to = numberOf(p.chat_id);
    if (typeof p.text !== 'string' || p.text.length < 1 || p.text.length > 4096) throw new No(400, 'the text is empty or too long');
    // Who asked to join can be written to without having pressed Start.
    if (!this.kept.started.includes(to) && !this.kept.chats.some((c) => c.asking.includes(to)))
      throw new No(403, 'the bot cannot write first');
    this.kept.messages.push({ to, text: p.text });
    if (this.kept.messages.length > MOST_MESSAGES) this.kept.messages.splice(0, 500);
    return { message_id: this.kept.messages.length };
  }

  private async getUpdates(p: Record<string, unknown>): Promise<unknown> {
    // A second one ends the first, as two copies of one bot would.
    this.poller?.();
    const { offset, timeout } = p;
    if (typeof offset === 'number') this.kept.updates = this.kept.updates.filter((u) => Number(u.update_id) >= offset);
    const due = () => this.kept.updates.slice(0, 100);
    if (due().length === 0 && typeof timeout === 'number' && timeout > 0) {
      let ended = false;
      // oxlint-disable-next-line garden/no-real-clock-wait-in-tests -- the stand-in is as slow, or holds the line as long, as the real one
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, timeout * 1000);
        const go = () => {
          clearTimeout(timer);
          resolve();
        };
        this.wake = go;
        this.poller = () => {
          ended = true;
          go();
        };
      });
      if (ended) throw new No(409, 'another copy of this bot is asking for updates');
      [this.poller, this.wake] = [null, null];
    }
    return due();
  }

  private readonly personOf = (u: User) => ({ id: u.id, username: u.username, first_name: u.username });
  private readonly shortOf = (c: Chat) => ({ id: c.id, type: c.type, title: c.title });
  private push(update: Record<string, unknown>): void {
    this.kept.updates.push({ update_id: this.kept.nextUpdate++, ...update });
    this.wake?.();
  }
  private memberOf(chat: Chat, id: number): Member {
    const m = chat.members[id] ?? { status: 'left' };
    // A ban that is over leaves somebody outside, free to come back.
    if (m.status === 'kicked' && m.until !== undefined && m.until > 0 && m.until <= Date.now() / 1000) {
      chat.members[id] = { status: 'left' };
      return { status: 'left' };
    }
    return m;
  }
  private can(chat: Chat, what: 'can_invite_users' | 'can_restrict_members'): boolean {
    const m = this.memberOf(chat, this.bot.id);
    return m.status === 'administrator' && m[what] === true;
  }
  private needs(chat: Chat, what: 'can_invite_users' | 'can_restrict_members'): void {
    if (!this.can(chat, what)) throw new No(400, 'not enough rights');
  }
  private told(chat: Chat, user: number): void {
    if (this.isBotIn(chat))
      this.push({
        chat_member: { chat: this.shortOf(chat), new_chat_member: { status: this.memberOf(chat, user).status, user: { id: user } } },
      });
  }
}
