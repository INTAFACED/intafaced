import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { messageOf } from '@intafaced/feature-kit';
import type { App } from './app.js';
import { hashOf, idFrom } from './ids.js';
import { createGroup, createOffer, readGroup } from './offers.js';
import type { Who } from './people.js';
import type { GroupRow, OfferRow } from './rows.js';

/** Nobody has the key of this wallet: what arrives there stays there. */
const WALLET = `0x${hashOf(['the wallet of the made-up leader']).slice(0, 40)}` as const;
const LEADER: Who = { id: idFrom('00000000-0000-4000-8000-000000000000', 'the made-up leader'), said: {} };
const HANDLE = 'mira_trades';
const AGAIN_MS = 5_000;
const LIVELY_MS = 600_000;

/**
 * A made-up leader who stands ready in practice, with a group, a link and people in it. So whoever opens this part for the first time buys something from
 * somebody, gets in and is charged within a minute, without having to invite anyone.
 */
export class Example {
  private readonly over = new AbortController();
  private work: Promise<void> = Promise.resolve();
  private livelyAt = 0;
  constructor(private readonly app: App) {}

  start(): void {
    if (this.app.practice !== null && this.app.chats.has('telegram')) this.work = this.stand();
  }
  async stop(): Promise<void> {
    this.over.abort();
    await this.work;
  }
  private async stand(): Promise<void> {
    const { app, over } = this;
    let told = false;
    while (!over.signal.aborted) {
      try {
        const offer = await this.offer();
        if (offer !== null && app.practice !== null) app.practice.example = offer.code;
        if (offer !== null) return;
      } catch (err) {
        // The chat may begin a moment after us.
        if (!told) app.log.info({ err: messageOf(err) }, 'the made-up leader comes later');
        told = true;
      }
      await sleep(AGAIN_MS, undefined, { signal: over.signal }).catch(() => undefined);
    }
  }
  /** The one of before if its group is still there. The town may have begun anew, and then its groups are gone. */
  private async offer(): Promise<Pick<OfferRow, 'code'> | null> {
    const { app } = this;
    await app.people.stand({ user_id: LEADER.id, handle: HANDLE, wallet: WALLET });
    const [known] = await app.sql<OfferRow[]>`
      SELECT o.* FROM offers o JOIN groups g ON g.id = o.group_id
      WHERE o.owner = ${LEADER.id} AND o.state = 'open' AND g.chat_id IS NOT NULL AND g.trouble IS NULL ORDER BY o.created_at DESC LIMIT 1`;
    if (known && (await this.isThere(known))) return known;
    const [open] = await app.sql<GroupRow[]>`
      SELECT * FROM groups WHERE owner = ${LEADER.id} AND chat_id IS NULL ORDER BY created_at DESC LIMIT 1`;
    const group = await (open ? readGroup(app, LEADER, open.given) : createGroup(app, LEADER, { id: randomUUID(), chat: 'telegram' }));
    if (group.door === null) return null;
    // Nobody else can be the one who runs this group.
    await app.practice?.chat({ door: group.door, account: randomBytes(32).toString('base64url'), do: 'open' });
    if ((await readGroup(app, LEADER, group.id)).state !== 'ready') return null;
    return createOffer(app, LEADER, {
      id: randomUUID(),
      title: 'Mira’s trading room',
      amount: '25',
      kind: 'member',
      every: 'minute',
      freeDays: 0,
      group: group.id,
    });
  }
  private async isThere({ group_id }: Pick<OfferRow, 'group_id'>): Promise<boolean> {
    const [group] = group_id === null ? [] : await this.app.sql<GroupRow[]>`SELECT * FROM groups WHERE id = ${group_id}`;
    if (!group || group.chat_id === null) return false;
    return (await this.app.chats.get(group.chat)?.check({ id: group.chat_id, role: group.role_id })) === null;
  }
  /** Somebody looks at the made-up leader's page: others join then, and at no other time. */
  looked(offer: OfferRow): void {
    const { practice, log } = this.app;
    if (practice === null || offer.code !== practice.example || Date.now() - this.livelyAt < LIVELY_MS) return;
    this.livelyAt = Date.now();
    practice.people(offer).catch((err: unknown) => log.info({ err: messageOf(err) }, 'nobody came to the made-up leader'));
  }
}
