import type { OrderView, PrepareOrder, PreparedOrderView } from '@intafaced/partner-desk-contract';
import { describe, expect, it } from 'vitest';
import { lastOrder, type LastOrder } from './last-order.js';

/** One wish is one purchase, wherever the line dies between the press and the answer. */

const order = (limitPrice: string): PrepareOrder => ({ coin: 'BTC', side: 'buy', size: '0.02', limitPrice, tif: 'Ioc', reduceOnly: false });
type Cut = 'the question before the order' | 'its answer' | 'the order itself' | 'the answer to the order';

/** The service, as far as the page can tell: one order for each key, sent at most once, and a line that breaks where a test says. */
class Service {
  readonly orders = new Map<string, OrderView>();
  bought = 0;
  cut: Cut | null = null;
  private readonly byKey = new Map<string, string>();
  private broke(at: Cut): void {
    if (this.cut !== at) return;
    this.cut = null;
    throw new Error('INTAFACED can’t be reached right now.');
  }
  readonly api = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<unknown> => {
    if (path === '/v1/orders/prepare') {
      this.broke('the question before the order');
      const key = headers['idempotency-key']!;
      const id = this.byKey.get(key) ?? `id-${this.byKey.size + 1}`;
      this.byKey.set(key, id);
      if (!this.orders.has(id)) this.orders.set(id, { ...(body as PrepareOrder), id, state: 'prepared', inDoubt: false } as OrderView);
      this.broke('its answer');
      return { order: this.orders.get(id), attempt: 0 } as PreparedOrderView;
    }
    const id = path.split('/')[3]!;
    const now = this.orders.get(id)!;
    if (method === 'GET') return now;
    this.broke('the order itself');
    if (now.state === 'prepared') {
      this.bought += 1;
      this.orders.set(id, { ...now, state: 'filled' });
    }
    this.broke('the answer to the order');
    return this.orders.get(id);
  };
}

function open(service: Service) {
  const kept = new Map<string, LastOrder>();
  let keys = 0;
  /** The page, loaded once more in the same browser. */
  const load = () =>
    lastOrder({
      entries: { all: () => [...kept.values()], set: (key, entry) => kept.set(key, entry), remove: (key) => kept.delete(key) },
      alone: (run) => run(),
      api: service.api,
      newKey: () => `order:${(keys += 1)}`,
      sign: () => '0x',
    });
  return { load, kept };
}

describe.each<Cut>(['the question before the order', 'its answer', 'the order itself', 'the answer to the order'])(
  'the line dies at %s',
  (cut) => {
    // Catches: a page that offers to buy again as if nothing had happened, with a new price and so a second order.
    it.each([
      ['the page stays open', false],
      ['the page is loaded again', true],
    ])('%s: a second press, at another price, buys once in all', async (_what, again) => {
      const service = new Service();
      const { load } = open(service);
      let page = load();
      service.cut = cut;
      await expect(page.place(order('50500'))).rejects.toThrow('can’t be reached');
      if (again) page = load();
      // The line is back: the page reads the list of orders, and the price has moved.
      page.see([...service.orders.values()]);
      const got = await page.place(order('50612'));
      expect(got?.state).toBe('filled');
      expect(service.bought).toBe(1);
    });

    it('an order that may have left is told before another one is offered', async () => {
      const service = new Service();
      const { load } = open(service);
      const page = load();
      service.cut = cut;
      await page.place(order('50500')).catch(() => undefined);
      const mayHaveLeft = cut === 'the order itself' || cut === 'the answer to the order';
      page.see([...service.orders.values()]);
      expect(page.unclear() !== null).toBe(mayHaveLeft);
      if (!mayHaveLeft) return;
      const first = (await page.ask())!;
      expect(first).toMatchObject({ state: 'filled', limitPrice: '50500' });
      // However often it is asked, and also after its answer came: until it stood on the screen it is the only one.
      expect((await page.place(order('50612')))?.id).toBe(first.id);
      page.told(first);
      expect(page.unclear()).toBeNull();
      expect((await page.place(order('50700')))?.id).not.toBe(first.id);
      expect(service.bought).toBe(2);
    });
  },
);

// Catches: the answer arrives, the very next question fails, and the page still shows its Buy.
it('an answer that arrived and was never shown keeps the next press from buying again', async () => {
  const service = new Service();
  const page = open(service).load();
  const first = await page.place(order('50500'));
  expect((await page.place(order('50612')))?.id).toBe(first?.id);
  expect(service.bought).toBe(1);
});

// Catches: two windows of one person. The second shows what the first one bought, as if this press had bought it.
it('a press that finds the order of another window buys nothing, and says so; the next one buys', async () => {
  const service = new Service();
  const { load } = open(service);
  const [one, two] = [load(), load()];
  service.cut = 'the answer to the order';
  await one.place(order('50500')).catch(() => undefined);
  const found = (await two.place(order('50612')))!;
  expect([found.limitPrice, two.boughtNothing(), service.bought]).toEqual(['50500', true, 1]);
  two.told(found);
  expect((await two.place(order('50612')))?.limitPrice).toBe('50612');
  expect([two.boughtNothing(), service.bought]).toEqual([false, 2]);
});

it('one that is still in doubt can’t be told, whatever the page believes', async () => {
  const service = new Service();
  const page = open(service).load();
  service.cut = 'the answer to the order';
  await page.place(order('50500')).catch(() => undefined);
  page.told({ ...[...service.orders.values()][0]!, state: 'sent', inDoubt: true });
  expect(page.unclear()).not.toBeNull();
});

it('a refusal at the first try is the end of it: nothing left, and the next press is a new order', async () => {
  const service = new Service();
  const refusing = Object.assign(new Error('Too little money.'), { code: 'builder.below_minimum' });
  const { load, kept } = open(service);
  const page = load();
  const real = service.api;
  let refuse = true;
  Object.assign(service, {
    api: async (method: string, path: string, body?: unknown, headers?: Record<string, string>) => {
      if (refuse && path.endsWith('/submit')) throw refusing;
      return real(method, path, body, headers);
    },
  });
  const other = lastOrder({
    entries: { all: () => [...kept.values()], set: (key, entry) => kept.set(key, entry), remove: (key) => kept.delete(key) },
    alone: (run) => run(),
    api: service.api,
    newKey: () => `order:again:${kept.size}:${Math.random()}`,
    sign: () => '0x',
  });
  await expect(other.place(order('50500'))).rejects.toThrow('Too little money.');
  expect(page.unclear()).toBeNull();
  refuse = false;
  await other.place(order('50612'));
  expect(service.bought).toBe(1);
});
