// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const asked = vi.hoisted(() => ({ keys: [] as string[] }));
vi.mock('../../../features/trade/venue/shared-read', () => ({ askQuietly: (...keys: string[]) => void asked.keys.push(...keys) }));
const { followed, FOLLOWS_MS } = await import('./follows');

function box(first: string) {
  let now = first;
  const tells = new Set<() => void>();
  return {
    read: () => now,
    watch: (tell: () => void) => (tells.add(tell), () => void tells.delete(tell)),
    set(next: string) {
      now = next;
      for (const tell of [...tells]) tell();
    },
    many: () => tells.size,
  };
}
const spendOf = (figure: ReturnType<typeof box>) =>
  followed(figure, () => ['holds:ann', 'people:ann'], { part: (now) => (now === '…' ? null : now), tells: () => ['bills:ann'] });
const took = (): string[] => asked.keys.splice(0);
beforeEach(() => {
  vi.useFakeTimers();
  asked.keys.length = 0;
});
afterEach(() => vi.useRealTimers());

// Catches: a phone that goes on offering $951 after $800 was set aside for rent on the laptop, and a page that asks although nobody looks at it.
it('asks again within five seconds while somebody looks, once for all of them, and stops with the last', () => {
  const figure = box('951'),
    spend = spendOf(figure);
  vi.advanceTimersByTime(60_000);
  expect(took()).toEqual([]);
  expect(FOLLOWS_MS).toBeLessThan(5_000);
  const ends = [spend.watch(() => undefined), spend.watch(() => undefined)];
  vi.advanceTimersByTime(FOLLOWS_MS);
  expect(took()).toEqual(['holds:ann', 'people:ann']);
  ends[0]!();
  ends[0]!();
  vi.advanceTimersByTime(FOLLOWS_MS);
  expect(took()).toEqual(['holds:ann', 'people:ann']);
  ends[1]!();
  vi.advanceTimersByTime(60_000);
  expect(took()).toEqual([]);
  expect(figure.many()).toBe(0);
});
it('asks at once when they come back to the page, and for the bills when Spending changed', () => {
  const figure = box('…'),
    heard = vi.fn(),
    end = spendOf(figure).watch(heard);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(took()).toEqual(['holds:ann', 'people:ann']);
  figure.set('951');
  expect(took()).toEqual([]);
  figure.set('151');
  expect(took()).toEqual(['bills:ann']);
  expect(heard).toHaveBeenCalledTimes(2);
  end();
});
