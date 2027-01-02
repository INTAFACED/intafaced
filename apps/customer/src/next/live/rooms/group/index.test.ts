// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LedGroup } from '@intafaced/contracts/trade-group-page';
import type { GroupInvite } from '@intafaced/contracts/trade-venue-groups';
import type { ApiResult } from '../../../../shared/api';
import { keepInvited } from '../../../base/invited';
import type { Store } from '../../store';
import { createGroup, type GroupDeps } from './index';

const ME = '0x1111111111111111111111111111111111111111';
const INVITE: GroupInvite = {
  code: 'F3VgSKeCTZf1anc5',
  name: 'Night desk',
  ledBy: '@nightdesk',
  leader: '0x2222222222222222222222222222222222222222',
  version: 1,
  cost: { exchangeBps: '4.5', leaderBps: '0.3', appBps: '0.2', aloneBps: '0.5', mostBps: '2' },
};
const box = <T>(first: T): Store<T> & { put(next: T): void } => {
  let now = first;
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (f) => {
      all.add(f);
      return () => void all.delete(f);
    },
    put(next) {
      now = next;
      for (const f of all) f();
    },
  };
};
const ok = <T>(data: T): ApiResult<T> => ({ ok: true, data });
const unproven: ApiResult<never> = { ok: false, reason: 'error', code: 'trade.wallet_connection_none', message: 'Connect it.' };
const silent: ApiResult<never> = { ok: false, reason: 'uncertain', message: 'No answer.' };

beforeEach(() => localStorage.clear());
function setUp(over: { invite?: GroupInvite; agreed?: boolean; fee?: string; most?: string; proven?: boolean } = {}) {
  let said: GroupInvite | null = over.invite ?? INVITE,
    group: GroupInvite | null = null,
    agreed = over.agreed ?? false,
    proven = over.proven ?? true;
  const user = box<string | null>('u1'),
    wallet = box<string | null>(ME),
    door = {
      invite: vi.fn(async (_code?: string) => ok({ invite: said })),
      mine: vi.fn(async (): Promise<ApiResult<{ group: GroupInvite | null; led?: LedGroup[] }>> => (proven ? ok({ group }) : unproven)),
      join: vi.fn(async (_owner: string, invite: GroupInvite): Promise<ApiResult<{ group: GroupInvite | null }>> =>
        ok({ group: (group = invite) }),
      ),
      leave: vi.fn(async (_owner: string, code: string): Promise<ApiResult<{ group: GroupInvite | null }>> => {
        if (group?.code === code) group = null;
        return ok({ group });
      }),
    },
    agree = vi.fn(async () => {
      agreed = true;
      return null;
    }),
    connect = vi.fn(async (): ReturnType<GroupDeps['connect']> => {
      proven = true;
      return { ok: true };
    });
  const deps: GroupDeps = {
    door,
    userId: user,
    wallet,
    open: async () => null,
    connect,
    fee: () => (proven ? { bps: over.fee ?? '0.5', most: over.most ?? '2', agreed } : null),
    look: async () => undefined,
    agree,
    pages: { door: () => import('./page-door').then((m) => m.pageDoor(() => null as never)) },
  };
  const plug = createGroup(deps);
  return {
    plug,
    door,
    agree,
    connect,
    user,
    wallet,
    say: (next: GroupInvite | null) => (said = next),
    isIn: (next: GroupInvite) => (group = next),
  };
}
async function read(plug: ReturnType<typeof createGroup>) {
  plug.invite(INVITE.code);
  await vi.waitFor(() => expect(plug.invite(INVITE.code).read().is).toBe('known'));
  const now = plug.invite(INVITE.code).read();
  if (now.is !== 'known' || !now.value) throw new Error('no invitation');
  return now.value;
}

describe('a leader’s link inside the app', () => {
  // Catches: a part that is rounded, so that the three no longer make up what the trade costs.
  it('keeps every digit of the three parts', async () => {
    const { plug } = setUp({
      invite: { ...INVITE, cost: { exchangeBps: '4.5', leaderBps: '0.299997', appBps: '0.200003', aloneBps: '0.5', mostBps: '2' } },
    });
    expect((await read(plug)).cost).toEqual({
      exchange: '0.00045',
      leader: '0.0000299997',
      ours: '0.0000200003',
      alone: '0.00005',
      most: '0.0002',
    });
  });

  // Catches: a second press that signs or joins once more.
  it('signs once and joins once, however often it is pressed', async () => {
    const { plug, door, agree } = setUp(),
      group = await read(plug);
    expect(await Promise.all([plug.join(group), plug.join(group)])).toEqual([null, null]);
    expect(await plug.join(group)).toBeNull();
    expect(agree).toHaveBeenCalledTimes(1);
    expect(door.join.mock.calls.every(([owner, words]) => owner === ME && words === door.join.mock.calls[0]![1])).toBe(true);
    expect(door.join).toHaveBeenCalledTimes(2);
    expect(plug.mine.read()).toMatchObject({ value: { code: INVITE.code } });
  });

  // Catches: somebody who joins on terms that changed after they read them, or whose wallet signs another number than the page says.
  it.each([
    ['another version', { ...INVITE, version: 2 }, '2'],
    ['another price', { ...INVITE, cost: { ...INVITE.cost, leaderBps: '0.4', appBps: '0.1' } }, '2'],
    ['another number to sign', INVITE, '2.5'],
  ])('signs nothing on %s', async (_what, then, most) => {
    const { plug, door, agree, say } = setUp({ most }),
      group = await read(plug);
    say(then);
    expect(await plug.join(group)).toMatchObject({ refused: 'next.group_changed' });
    expect(agree).not.toHaveBeenCalled();
    expect(door.join).not.toHaveBeenCalled();
  });

  // Catches: a join that arrived while its answer was lost, told as a failure.
  it('asks whether it arrived when no answer came', async () => {
    const { plug, door, isIn } = setUp({ agreed: true }),
      group = await read(plug);
    door.join.mockImplementationOnce(async (_o, invite) => {
      isIn(invite);
      return silent;
    });
    expect(await plug.join(group)).toBeNull();
    expect(door.join).toHaveBeenCalledTimes(1);
  });
  it('says so when it didn’t arrive', async () => {
    const { plug, door } = setUp({ agreed: true }),
      group = await read(plug);
    door.join.mockResolvedValueOnce(silent);
    expect(await plug.join(group)).not.toBeNull();
    expect(plug.mine.read()).toMatchObject({ value: null });
  });

  // Catches: a wallet our service hasn't seen yet, whose fee nobody can read, told forever that the invitation can't be read.
  it('shows a wallet to our service first where it wasn’t yet, and joins with the same press', async () => {
    const { plug, door, connect } = setUp({ proven: false }),
      group = await read(plug);
    await vi.waitFor(() => void plug.mine.read());
    expect(await plug.join(group)).toBeNull();
    expect(connect).toHaveBeenCalledTimes(1);
    expect(door.join).toHaveBeenCalledTimes(1);
    const no = setUp({ proven: false });
    no.connect.mockResolvedValueOnce({ ok: false, detail: 'Rejected in your wallet.' } as never);
    expect(await no.plug.join(await read(no.plug))).toMatchObject({ words: 'Rejected in your wallet.' });
    expect(no.agree).not.toHaveBeenCalled();
  });

  // Catches: a member who reads that they are in no group while nobody could say, and a question that is never asked again.
  it('never says "no group" where nobody knows, and asks again when told to', async () => {
    const { plug, door, isIn, wallet } = setUp();
    isIn(INVITE);
    door.mine.mockResolvedValueOnce(silent);
    await vi.waitFor(() => expect(plug.mine.read().is).toBe('unknown'));
    plug.again(null);
    await vi.waitFor(() => expect(plug.mine.read()).toMatchObject({ value: { code: INVITE.code } }));
    wallet.put(null);
    expect(plug.mine.read().is).toBe('loading');
  });

  // Catches: one person’s wallet joining after another has signed in meanwhile, and their group shown to the next one.
  it('stops when somebody else is signed in by then, and shows nobody another one’s group', async () => {
    const { plug, door, agree, user } = setUp(),
      group = await read(plug);
    agree.mockImplementationOnce(async () => {
      user.put('u2');
      return null;
    });
    expect(await plug.join(group)).toMatchObject({ refused: 'next.another_person' });
    expect(door.join).not.toHaveBeenCalled();
    user.put(null);
    expect(plug.mine.read()).toMatchObject({ value: null });
  });

  // Catches: somebody who can join and never get out, or who reads that they left while their leader is still paid.
  it('leaves without a signature, and says so only when it is true', async () => {
    const { plug, door, agree } = setUp({ agreed: true }),
      group = await read(plug);
    await plug.join(group);
    door.leave.mockResolvedValueOnce(silent);
    expect(await plug.leave(group)).not.toBeNull();
    expect(plug.mine.read()).toMatchObject({ value: { code: INVITE.code } });
    expect(await Promise.all([plug.leave(group), plug.leave(group)])).toEqual([null, null]);
    expect(door.leave).toHaveBeenCalledTimes(2);
    expect(plug.mine.read()).toMatchObject({ value: null });
    expect(agree).not.toHaveBeenCalled();
  });
  it('is out when only the answer was lost, and a join pressed right after counts last', async () => {
    const { plug, door, say } = setUp({ agreed: true }),
      group = await read(plug);
    await plug.join(group);
    const leave = door.leave.getMockImplementation()!;
    door.leave.mockImplementationOnce(async (owner, code) => {
      await leave(owner, code);
      return silent;
    });
    expect(await plug.leave(group)).toBeNull();
    expect(plug.mine.read()).toMatchObject({ value: null });
    say(INVITE);
    expect(await Promise.all([plug.join(group), plug.leave(group), plug.join(group)])).toEqual([null, null, null]);
    expect(plug.mine.read()).toMatchObject({ value: null });
  });

  // Catches: a link that leads nowhere shown as one that can’t be read, and the other way round.
  it('tells a link that leads nowhere from one that can’t be read', async () => {
    const dead = setUp();
    dead.say(null);
    dead.plug.invite('nothing-here');
    await vi.waitFor(() => expect(dead.plug.invite('nothing-here').read()).toMatchObject({ is: 'known', value: null }));
    const away = setUp();
    away.door.invite.mockResolvedValue(silent as never);
    away.plug.invite('nothing-here');
    await vi.waitFor(() => expect(away.plug.invite('nothing-here').read().is).toBe('unknown'));
  });

  // Catches: an invitation that Home forgets before they joined, or goes on offering afterwards.
  it('waits on Home until they join', async () => {
    const { plug } = setUp({ agreed: true });
    expect(plug.waits.read()).toMatchObject({ value: null });
    plug.opens(INVITE.code);
    await vi.waitFor(() => expect(plug.waits.read()).toMatchObject({ value: '@nightdesk invites you to Night desk. Look, then join.' }));
    await plug.join(await read(plug));
    expect(plug.waits.read()).toMatchObject({ value: null });
    expect(plug.invited.read()).toMatchObject({ value: null });
  });
  // Catches: a leader told for a month that they are invited to their own group, and another leader's invitation lost to that.
  it('never invites anybody to the group they lead, and keeps the other invitation', async () => {
    const OTHER = 'another-leaders-1',
      { plug, door, user } = setUp();
    door.invite.mockImplementation(async (code?: string) =>
      ok({ invite: { ...INVITE, code: code ?? INVITE.code, name: code === OTHER ? 'Day desk' : 'Night desk' } }),
    );
    door.mine.mockResolvedValue(ok({ group: null, led: [{ code: INVITE.code, name: 'Night desk' }] }));
    keepInvited('u1', OTHER);
    // Before and after it is known what they lead.
    plug.opens(INVITE.code);
    await vi.waitFor(() => expect(plug.waits.read()).toMatchObject({ value: '@nightdesk invites you to Day desk. Look, then join.' }));
    plug.opens(INVITE.code);
    expect(plug.invited.read()).toMatchObject({ value: OTHER });
    // Kept from when nobody was signed in.
    user.put(null);
    plug.opens(INVITE.code);
    expect(plug.invited.read()).toMatchObject({ value: INVITE.code });
    user.put('u1');
    await vi.waitFor(() => expect(plug.waits.read()).toMatchObject({ is: 'known', value: null }));
    expect(plug.invited.read()).toMatchObject({ value: null });
  });
});
