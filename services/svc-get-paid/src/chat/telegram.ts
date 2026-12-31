import { fieldOf } from '@intafaced/feature-kit';
import { z } from 'zod';
import { Busy, ChatNo, type ChatAdapter, type Heard, type Place, type Where } from './types.js';

/** Telegram lifts a ban of 30 seconds to 366 days by itself. Shorter and longer ones it keeps for ever. */
const BAN_SECONDS = 60;
const user = z.object({
  id: z.number(),
  username: z.string().optional(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
});
const chat = z.object({ id: z.number(), type: z.string().optional(), title: z.string().optional() });
const member = z.object({
  status: z.string(),
  is_member: z.boolean().optional(),
  can_invite_users: z.boolean().optional(),
  can_restrict_members: z.boolean().optional(),
});
const update = z.object({
  update_id: z.number(),
  message: z.object({ text: z.string().optional(), from: user.optional(), sender_chat: chat.optional(), chat }).optional(),
  chat_join_request: z.object({ chat, from: user }).optional(),
  chat_member: z.object({ chat, new_chat_member: z.object({ user }) }).optional(),
  my_chat_member: z.object({ chat, from: user }).optional(),
});
const nameOf = (u: z.infer<typeof user>): string =>
  u.username ? `@${u.username}` : [u.first_name, u.last_name].filter(Boolean).join(' ') || `Telegram ${u.id}`;
const placeOf = (c: z.infer<typeof chat>) => ({ id: String(c.id), title: c.title ?? 'A group' });

/**
 * Our doorman in Telegram, as its Bot API is written down. It names no price and carries no link to a payment: Telegram wants digital things that a bot
 * sells to be paid with its own Stars, so everything about money is said in the app. Its documentation names no error texts, so nothing here rests on one.
 */
export class Telegram implements ChatAdapter {
  private bot: { id: number; username: string } | null = null;
  constructor(private readonly at: { readonly api: string; readonly link: string; readonly token: string }) {}

  private async call<T>(
    method: string,
    params: object,
    { output, ms = 8_000, signal }: { output: z.ZodType<T>; ms?: number; signal?: AbortSignal },
  ): Promise<T> {
    const over = AbortSignal.timeout(ms);
    const answer = await fetch(`${this.at.api.replace(/\/$/, '')}/bot${this.at.token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(params),
      signal: signal ? AbortSignal.any([signal, over]) : over,
    }).catch(() => {
      // The address has the bot's key in it, and an error of `fetch` can name the address.
      throw new Error('Telegram did not answer');
    });
    const body: unknown = await answer.json().catch(() => null);
    if (fieldOf(body, 'ok') === true) return output.parse(fieldOf(body, 'result'));
    const wait = fieldOf(fieldOf(body, 'parameters'), 'retry_after');
    if (typeof wait === 'number' || answer.status === 429) throw new Busy(typeof wait === 'number' ? wait * 1000 : 5_000);
    if (answer.status === 400 || answer.status === 403)
      throw new ChatNo(`Telegram: ${String(fieldOf(body, 'description') ?? answer.status)}`);
    throw new Error(`Telegram answered ${answer.status}`);
  }
  /** Who we are there, as Telegram itself says. */
  private async us(): Promise<{ id: number; username: string }> {
    this.bot ??= await this.call('getMe', {}, { output: z.object({ id: z.number(), username: z.string() }) });
    return this.bot;
  }
  async door(code: string): Promise<string> {
    return `${this.at.link}/${(await this.us()).username}?start=${code}`;
  }
  /** A group gets our code by itself. A channel can't be told one, so there the leader opens the doorman with it first. */
  async bringDoor(code: string): Promise<string> {
    return `${this.at.link}/${(await this.us()).username}?startgroup=${code}&admin=invite_users+restrict_members`;
  }
  private member(place: Place, account: string) {
    return this.call('getChatMember', { chat_id: Number(place.id), user_id: Number(account) }, { output: member });
  }
  async look(place: Place, account: string): Promise<Where> {
    let m: z.infer<typeof member>;
    try {
      m = await this.member(place, account);
    } catch (err) {
      if (!(err instanceof ChatNo)) throw err;
      // Somebody who never was there, or a group that we can't see any more? If we can see ourselves, it is the first.
      const trouble = await this.rights(place);
      if (trouble !== null) throw new ChatNo(trouble);
      return 'out';
    }
    if (m.status === 'creator' || m.status === 'administrator') return 'admin';
    if (m.status === 'member' || (m.status === 'restricted' && m.is_member === true)) return 'in';
    return m.status === 'kicked' ? 'banned' : 'out';
  }
  /** Works only for somebody who has asked. If they didn't, Telegram says no and nothing has changed. */
  async letIn(place: Place, account: string): Promise<void> {
    await this.call('approveChatJoinRequest', { chat_id: Number(place.id), user_id: Number(account) }, { output: z.unknown() }).catch(
      (err: unknown) => {
        if (!(err instanceof ChatNo)) throw err;
      },
    );
  }
  async takeOut(place: Place, account: string): Promise<void> {
    // Real time and not the network's: Telegram compares it with its own clock.
    const until = Math.floor(Date.now() / 1000) + BAN_SECONDS;
    await this.call('banChatMember', { chat_id: Number(place.id), user_id: Number(account), until_date: until }, { output: z.unknown() });
    // Out, and free to come back at once when they pay again.
    await this.call(
      'unbanChatMember',
      { chat_id: Number(place.id), user_id: Number(account), only_if_banned: true },
      { output: z.unknown() },
    );
  }
  async link(place: Place): Promise<string> {
    const made = await this.call(
      'createChatInviteLink',
      { chat_id: Number(place.id), name: 'Members', creates_join_request: true },
      { output: z.object({ invite_link: z.string() }) },
    );
    return made.invite_link;
  }
  async tell(account: string, words: string): Promise<void> {
    await this.call(
      'sendMessage',
      { chat_id: Number(account), text: words, link_preview_options: { is_disabled: true } },
      { output: z.unknown() },
    ).catch((err: unknown) => {
      // They have blocked the doorman. What they need to know stands in the app too.
      if (!(err instanceof ChatNo)) throw err;
    });
  }
  async check(place: Place): Promise<string | null> {
    const trouble = await this.rights(place);
    if (trouble !== null) return trouble;
    const { username } = await this.call(
      'getChat',
      { chat_id: Number(place.id) },
      { output: z.object({ username: z.string().optional() }) },
    );
    return username === undefined ? null : 'This group is public, so anybody can join without paying. Make it private in its settings.';
  }
  private async rights(place: Place): Promise<string | null> {
    const { id } = await this.us();
    let me: z.infer<typeof member>;
    try {
      me = await this.member(place, String(id));
    } catch (err) {
      if (err instanceof ChatNo) return 'The doorman isn’t in the group any more. Add it again.';
      throw err;
    }
    if (me.status !== 'administrator') return 'The doorman isn’t an admin of the group. Make it one, with the rights to invite and to ban.';
    const missing = [...(me.can_invite_users ? [] : ['“Invite users”']), ...(me.can_restrict_members ? [] : ['“Ban users”'])];
    return missing.length === 0 ? null : `The doorman is missing the right ${missing.join(' and ')}. Turn it on in the group’s admin list.`;
  }
  async hear(after: number | null, seconds: number, signal: AbortSignal): Promise<readonly Heard[]> {
    const all = await this.call(
      'getUpdates',
      {
        ...(after === null ? {} : { offset: after + 1 }),
        timeout: seconds,
        allowed_updates: ['message', 'chat_join_request', 'chat_member', 'my_chat_member'],
      },
      { output: z.array(z.unknown()), ms: seconds * 1000 + 10_000, signal },
    );
    return all.map((one): Heard => {
      const { success, data: u } = update.safeParse(one);
      if (!success) return { is: 'other', at: Number(fieldOf(one, 'update_id')) };
      const at = u.update_id;
      if (u.chat_join_request)
        return {
          is: 'asks',
          at,
          account: String(u.chat_join_request.from.id),
          name: nameOf(u.chat_join_request.from),
          place: String(u.chat_join_request.chat.id),
        };
      if (u.chat_member)
        return { is: 'moved', at, account: String(u.chat_member.new_chat_member.user.id), place: String(u.chat_member.chat.id) };
      if (u.my_chat_member && u.my_chat_member.chat.type !== 'private')
        return { is: 'ours', at, by: String(u.my_chat_member.from.id), place: placeOf(u.my_chat_member.chat) };
      const code = /^\/start(?:@\w+)? ([A-Za-z0-9_-]+)$/.exec(u.message?.text ?? '')?.[1];
      // A message in the name of a group or a channel says nothing about who wrote it.
      if (code !== undefined && u.message?.from && u.message.sender_chat === undefined)
        return {
          is: 'code',
          at,
          code,
          account: String(u.message.from.id),
          name: nameOf(u.message.from),
          place: u.message.chat.type === 'private' ? null : placeOf(u.message.chat),
        };
      return { is: 'other', at };
    });
  }
}
