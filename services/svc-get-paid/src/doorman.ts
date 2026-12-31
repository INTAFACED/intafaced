import { setTimeout as sleep } from 'node:timers/promises';
import { messageOf, Refusal } from '@intafaced/feature-kit';
import type { Arrived, Chat } from '@intafaced/get-paid-contract';
import type { App } from './app.js';
import { nowOf, staleSeconds } from './app.js';
import { transact } from './db.js';
import { inChat, takeFree } from './free.js';
import { oneAtATime } from './purse.js';
import { Busy, ChatNo, type Arrival, type ChatAdapter, type Heard, type Place, type Where } from './chat/types.js';
import type { SeatIs } from './judge.js';
import { isSold, isTrial, isUnsigned, verdictOn, wholes, type GroupRow, type MemberRow, type Whole } from './rows.js';
import { mayStillLand, settle } from './settle.js';

/** "8 January", by the network's clock. */
const dayOf = (at: bigint): string =>
  new Date(Number(at) * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
/** Whoever comes to the door is seen to in this round. Everybody else in turn, so a group of thousands is walked through without a pause. */
const A_ROUND = 100;
const HEAR_SECONDS = 20;

/**
 * Stands at the doors of the groups. It lets in whoever the judge says may be in, and takes out whoever may not. It keeps nothing in mind: where somebody
 * stands is asked of the chat itself, so whatever was missed, lost or done by hand is put right in a later round.
 *
 * It never takes out somebody while the network can't be seen, and never whoever runs the group.
 */
export class Doorman {
  private readonly over = new AbortController();
  private readonly work: Promise<void>[] = [];
  /** Whom to look at in the next round, whoever's turn it is. */
  private readonly woken = new Set<string>();
  private readonly restsUntil = new Map<Chat, number>();
  constructor(private readonly app: App) {}

  start(): void {
    for (const [chat, adapter] of this.app.chats) this.work.push(this.listen(chat, adapter));
    if (this.app.chats.size > 0) this.work.push(this.walk());
  }
  async stop(): Promise<void> {
    this.over.abort();
    await Promise.all(this.work);
  }
  wake(member: string): void {
    this.woken.add(member);
  }
  private readonly rest = (ms: number) => sleep(ms, undefined, { signal: this.over.signal }).catch(() => undefined);

  private async listen(chat: Chat, adapter: ChatAdapter): Promise<void> {
    const { sql, log } = this.app;
    while (!this.over.signal.aborted) {
      try {
        const [row] = await sql<{ after: bigint }[]>`SELECT after FROM heard WHERE chat = ${chat}`;
        const all = await adapter.hear(row === undefined ? null : Number(row.after), HEAR_SECONDS, this.over.signal);
        for (const one of all) {
          await this.heard(chat, adapter, one);
          // Only now is it done. Whatever stops in between is heard once more, and every answer to it can be given twice.
          await sql`INSERT INTO heard (chat, after) VALUES (${chat}, ${one.at}) ON CONFLICT (chat) DO UPDATE SET after = greatest(heard.after, excluded.after)`;
        }
      } catch (err) {
        if (this.over.signal.aborted) return;
        if (!(err instanceof Busy)) log.warn({ err: messageOf(err), chat }, 'the chat could not be heard');
        await this.rest(err instanceof Busy ? err.ms : 1_000);
      }
    }
  }

  private async heard(chat: Chat, adapter: ChatAdapter, one: Heard): Promise<void> {
    const { sql } = this.app;
    if (one.is === 'other') return;
    if (one.is === 'code') {
      const words = await this.code(chat, adapter, one);
      return words === null ? undefined : adapter.tell(one.account, words);
    }
    if (one.is === 'ours') {
      const [group] = await sql<GroupRow[]>`SELECT * FROM groups WHERE chat = ${chat} AND chat_id = ${one.place.id}`;
      if (group) return this.check(group, adapter, true);
      // A channel can't be told a code. It belongs to whoever let us in, if they had opened us with one of their own before.
      const [waits] = await sql<GroupRow[]>`
        SELECT * FROM groups WHERE chat = ${chat} AND chat_id IS NULL AND leader_account = ${one.by} ORDER BY created_at DESC LIMIT 1`;
      const words = waits ? await this.take(waits, adapter, one.place) : null;
      return words === null ? undefined : adapter.tell(one.by, words);
    }
    const [group] = await sql<GroupRow[]>`SELECT * FROM groups WHERE chat = ${chat} AND chat_id = ${one.place}`;
    if (!group) return;
    const theirs = await sql<{ id: string }[]>`
      SELECT m.id FROM members m JOIN offers o ON o.id = m.offer_id WHERE o.group_id = ${group.id} AND m.account = ${one.account}`;
    if (one.is === 'asks') {
      // Whoever asks again after they left wants to be in again, and is charged from then on.
      await sql`UPDATE members m SET seat = 'asked' FROM offers o WHERE o.id = m.offer_id AND o.group_id = ${group.id} AND m.account = ${one.account}
        AND m.seat <> 'in'`;
      if (theirs.length === 0)
        await adapter.tell(
          one.account,
          'I don’t know you yet. Join on the page you got from whoever runs this group. It brings you back here.',
        );
    }
    // Written down, so that it isn't forgotten if we stop right here.
    if (theirs.length > 0) await sql`UPDATE members SET chat_asked_at = NULL WHERE id IN ${sql(theirs.map((m) => m.id))}`;
    for (const { id } of theirs) this.wake(id);
  }

  /**
   * Somebody said yes to us in a chat that sends people back to a page. `owner`: whoever is signed in there. A group is only ever theirs to give, so
   * nobody can bind a stranger's server to a link of their own by handing them ours.
   */
  async arrive(chat: Chat, { code, state, owner }: { code: string; state: string; owner: string | null }): Promise<Arrived> {
    const { sql } = this.app;
    const adapter = this.app.chats.get(chat);
    if (!adapter?.comes) throw new Refusal('get_paid.chat_unset', 'This chat can’t be used here yet.');
    const [group] = await sql<GroupRow[]>`
      SELECT g.* FROM groups g WHERE g.chat = ${chat} AND ${
        owner === null
          ? sql`g.id = (SELECT o.group_id FROM offers o JOIN members m ON m.offer_id = o.id WHERE m.door = ${state})`
          : sql`g.code = ${state} AND g.owner = ${owner}`
      }`;
    if (!group) throw new Refusal('get_paid.not_found', 'This way in leads nowhere. Open it again from your page.');
    let says: string | null;
    try {
      const they = await adapter.comes(code, owner !== null);
      says = await this.code(chat, adapter, { is: 'code', at: 0, code: state, ...they, place: owner === null ? null : they.place });
    } catch (err) {
      if (err instanceof Refusal) throw err;
      this.app.log.warn({ err: messageOf(err), chat }, 'somebody came back from the chat and could not be seen to');
      if (err instanceof ChatNo)
        throw new Refusal('get_paid.over', 'That took too long, or it was opened twice. Open it again from your page.');
      throw new Refusal('get_paid.chat_unseen', 'The chat doesn’t answer right now. Try again in a moment.');
    }
    const [now] = await sql<GroupRow[]>`SELECT * FROM groups WHERE id = ${group.id}`;
    const [offer] =
      owner === null
        ? await sql<{ code: string }[]>`SELECT o.code FROM offers o JOIN members m ON m.offer_id = o.id WHERE m.door = ${state}`
        : [];
    return {
      says: says ?? 'Somebody else has opened this already.',
      link: now?.link ?? null,
      code: offer?.code ?? null,
      group: owner === null ? null : group.given,
    };
  }

  /** Somebody opened us with a code. It is a leader's or a member's, and whoever has it is them. What they are told, if anything. */
  private async code(
    chat: Chat,
    adapter: ChatAdapter,
    one: Extract<Heard, { is: 'code' }> & Partial<Pick<Arrival, 'enter'>>,
  ): Promise<string | null> {
    const { sql } = this.app;
    const [group] = await sql<GroupRow[]>`SELECT * FROM groups WHERE chat = ${chat} AND code = ${one.code}`;
    if (group) {
      // Everybody in a group can read the code once it was sent there, so it works for the first one only.
      const [mine] =
        await sql`UPDATE groups SET leader_account = ${one.account} WHERE id = ${group.id} AND coalesce(leader_account, ${one.account}) = ${one.account} RETURNING id`;
      if (!mine) return null;
      if (group.chat_id === null && one.place !== null) return this.take({ ...group, leader_account: one.account }, adapter, one.place);
      if (group.chat_id === null)
        return 'Got you. Now add me to your group or channel as an admin who can invite and ban. I take it from there.';
      // They let us in once more, after we were out of it.
      if (one.place?.id === group.chat_id) await this.check(group, adapter, true);
      return `I’m at the door of ${group.title ?? 'your group'}.`;
    }
    if (one.place !== null) return null;
    const [member] = await sql<
      MemberRow[]
    >`SELECT m.* FROM members m JOIN offers o ON o.id = m.offer_id JOIN groups g ON g.id = o.group_id WHERE m.door = ${one.code} AND g.chat = ${chat}`;
    if (!member) return 'I don’t know this link. Open it again from the page where you joined.';
    // One person has one place, however many wallets they have. A second one would only be charged beside the first.
    const theirs = await wholes(
      sql,
      sql`o.group_id = (SELECT group_id FROM offers WHERE id = ${member.offer_id}) AND m.account = ${one.account} AND m.id <> ${member.id}`,
      50,
    );
    if (theirs.some((w) => w.member.stop_asked_at === null && w.member.buyer !== null && verdictOn(this.app, w).mayBeIn))
      return 'You have a place here already. This second one isn’t charged. Stop the first one if you want this one instead.';
    const [w] = await wholes(sql, sql`m.id = ${member.id}`, 1);
    if (!w?.group || w.group.link === null || w.group.chat_id === null || nowOf(this.app) === null)
      return 'The door can’t be opened right now. Try again in a minute.';
    // Before anything is written down: whoever may not be in leaves nothing here that would count for the one who may.
    if (!verdictOn(this.app, w).mayBeIn)
      return isUnsigned(w)
        ? 'Say yes first, on the page you got this from. Then open me again.'
        : 'Your place here has ended. You can join again on the page where you joined.';
    // A place is one person's, from the first account on that opened its door. Another one of theirs gets a new door, on the page where they joined.
    const now = nowOf(this.app) ?? 0n;
    const isFree = isTrial(w) && w.member.free_until > now && !w.payments.some(isSold);
    const how = await transact(sql, async (tx): Promise<'theirs' | 'taken' | 'had'> => {
      const [mine] = await tx<{ id: string }[]>`
        SELECT id FROM members WHERE id = ${member.id} AND door = ${one.code} AND (account IS NULL OR account = ${one.account}) FOR UPDATE`;
      if (!mine) return 'taken';
      // Whoever had their free days here comes in by this place all the same, on the day it is paid for.
      if (isFree && !(await takeFree(tx, w.offer, { who: [inChat(chat, one.account)], member: member.id }))) return 'had';
      await tx`
        UPDATE members SET account = ${one.account}, name = CASE WHEN user_id IS NULL AND NOT brought THEN ${one.name} ELSE name END
        WHERE id = ${member.id}`;
      return 'theirs';
    });
    if (how === 'had')
      return `You had your free days here already, so this place opens on ${dayOf(w.member.free_until)}, when its first payment goes. Open me again then.`;
    if (how === 'taken')
      return 'Somebody has opened this door already. If it was you with another account, get a new door on the page where you joined.';
    if (one.enter) {
      if (w.member.seat === 'refused') return PUT_OUT;
      const place = { id: w.group.chat_id, role: w.group.role_id };
      const came = await one.enter(place);
      if (came === 'full') return 'You are in as many servers as the chat allows. Leave one of them, then open this again.';
      if (came === 'banned') {
        await sql`UPDATE members SET seat = 'refused' WHERE id = ${member.id}`;
        return PUT_OUT;
      }
      // They may have left and come back by themselves before anybody noticed.
      const again = came === 'came' || (await adapter.look(place, one.account, w.member.seen_in_at)) === 'out';
      // Coming in is asking to come in, also for somebody who left before. The doorman opens the rooms in its next round.
      await sql`UPDATE members SET seat = 'asked', chat_asked_at = NULL WHERE id = ${member.id} AND seat <> 'refused' AND (seat <> 'in' OR ${again})`;
    }
    this.wake(member.id);
    return one.enter
      ? `You’re in ${w.group.title ?? 'the group'}. The rooms for members open now.`
      : `This is the way in: ${w.group.link}\nAsk to join, and I open.`;
  }

  /** The group is this leader's from now on, if they run it themselves. What they are told. */
  private async take(group: GroupRow, adapter: ChatAdapter, place: { id: string; title: string }): Promise<string | null> {
    const { sql } = this.app;
    const account = group.leader_account;
    const at: Place = { id: place.id, role: group.role_id };
    if (account === null || (await adapter.look(at, account, null)) !== 'admin') {
      return account === null ? null : 'Only somebody who runs the group can let me in there.';
    }
    const done = await sql<GroupRow[]>`
      UPDATE groups SET chat_id = ${place.id}, title = ${place.title} WHERE id = ${group.id} AND chat_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM groups g WHERE g.chat = ${group.chat} AND g.chat_id = ${place.id}) RETURNING *`;
    const [mine] = done;
    if (!mine) return 'I’m at the door of this group already, for somebody else’s link.';
    await this.check(mine, adapter);
    return adapter.prepare
      ? `I’m at the door of ${place.title}. Whoever joins on your page gets the role that opens your rooms, for as long as they pay.`
      : `I’m at the door of ${place.title}. Whoever joins on your page gets in, and I see to who has to leave.`;
  }

  /**
   * What stops us in this group. While something does, nobody is charged for it and nobody new can buy. `wasAway`: we may have been out of it, and then
   * nobody told us who went meanwhile, so everybody's place is asked for anew before anybody is charged.
   */
  private async check(group: GroupRow, adapter: ChatAdapter, wasAway = group.trouble !== null): Promise<void> {
    const { sql } = this.app;
    if (group.chat_id === null) return;
    const place: Place = { id: group.chat_id, role: group.role_id };
    const trouble = await adapter.check(place).catch((err: unknown) => {
      if (err instanceof ChatNo) return 'The bot can’t see the group any more. Add it again.';
      throw err;
    });
    if (trouble === null && adapter.prepare) await this.prepared(group, (role) => adapter.prepare?.({ ...place, role }));
    // A link of before may have been taken away with the rights, so there is a new one whenever we are back.
    const link = trouble === null ? (group.trouble === null && group.link !== null ? group.link : await adapter.link(place)) : group.link;
    await transact(sql, async (tx) => {
      await tx`UPDATE groups SET trouble = ${trouble}, link = ${link}, checked_at = now() WHERE id = ${group.id}`;
      if (wasAway) await tx`UPDATE members m SET chat_asked_at = NULL FROM offers o WHERE o.id = m.offer_id AND o.group_id = ${group.id}`;
    });
  }

  /** What opens the rooms, made once however many ask for it. If somebody has taken it away, everybody who was in gets the new one. */
  private async prepared({ id }: GroupRow, make: (role: string | null) => Promise<string> | undefined): Promise<void> {
    await transact(this.app.sql, async (tx) => {
      await oneAtATime(tx, `rooms:${id}`);
      const [before] = await tx<{ role_id: string | null }[]>`SELECT role_id FROM groups WHERE id = ${id}`;
      const role = await make(before?.role_id ?? null);
      if (role === undefined || role === before?.role_id) return;
      await tx`UPDATE groups SET role_id = ${role} WHERE id = ${id}`;
      await tx`UPDATE members m SET seat = 'asked', chat_asked_at = NULL FROM offers o WHERE o.id = m.offer_id AND o.group_id = ${id} AND m.seat = 'in'`;
    });
  }

  private async walk(): Promise<void> {
    const { settings, log } = this.app;
    while (!this.over.signal.aborted) {
      try {
        await this.round(staleSeconds(this.app));
      } catch (err) {
        log.warn({ err: messageOf(err) }, 'the doorman could not make his round');
      }
      await this.rest(settings.GET_PAID_POLL_MS);
    }
  }
  /** One round. `stale`: whoever the chat wasn't asked about for so many seconds is asked about again. */
  async round(stale: number): Promise<void> {
    const { app } = this;
    const { sql, chats } = app;
    const groups = await sql<GroupRow[]>`
      SELECT * FROM groups WHERE chat_id IS NOT NULL AND (checked_at IS NULL OR checked_at < now() - ${stale} * interval '1 second')
      ORDER BY checked_at NULLS FIRST LIMIT 20`;
    for (const group of groups) {
      const adapter = chats.get(group.chat);
      if (adapter && !this.rests(group.chat)) await this.guard(group.chat, () => this.check(group, adapter));
    }
    // Without a look at the network nobody is judged, so nobody is let in and nobody is taken out.
    if (nowOf(app) === null) return;
    const woken = [...this.woken];
    this.woken.clear();
    const next = await sql<{ id: string }[]>`
      SELECT m.id FROM members m JOIN offers o ON o.id = m.offer_id JOIN groups g ON g.id = o.group_id
      WHERE m.account IS NOT NULL AND g.chat_id IS NOT NULL AND g.trouble IS NULL
        AND (m.door_looked_at IS NULL OR m.door_looked_at < now() - (CASE WHEN m.seat IN ('in', 'asked') THEN 1 ELSE ${stale} END) * interval '1 second')
      ORDER BY m.door_looked_at NULLS FIRST LIMIT ${A_ROUND}`;
    const ids = [...new Set([...woken, ...next.map((n) => n.id)])];
    if (ids.length === 0) return;
    await sql`UPDATE members SET door_looked_at = now() WHERE id IN ${sql(ids)}`;
    for (const w of await wholes(sql, sql`m.id IN ${sql(ids)}`, ids.length)) {
      const { group, member } = w;
      if (group === null || this.over.signal.aborted) continue;
      const adapter = chats.get(group.chat);
      if (!adapter || this.rests(group.chat)) {
        if (woken.includes(member.id)) this.wake(member.id);
        continue;
      }
      const isDue =
        woken.includes(member.id) || member.chat_asked_at === null || Date.now() - member.chat_asked_at.getTime() > stale * 1000;
      const good = await this.guard(group.chat, () => this.see(w, adapter, isDue));
      if (!good) this.wake(member.id);
    }
  }
  private rests = (chat: Chat): boolean => (this.restsUntil.get(chat) ?? 0) > Date.now();
  /** The chat may be slow, ask us to wait or refuse. The others go on, and this one comes again. */
  private async guard(chat: Chat, work: () => Promise<void>): Promise<boolean> {
    try {
      await work();
      return true;
    } catch (err) {
      if (err instanceof Busy) this.restsUntil.set(chat, Date.now() + err.ms);
      else this.app.log.warn({ err: messageOf(err), chat }, 'the doorman could not see to somebody');
      return false;
    }
  }

  /** What the chat has just said about them. */
  private async seat(member: MemberRow, seat: SeatIs): Promise<void> {
    const { sql } = this.app;
    // Only if nothing else has changed it meanwhile: whoever asked to come in a moment ago is looked at once more.
    await sql`
      UPDATE members SET chat_asked_at = now() ${seat === 'in' ? sql`, seen_in_at = now()` : sql``} ${member.seat === seat ? sql`` : sql`, seat = ${seat}, seat_at = ${nowOf(this.app)}`}
      WHERE id = ${member.id} AND seat = ${member.seat}`;
  }

  /** `isDue`: ask the chat even if nothing has to change. */
  private async see(w: Whole, adapter: ChatAdapter, isDue: boolean): Promise<void> {
    const { app } = this;
    const { member, group, offer } = w;
    const now = nowOf(app);
    if (group?.chat_id == null || group.trouble !== null || member.account === null || now === null) return;
    const place: Place = { id: group.chat_id, role: group.role_id };
    const { account } = member;
    const mayBeIn = (await settle(app, w)).mayBeIn;
    if (mayBeIn ? !isDue && member.seat !== 'asked' : !isDue && member.seat !== 'in' && member.seat !== 'asked') return;
    if (mayBeIn) {
      let where = await adapter.look(place, account, member.seen_in_at);
      if ((where === 'out' || where === 'bare') && (member.seat === 'asked' || member.seat === 'none' || member.seat === 'out')) {
        await adapter.letIn(place, account);
        where = await adapter.look(place, account, member.seen_in_at);
      }
      // Nobody's place changes by it. The group gets a new one, and with it everybody who was in.
      if (where === 'unmade') return this.check(group, adapter);
      await this.seat(member, seatFrom(where, member.seat, adapter));
      return;
    }
    // What we have sent may be in the next block. Whoever has paid is never put out for it.
    if (mayStillLand(w, now, app.settings.GET_PAID_RETRY_SECONDS)) return;
    const others = await wholes(app.sql, app.sql`o.group_id = ${group.id} AND m.account = ${account} AND m.id <> ${member.id}`, 50);
    const stays = others.some((o) => verdictOn(app, o).mayBeIn);
    const where = await adapter.look(place, account, member.seen_in_at);
    if (where === 'in' && !stays) {
      await adapter.takeOut(place, account);
      if ((await adapter.look(place, account, null)) === 'in') throw new Error('somebody is still in after they were taken out');
      if (member.stop_asked_at === null && offer.state !== 'ended')
        await adapter.tell(
          account,
          `Your place in ${group.title ?? 'the group'} has ended. You can join again on the page where you joined.`,
        );
    }
    await this.seat(member, 'out');
  }
}

/** `left`: they were in, may stay, and went by themselves. */
function seatFrom(where: Exclude<Where, 'unmade'>, before: SeatIs, adapter: ChatAdapter): SeatIs {
  if (where === 'in' || where === 'admin') return 'in';
  if (where === 'banned') return 'refused';
  // Nobody can take the role off themselves. Whoever runs the server did.
  if (where === 'bare') return before === 'in' ? 'refused' : before;
  // A ban that was lifted lets them ask again. A role that was taken comes back only from whoever took it, also when they leave and come again.
  if (before === 'refused') return adapter.prepare ? 'refused' : 'out';
  return before === 'in' ? 'left' : before;
}
const PUT_OUT = 'Whoever runs this group has put you out, so only they can let you in again.';
