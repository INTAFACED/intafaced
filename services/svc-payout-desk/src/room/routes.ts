import { hexOf, writtenCalls } from '@intafaced/feature-kit';
import * as calls from '@intafaced/payout-desk-contract';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Address } from 'viem';
import type { App, Room } from '../app.js';
import { approve } from '../domain/approvals.js';
import { firmById } from '../domain/firms.js';
import { changeList, createPayout, notFound, requestApproval, takeUp, versionOf, withdraw } from '../domain/payouts.js';
import { sha256 } from '../ids.js';
import { approverIsThere, join, nameApprover, openDesk, ownDesk, readInvitation } from './desks.js';
import { awake, stillGood } from './held.js';
import type { Me } from './people.js';
import { stop } from './stops.js';
import { paidBy, receivedBy, roomPayout, roomView, seenBy } from './views.js';

/** The desk behind the app's front door. Who asks is what that door has signed, and nothing a request says. */
export function registerRoom(server: FastifyInstance, app: App, room: Room): void {
  const serve = writtenCalls(server, 'payout_desk');
  const who = (req: FastifyRequest) => room.who(req.headers);
  /** A payout of their own desk, to change it. One that they only approve is as little theirs to change as anybody's. */
  const ownPayout = async (account: string, id: string | undefined) => {
    const row = await seenBy(app, account, id);
    if (row.role !== 'owner') throw notFound();
    return { holder: await ownDesk(app.sql, account), id: row.id };
  };

  serve(calls.ROOM_READ, ({ req }) => roomView(app, who(req).id));
  serve(calls.ROOM_OPEN, async ({ input, req }) => openDesk(app, await room.people.withWallet(who(req)), input));
  serve(calls.ROOM_APPROVER, async ({ input, req }) => nameApprover(app, await room.people.me(who(req)), input.approver));
  serve(calls.ROOM_JOIN_READ, async ({ params, req }) => readInvitation(app, await room.people.me(who(req)), params.code ?? ''));
  serve(calls.ROOM_JOIN, async ({ params, req }) => join(app, await room.people.withWallet(who(req)), params.code ?? ''));
  serve(calls.ROOM_MOVED, async ({ req }) => {
    const { id, wallet }: Me = await room.people.me(who(req));
    const [received, paid] = await Promise.all([wallet === null ? [] : receivedBy(app.sql, wallet), paidBy(app.sql, id)]);
    return { received, paid };
  });

  serve(calls.ROOM_PAYOUT_MAKE, async ({ input, req }) => {
    const account = who(req).id;
    const holder = await ownDesk(app.sql, account);
    // The same id with another list is a mistake of whoever asks, and no second payout.
    const keyed = { key: input.id, hash: sha256(JSON.stringify([input.title, input.list])) };
    return roomPayout(app, account, await createPayout(app, { holder, keyed, input }));
  });
  serve(calls.ROOM_PAYOUT_READ, ({ params, req }) => roomPayout(app, who(req).id, params.id));
  serve(calls.ROOM_PAYOUT_LIST, async ({ input, params, req }) => {
    const account = who(req).id;
    await changeList(app, { ...(await ownPayout(account, params.id)), input });
    return roomPayout(app, account, params.id);
  });
  serve(calls.ROOM_PAYOUT_ASK, async ({ input, params, req }) => {
    const account = who(req).id;
    const payout = await ownPayout(account, params.id);
    await approverIsThere(app.sql, payout.holder.firmId);
    await awake(app, room, account);
    await requestApproval(app, { ...payout, input });
    return roomPayout(app, account, params.id);
  });
  serve(calls.ROOM_PAYOUT_SIGN, async ({ input, params, req }) => {
    const account = who(req).id;
    const payout = await seenBy(app, account, params.id);
    await awake(app, room, account);
    const signed = { payoutId: payout.id, version: input.version, firmId: payout.firm_id, role: payout.role };
    await stillGood(app, room, signed);
    await approve(app, payout.approval_code, {
      version: input.version,
      wallet: await walletOf(account, payout),
      signature: hexOf(input.signature),
      may: async ({ role }) => {
        // The owner's signature is the one that takes the dollars.
        if (role === 'firm') await room.promises.take(payout.id, input.version);
      },
    });
    return roomPayout(app, account, payout.id);
  });
  serve(calls.ROOM_PAYOUT_WITHDRAW, async ({ params, req }) => {
    const account = who(req).id;
    const { holder, id } = await ownPayout(account, params.id);
    await withdraw(app, holder, id);
    return roomPayout(app, account, id);
  });
  // Neither a freeze nor a stop for everybody holds it up: it only makes sure that something is never paid.
  serve(calls.ROOM_PAYOUT_STOP, async ({ input, params, req }) => {
    const account = who(req).id;
    const { id } = await ownPayout(account, params.id);
    await stop(app.sql, app.chain.dollar, { payoutId: id, version: input.version, signature: hexOf(input.signature) });
    return roomPayout(app, account, id);
  });
  serve(calls.ROOM_PAYOUT_GO_ON, async ({ params, req }) => {
    const account = who(req).id;
    const { holder, id } = await ownPayout(account, params.id);
    await takeUp(app, holder, id);
    return roomPayout(app, account, id);
  });

  /** The wallet that signs their part: the desk's own, or the one they joined with. Never one that the request names. */
  async function walletOf(account: string, payout: Awaited<ReturnType<typeof seenBy>>): Promise<Address> {
    if (payout.role === 'owner') return (await firmById(app.sql, payout.firm_id)).wallet;
    const { second_approver: second } = await versionOf(app.sql, payout.id, payout.version);
    if (second === null) throw notFound();
    return second;
  }
}
