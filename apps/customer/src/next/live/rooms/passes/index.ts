/**
 * Shop passes. A pass is paid like everything else that leaves the own wallet for a partner (`live/pay/spend.ts`); this knows what the shops sell, which pass
 * somebody has, and its code. This file comes with every signed-in Home, so what signs is fetched only for a press.
 */
import {
  PASS_BUY,
  PASS_CODE,
  PASS_SHOPS,
  PASS_USED,
  PASSES_LIST,
  SPEND_READ,
  type Pass,
  type PassShop,
} from '@intafaced/personal-pay-contract';
import { readAgreedPass } from '@intafaced/rail-kit';
import { usd } from '../../../base/cents.ts';
import { add, cmp, isZero } from '../../../base/dec.ts';
import { fromMinor } from '../../../base/bank-amount.ts';
import type { ApiResult } from '../../../../shared/api';
import type { PassAsked, PassesPart } from '../../../plug/rooms/passes.ts';
import type { Held } from '../../../plug/more.ts';
import { cell } from '../../cell';
import { later } from '../../later';
import { live, LOADING, map, type Answer, type Get } from '../../store';
import { press } from '../../pay/asked.ts';
import type { SpendDeps } from '../../pay/spend.ts';
import type { RoomDeps } from '../index';

const EVERY_MS = 30_000,
  AWAY_MS = 60_000;
const WHY: Readonly<Record<string, string>> = {
  passes_closed: 'Shop passes can’t be bought right now. Nothing was paid. Pay another way.',
  pass_unsold: 'This shop doesn’t sell that pass any more. Nothing was paid. Choose again.',
  pass_changed: 'This pass was changed on another device. Look at it again.',
  pass_not_ready: 'This pass isn’t there.',
  frozen: 'Your account is frozen, so no code is shown.',
  freeze_unknown: 'We can’t check right now whether your account is frozen. Try again in a moment.',
};
/** Counts the questions. The answer to a later one is the newer word on a pass, whichever of them arrives first. */
let turn = 0;
const AWAY = 'Not available right now. Try again in a moment.';
/** A sure no, in words for whoever pressed. */
export class PassNo extends Error {
  override name = 'PassNo';
}
const sure = <T>(r: ApiResult<T>, away = AWAY): T => {
  if (r.ok) return r.data;
  throw new PassNo(WHY[/^personal_pay\.(.+)$/.exec(r.code ?? '')?.[1] ?? ''] ?? away);
};
/** Whether the text that is signed is the pass they read: this shop, this price at its till, and a pass worth this much. */
export const isPass =
  ({ shop, price, face }: PassAsked) =>
  (text: string): boolean => {
    const is = readAgreedPass(text);
    return (
      is !== null &&
      is.shop === shop.id &&
      is.name === shop.name &&
      cmp(fromMinor(String(is.price)), price) === 0 &&
      cmp(fromMinor(String(is.face)), face) === 0
    );
  };
export const leftSays = (all: readonly Pass[]): string | null => {
  const has = all.filter((one) => !isZero(one.left));
  return has.length
    ? `${usd(add('0', ...has.map((one) => one.left)))} left on ${has.length} shop pass${has.length === 1 ? '' : 'es'}.`
    : null;
};
/** One for each pass, by its shop: "Grocer One pass". */
export const heldOf = (all: readonly Pass[]): readonly Held[] =>
  all
    .filter((one) => !isZero(one.left))
    .map(({ id, shop, left }) => ({
      id: `pass-${id}`,
      title: `${shop} pass`,
      called: [shop, `${shop} code`, `${shop} gift card`],
      tells: `${usd(left)} left. Show its code at the till.`,
      part: `passes/${id}`,
    }));

export function createPasses(deps: SpendDeps & Pick<RoomDeps, 'read' | 'again'>): PassesPart {
  /** The newest word on single passes, for whoever it was said to: an open pass is asked about far more often than the list beside it. */
  const told = cell<{ readonly to: string; readonly passes: ReadonlyMap<string, { readonly pass: Pass; readonly asked: number }> }>();
  const { api, userId, read, again } = deps,
    pays = later(() => import('../../pay/spend.ts')),
    ask = async () => (await pays.get()).asksPay(api),
    whose = (get: Get): string => get(userId) ?? '',
    key = (user: string): string => `next-passes:${user}`,
    reading = (user: string) =>
      read(
        key(user),
        async (signal) => {
          const asked = (turn += 1),
            is = await api().scopedRest('people-pay', PASSES_LIST.path, PASSES_LIST.output, { method: PASSES_LIST.method, signal });
          return is.ok ? { ...is, data: { passes: is.data.passes, asked } } : is;
        },
        EVERY_MS,
        undefined,
        AWAY_MS,
      ),
    /** An answer for whoever asked. Somebody else may be signed in by now. */
    mine = async <T>(work: () => Promise<T>): Promise<T> => {
      const user = userId.read();
      if (user === null) throw new PassNo('Sign in first.');
      const is = await work();
      if (userId.read() !== user) throw new PassNo('Somebody else is signed in now.');
      return is;
    },
    all = (get: Get): Answer<readonly Pass[]> => {
      const user = get(userId);
      if (user === null) return { missing: 'unread', why: 'Sign in to see your passes.', over: true };
      const now = get(reading(user));
      if (now.data) {
        const { passes, asked } = now.data,
          newer = get(told),
          of = 'value' in newer && newer.value.to === user ? newer.value.passes : null,
          has = new Set(passes.map((one) => one.id)),
          isNewer = (one: { readonly asked: number } | undefined): boolean => !!one && one.asked > asked,
          value = [
            ...[...(of?.values() ?? [])].filter((one) => isNewer(one) && !has.has(one.pass.id)).map((one) => one.pass),
            ...passes.map((one) => {
              const is = of?.get(one.id);
              return is && isNewer(is) ? is.pass : one;
            }),
          ];
        return { value, at: now.at, ...(now.failure ? { late: true } : {}) };
      }
      return now.failure ? { missing: 'unread', why: 'Your passes can’t be read right now. We keep trying.' } : LOADING;
    },
    reread = (): void => {
      const user = userId.read();
      if (user !== null) again(key(user));
    };
  /** Codes that lie in this page, and nowhere on the device. They belong to whoever is signed in, and go with them. */
  const codes = new Map<string, { readonly pass: Pass; readonly code: string }>();
  let of = userId.read();
  const ours = (): typeof codes => {
    if (userId.read() !== of) codes.clear();
    of = userId.read();
    return codes;
  };
  userId.watch(() => {
    ours();
    told.set({ is: 'loading' });
  });
  const note = (pass: Pass, asked: number): Pass => {
    const to = userId.read(),
      now = told.read(),
      before = 'value' in now && now.value.to === to ? now.value.passes : null;
    if (to !== null && asked >= (before?.get(pass.id)?.asked ?? 0))
      told.set({ is: 'known', value: { to, passes: new Map([...(before ?? []), [pass.id, { pass, asked }]]) }, at: Date.now() });
    const has = ours().get(pass.id);
    if (has) codes.set(pass.id, { ...has, pass });
    return pass;
  };
  const look = (id: string): Promise<Pass | null> =>
    mine(async () => {
      const asks = await ask(),
        asked = (turn += 1),
        found = sure(await asks(PASSES_LIST)).passes.find((one) => one.id === id);
      if (found) {
        return note(found, asked);
      }
      // Offered, and not signed or not heard of yet.
      const spend = await asks(SPEND_READ, { id });
      if (!spend.ok && spend.code === 'personal_pay.not_found') return null;
      const { state, amount, agreed, payee, createdAt } = sure(spend),
        is = readAgreedPass(agreed);
      return is && { id, shop: payee, price: fromMinor(String(is.price)), face: amount, state, used: '0', left: '0', createdAt };
    });
  return {
    owner: userId,
    shops: async (): Promise<readonly PassShop[]> => sure(await (await ask())(PASS_SHOPS)).shops,
    buy: (id, asked) =>
      press(deps, async (one) => {
        const { shop, price, face } = asked,
          { createSpends } = await pays.get(),
          asks = await ask();
        sure(
          await asks(PASS_BUY, {}, { id, shop: shop.id, price, face }),
          'This can’t be reached right now. Nothing was paid. Try again in a moment.',
        );
        const done = await createSpends(deps, asks).sign(id, { amount: face, ours: '0', payee: shop.name, fits: isPass(asked) }, one);
        if ('refused' in done) throw new PassNo(done.words);
        reread();
      }),
    all: live(whose, all),
    look,
    code: (id) =>
      mine(async () => {
        const has = ours().get(id);
        if (has) return has.code;
        const pass = await look(id);
        if (pass?.state !== 'paid') throw new PassNo(WHY['pass_not_ready']);
        const { code } = sure(await (await ask())(PASS_CODE, { id }));
        // Signed out while it came: it is nobody's in this page.
        if (userId.read() === of) codes.set(id, { pass, code });
        return code;
      }),
    lies: (id) => ours().get(id) ?? null,
    used: (pass, used) =>
      mine(async () => {
        const is = sure(await (await ask())(PASS_USED, { id: pass.id }, { was: pass.used, used })),
          // A list that was asked for before this was saved may still bring what was left before.
          now = note(is, (turn += 1));
        reread();
        return now;
      }),
    left: live(whose, (get) => map(all(get), leftSays)),
    held: live(whose, (get) => map(all(get), heldOf)),
  };
}
