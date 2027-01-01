// @vitest-environment node
import { agreedPassText } from '@intafaced/rail-kit';
import type { Pass } from '@intafaced/personal-pay-contract';
import { expect, it, vi } from 'vitest';
import type { SpendDeps } from '../../pay/spend.ts';
import type { RoomDeps } from '../index';
import { createPasses, heldOf, isPass, leftSays } from './index';

const partial = <T>(some: Partial<T>): T => some as T;
const shop = { id: 'grocer-one', name: 'Grocer One', about: '', min: '10', max: '100', step: null, amounts: ['10', '25', '50', '100'] };
const ID = 'a1b2c3d4-0000-4000-8000-000000000001';
const pass = (more: Partial<Pass> = {}): Pass => ({
  ...{ id: ID, shop: 'Grocer One', price: '23.47', face: '25', state: 'paid', used: '23.47', left: '1.53' },
  createdAt: '2027-01-01T15:00:00.000Z',
  ...more,
});
function room(answers: Readonly<Record<string, unknown>>) {
  let who: string | null = 'one';
  const heard = new Set<() => void>(),
    asked: string[] = [],
    userId = { read: () => who, watch: (tell: () => void) => (heard.add(tell), () => void heard.delete(tell)) },
    scopedRest: ReturnType<SpendDeps['api']>['scopedRest'] = async (_, path, output, how) => {
      asked.push(path);
      const is = answers[how?.method === 'POST' ? `POST ${path}` : path];
      return is === undefined || is instanceof Error
        ? { ok: false, reason: 'error', code: is?.message ?? 'personal_pay.not_found', message: '' }
        : { ok: true, data: output.parse(is) };
    },
    engine = createPasses(
      partial<SpendDeps & Pick<RoomDeps, 'read' | 'again'>>({
        api: () => partial<ReturnType<SpendDeps['api']>>({ scopedRest }),
        userId: userId as SpendDeps['userId'],
        again: vi.fn(),
      }),
    );
  return {
    engine,
    asked,
    be(next: string | null) {
      who = next;
      for (const tell of heard) tell();
    },
  };
}

// Catches: a service that puts another shop, price or worth into the text which the wallet signs.
it('signs only the pass that was read', () => {
  const read = { shop, price: '23.47', face: '25' },
    agreed = { shop: 'grocer-one', name: 'Grocer One', price: 2347n, face: 2500n };
  expect(isPass(read)(agreedPassText(agreed))).toBe(true);
  for (const other of [{ shop: 'coffee-two' }, { name: 'Grocer 0ne' }, { price: 2346n }, { face: 5000n }])
    expect(isPass(read)(agreedPassText({ ...agreed, ...other }))).toBe(false);
  expect(isPass(read)('{}')).toBe(false);
});
it('says what is left to the cent, on passes that still have something', () => {
  const all = [pass(), pass({ id: 'p2', shop: 'Coffee Two', left: '7' }), pass({ id: 'p3', left: '0' })];
  expect([leftSays(all), leftSays([pass()]), leftSays([pass({ left: '0' })])]).toEqual([
    '$8.53 left on 2 shop passes.',
    '$1.53 left on 1 shop pass.',
    null,
  ]);
  expect(heldOf(all).map(({ title, tells, part }) => [title, tells, part])).toEqual([
    ['Grocer One pass', '$1.53 left. Show its code at the till.', `passes/${ID}`],
    ['Coffee Two pass', '$7.00 left. Show its code at the till.', 'passes/p2'],
  ]);
});
// Catches: a code that is as good as cash, still in the page for whoever signs in next.
it('keeps a code for a page without a connection, and for nobody else', async () => {
  const { engine, asked, be } = room({ '/v1/passes': { passes: [pass()] }, [`/v1/passes/${ID}/code`]: { id: ID, code: 'SIM0001' } });
  expect(await engine.code(ID)).toBe('SIM0001');
  const before = asked.length;
  expect([await engine.code(ID), asked.length]).toEqual(['SIM0001', before]);
  expect(engine.kept(ID)).toEqual({ pass: pass(), code: 'SIM0001' });
  be('two');
  expect(engine.kept(ID)).toBeNull();
  be('one');
  expect(engine.kept(ID)).toBeNull();
});
it('asks for no code of a pass that isn’t paid, and a refusal says that nothing was paid', async () => {
  const { engine, asked } = room({ '/v1/passes': { passes: [pass({ state: 'returned', left: '0' })] }, 'POST /v1/passes': new Error('x') });
  await expect(engine.code(ID)).rejects.toThrow('This pass isn’t there.');
  expect(asked.filter((path) => path.endsWith('/code'))).toEqual([]);
  await expect(engine.buy('p9', { shop, price: '25', face: '25' })).rejects.toMatchObject({
    name: 'PassNo',
    message: 'This can’t be reached right now. Nothing was paid. Try again in a moment.',
  });
});
