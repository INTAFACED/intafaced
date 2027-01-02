import { randomBytes } from 'node:crypto';
import { toUnits, type Terms } from '@intafaced/money-contract';
import { expect, it } from 'vitest';
import { Service, USD } from './support/world.js';

/**
 * Any order of shared cards, payments for now and for later days, yeses, refunds and ends, over several days. Beside the service stands a second count, as
 * simple as it can be: quarter of an hour by quarter of an hour, what can have left in the 24 hours before. It says what fits, and the service has to say
 * the same: never more than the limit, and no to nothing that fits.
 */
const LIMIT = 200;
/** In hours. What is agreed to begins at a quarter past and ends at a quarter to, and something is asked at the full hour, so no two moments are close. */
interface Item {
  readonly terms: Terms;
  readonly units: number;
  from: number;
  readonly until: number;
  /** A card of theirs pays it. `yes`: with its owner's yes, so beside the card's limit. */
  readonly withCard: boolean;
  yes: boolean;
  promised: boolean;
  went: { readonly at: number; readonly card: Card | null } | null;
}
interface Card {
  readonly slot: string;
  limit: number;
  /** Signed for as much since the hour began, so it can still be brought to the network. */
  signed: number;
  over: boolean;
}

it.each(Array.from({ length: 16 }, (_, i) => i + 1))(
  'random days %i: the day never goes over, and whatever fits gets a yes',
  async (seed) => {
    const s = await Service.start({ behind: 780, env: { MONEY_DAY_MOST: '1000' } });
    try {
      let state = seed * 7_919;
      const roll = (many: number): number => (state = (state * 48_271) % 2_147_483_647) % many;
      const pick = <T>(all: readonly T[]): T => all[roll(all.length)] as T;
      const number = () => `0x${randomBytes(32).toString('hex')}`;
      const [me, mine, buyer, guest] = [s.someone(), s.wallet(), s.wallet(), s.someone()];
      for (const one of [mine, buyer]) s.give(one, '100000');
      await s.payer(me).day(String(LIMIT));

      let hour = 0;
      let made = 0;
      let settled = 0;
      const [items, cards, said]: [Item[], Card[], string[]] = [[], [], []];
      const at = (then: number) => new Date(Math.floor((Date.now() + (then - hour) * 3_600_000) / 1000) * 1000).toISOString();
      const termsOf = (units: number, more: Partial<Terms> = {}): Terms => ({
        key: `spend:${++made}`,
        amount: String(units),
        to: s.cards.shops,
        toUser: null,
        nonce: number(),
        validFrom: null,
        diesAt: at(hour + 0.75),
        what: { kind: 'purchase', title: 'Dinner', payee: 'Warung' },
        refunds: null,
        ...more,
      });
      const settle = async () => {
        settled++;
        await s.network.pass(32);
        await s.look();
      };
      const signs = async (one: Pick<Terms, 'nonce' | 'to' | 'amount' | 'diesAt'>, more: { yes?: true } = {}) => {
        const { nonce, to, amount, diesAt } = one;
        const coin = { chainId: 84_532, token: USD };
        const send = { from: 'signature' as const, coin, wallet: mine, nonce, to, amount, validFrom: null, diesAt, ...more };
        return (await s.leaves().ask({ userId: me, send })).no === null;
      };
      const take = async (terms: Terms) => (await s.door('people-pay').take({ userId: me, wallet: mine, takes: [terms] })).ok;

      /**
       * The second count: what can have left in the 24 hours before each moment from now on. `agreed`: all that is agreed to, also a payment with a card
       * that has no room for it by now.
       */
      const count = (all: readonly Item[], of: readonly Card[], agreed = true): number[] => {
        const sums: number[] = [];
        for (let then = hour + 0.125; then < hour + 220; then += 0.25) {
          const counts = (one: Item): boolean =>
            one.went === null ? hour < one.until && one.from <= then && then < one.until + 24 : then < one.went.at + 24;
          const now = all.filter(counts);
          const sum = (some: readonly Pick<Item, 'units'>[]) => some.reduce((a, { units }) => a + units, 0);
          const beside = sum(now.filter((one) => !one.withCard || one.yes));
          const took = now.filter((one) => one.withCard && !one.yes && one.went !== null);
          const goes = sum(now.filter((one) => one.withCard && !one.yes && one.went === null));
          const room = of
            .filter(({ over }) => !over)
            .map((card) => {
              const its = sum(took.filter((one) => one.went?.card === card));
              return Math.max(0, Math.max(card.limit, card.signed) - its);
            });
          const rest = sum(room.map((units) => ({ units })));
          sums.push(beside + sum(took) + (agreed ? Math.max(goes, rest) : rest));
        }
        return sums;
      };
      /** `able`: what can go by this word, which has to fit only where that is more than `before`. */
      const judge = (
        what: string,
        ok: boolean,
        after: readonly number[],
        able: readonly number[],
        before: readonly number[] = [],
      ): void => {
        said.push(`hour ${hour}: ${what}: ${ok ? 'yes' : 'no'}, ${Math.max(...after)} then`);
        expect(ok, said.join('\n')).toBe(after.every((units, i) => units <= LIMIT || Number(able[i]) <= (before[i] ?? 0)));
      };
      const live = () => cards.filter(({ over }) => !over);

      // Somebody paid them in their shop, so they have something to give back.
      const sale = termsOf(900, { key: 'sale:1', to: mine, toUser: me });
      expect((await s.door('get-paid').take({ userId: guest, wallet: buyer, takes: [sale] })).ok).toBe(true);
      await s.send(buyer, sale);
      await settle();

      const acts = {
        share: async () => {
          const old = roll(3) === 0 ? pick([undefined, ...live()]) : undefined;
          const [slot, limit] = [old?.slot ?? number(), pick([20, 50, 80, 100])];
          const next: Card = { slot, limit: old?.limit ?? 0, signed: Math.max(old?.signed ?? 0, limit), over: false };
          const moved = items.map((one) =>
            one.went && old && one.went.card === old ? { ...one, went: { at: one.went.at, card: next } } : one,
          );
          const after = (agreed: boolean) => count(moved, [...cards.filter((one) => one !== old), next], agreed);
          const ok = await signs({ nonce: slot, to: s.cards.address, amount: String(limit), diesAt: at(hour + 0.75) });
          judge(`${old ? 'another limit for a card' : 'a card'} of ${limit}`, ok, after(true), after(false), count(items, cards, false));
          if (!ok) return;
          s.cards.make(mine, slot, toUnits(String(limit)));
          if (old) Object.assign(old, { limit, signed: next.signed });
          else cards.push({ ...next, limit });
          await settle();
        },
        promise: async () => {
          const isLater = roll(2) === 0;
          const withCard = live().length > 0 && roll(2) === 0;
          const from = isLater ? hour + 20 + roll(90) + 0.25 : hour;
          const until = isLater ? from + 0.5 + roll(20) : hour + 0.75;
          const units = withCard ? pick([10, 20, 50, 80]) : pick([10, 50, 100, 100, 150, 200]);
          const terms = termsOf(units, {
            validFrom: isLater ? at(from) : null,
            diesAt: at(until),
            ...(withCard && { by: s.cards.address }),
          });
          const one: Item = { terms, units, from, until, withCard, yes: false, promised: true, went: null };
          const ok = await take(terms);
          judge(
            `${units}${withCard ? ' with a card' : ''}${isLater ? ` from hour ${from} to ${until}` : ''}`,
            ok,
            count([...items, one], cards),
            count([one], []),
          );
          if (ok) items.push(one);
        },
        yes: async () => {
          const open = items.filter((one) => one.withCard && !one.yes && one.promised && one.went === null && hour < one.until);
          const old = pick([undefined, ...open]);
          const terms = old?.terms ?? termsOf(pick([20, 60, 120]), { by: s.cards.address });
          const units = Number(terms.amount);
          const one: Item = old
            ? { ...old, yes: true, from: hour }
            : { terms, units, from: hour, until: hour + 0.75, withCard: true, yes: true, promised: false, went: null };
          const after = (agreed: boolean) => count([...items.filter((it_) => it_ !== old), one], cards, agreed);
          const ok = await signs({ ...terms, diesAt: at(one.until) }, { yes: true });
          judge(`a yes to ${units}${old ? ' that is promised' : ''}`, ok, after(true), after(false), count(items, cards, false));
          if (!ok) return;
          if (old) items.splice(items.indexOf(old), 1);
          // Now it may be promised, and counts once.
          if (!old && roll(2) === 0) {
            one.promised = await take(terms);
            judge(`and ${units} promised with it`, one.promised, count([...items, one], cards), count([one], []));
          }
          items.push(one);
        },
        goes: async () => {
          const one = pick(items.filter(({ went, promised, from, until }) => went === null && promised && from <= hour && hour < until));
          if (!one) return;
          const terms = { ...one.terms, validFrom: null, diesAt: at(hour + 0.75) };
          const before = s.usdc.units(mine as `0x${string}`);
          const card = one.withCard ? pick(live()) : null;
          if (one.withCard && !card) return;
          if (card) s.cards.pays(mine, card.slot, terms, toUnits(terms.amount), one.yes);
          else await s.send(mine, terms);
          await settle();
          const left = before - s.usdc.units(mine as `0x${string}`);
          if (left === 0n) return void said.push(`hour ${hour}: the card doesn’t pay ${one.units}`);
          expect(left).toBe(toUnits(terms.amount));
          one.went = { at: hour, card };
          said.push(`hour ${hour}: ${one.units} went`);
        },
        pastUs: async () => {
          const card = pick(live());
          if (!card) return;
          const terms = termsOf(pick([10, 20, 50, 100]), { by: s.cards.address });
          const before = s.usdc.units(mine as `0x${string}`);
          s.cards.pays(mine, card.slot, terms, toUnits(terms.amount));
          await settle();
          if (s.usdc.units(mine as `0x${string}`) === before) return;
          const units = Number(terms.amount);
          items.push({
            terms,
            units,
            from: hour,
            until: hour + 0.75,
            withCard: true,
            yes: false,
            promised: false,
            went: { at: hour, card },
          });
          said.push(`hour ${hour}: the card paid ${units} past us`);
        },
        goesBack: async () => {
          const terms = termsOf(pick([5, 50]), { to: buyer });
          const { nonce, to, amount, diesAt } = terms;
          const came = { from: buyer, nonce: sale.nonce };
          expect(await s.door('get-paid').givesBack({ userId: me, wallet: mine, nonce, to, amount, diesAt, came })).toEqual({ ok: true });
          // What goes back counts for no limit.
          expect(await signs(terms), said.join('\n')).toBe(true);
          said.push(`hour ${hour}: ${amount} goes back`);
          if (roll(2) === 0) await s.send(mine, { ...terms });
          await settle();
        },
        ends: async () => {
          const card = pick(live());
          if (!card || roll(2) === 0) return;
          s.cards.end(mine, card.slot);
          card.over = true;
          await settle();
          said.push(`hour ${hour}: a card of ${card.limit} ended`);
        },
        later: async () => {
          const hours = pick([1, 3, 11, 20, 23, 24, 25, 40]);
          const by = `${hours} hours`;
          const { sql } = s.running.app;
          const less = (name: string) => sql`${sql(name)} = ${sql(name)} - extract(epoch FROM ${by}::interval)::bigint`;
          await sql`UPDATE promises SET taken_at = taken_at - ${by}::interval, ${less('valid_from')}, ${less('dies_at')}, ${less('seen_at')}, ${less('other_at')} WHERE user_id = ${me}`;
          // The earliest first and one by one: the same word signed twice would else stand for a moment where the other one still is.
          for (const { id } of await sql`SELECT id FROM signatures WHERE user_id = ${me} ORDER BY dies_at, id`)
            await sql`UPDATE signatures SET at = at - ${by}::interval, ${less('valid_from')}, ${less('dies_at')}, ${less('went_at')} WHERE id = ${id}`;
          await sql`UPDATE refunds SET at = at - ${by}::interval, ${less('dies_at')}, ${less('went_at')} WHERE user_id = ${me}`;
          await sql`UPDATE card_payments SET ${less('at')} WHERE card IN (SELECT id FROM cards WHERE user_id = ${me})`;
          const slots = cards.map(({ slot }) => slot);
          s.cards.age(mine, slots, BigInt(hours) * 3_600n);
          hour += hours;
          for (const card of cards) card.signed = 0;
          await settle();
        },
      };
      const deck = [
        'share',
        'share',
        'promise',
        'promise',
        'promise',
        'promise',
        'yes',
        'yes',
        'goes',
        'goes',
        'pastUs',
        'goesBack',
        'ends',
        'later',
        'later',
      ] as const;
      for (let i = 0; i < 45 && settled < 21; i++) {
        await acts[pick(deck)]();
        expect(Math.max(...count(items, cards, false)), said.join('\n')).toBeLessThanOrEqual(LIMIT);
        // What the service says is used is the same as that count, for the day that begins now.
        const { used } = (await s.payer(me).open()).ward;
        expect(Number(used), said.join('\n')).toBe(Math.max(...count(items, cards).slice(0, 96)));
      }
      // And what really left, whenever one looks.
      for (let then = 0; then <= hour; then++) {
        const left = items.filter(({ went }) => went !== null && went.at <= then && then < went.at + 24);
        expect(
          left.reduce((a, { units }) => a + units, 0),
          said.join('\n'),
        ).toBeLessThanOrEqual(LIMIT);
      }
      expect(said.length).toBeGreaterThan(8);
    } finally {
      await s.stop();
    }
  },
);
