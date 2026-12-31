// A life whose waiting dollars earn. What is in savings is the same money as the wallet's: it may be spent, never twice, and never counted twice. The
// steps are the places where savings meet the rest: a payment, a move to Spending, two of them at once, everything turned off, a pool that can't pay.
import { Gap } from './parts.mjs';
import { move, payFriend, text } from './steps.mjs';
import { cents, until, wait } from './world.mjs';

const dollars = (n) => BigInt(Math.round(n * 1e6));
const near = (a, b) => (a > b ? a - b : b - a) <= 10_000n;
const now = (w) => w.me.saves('/overview');
const room = async (w) => {
  await w.me.t.page.goto('/my/savings');
  await w.me.t.settle();
  return w.me.t.page;
};
const quiet = (o) => o.moves.every((m) => m.state !== 'sending');
/** What our own app says of savings is held against the pool, at a moment when nothing is on its way. */
const same = async (w, s) => {
  const o = await now(w);
  return quiet(o) && o.savings !== null && near(cents(o.savings.worth), s.parts.savings);
};
const press = async (w, name) => (await room(w)).getByRole('button', { name }).first().click({ timeout: 20_000 });
const failsQuietly = async (what, run) => {
  try {
    await run();
  } catch (e) {
    return String(e.message);
  }
  throw new Error(`${what} went through`);
};

export const SAVINGS = [
  {
    name: 'they take some to their wallet',
    seconds: 60,
    run: ({ me }) => me.t.out(1501),
    after: (s) => s.parts.wallet === dollars(1500),
  },
  {
    name: 'they say that 100 stays ready, and the rest earns',
    seconds: 120,
    async run(w) {
      await w.kit.room('savings');
      const page = await room(w);
      const level = page.getByLabel('Stays ready in your wallet');
      await level.waitFor({ timeout: 40_000 }).catch(async () => {
        throw new Gap(`the savings page doesn't open: ${(await text(page.locator('main').first())).slice(0, 200)}`);
      });
      w.life.savings = (await now(w)).at.map((x) => x.toLowerCase());
      await until(
        'the switch can be pressed',
        async () => {
          await level.fill('100');
          return page.getByRole('button', { name: 'Switch on', exact: true }).isEnabled();
        },
        { seconds: 60, every: 1000 },
      );
      await page.getByRole('button', { name: 'Switch on', exact: true }).click();
    },
    after: (s) => s.parts.wallet === dollars(100) && near(s.parts.savings, dollars(1400)),
  },
  {
    name: 'a friend gets more than the wallet has',
    seconds: 90,
    run: ({ me, handle }) => payFriend(me, handle, 250, 'The boat'),
    after: (s) => s.parts['paid from the wallet'] === dollars(250) && s.parts['on its way'] === 0n,
  },
  {
    name: 'the wallet has its 100 again',
    seconds: 150,
    async run() {},
    after: (s) => near(s.parts.wallet, dollars(100)) && near(s.parts.savings, dollars(1150)),
  },
  {
    name: 'two windows pay out of the same savings at once',
    seconds: 120,
    async run(w) {
      // The day has 750 left, and each wants 400: one of them may have it.
      const { me, handle } = w;
      const page = await me.t.page.context().newPage();
      const other = { ...me, address: me.address, t: Object.assign(Object.create(me.t), { page, settle: () => wait(3000) }) };
      try {
        w.both = await Promise.allSettled([payFriend(me, handle, 400, 'First'), payFriend(other, handle, 400, 'Second')]);
        // Whoever came second hears it, and nothing of theirs goes later.
        await wait(20_000);
      } finally {
        await page.close();
      }
    },
    after: (s, w) => s.parts['paid from the wallet'] === dollars(650),
  },
  {
    name: 'some of the savings go to Spending',
    seconds: 150,
    async run({ me }) {
      await move(me, 'Your wallet', 'Spending', '100');
    },
    after: (s) => s.parts['Spending, free'] >= dollars(100),
  },
  {
    name: 'a month goes by',
    seconds: 60,
    async run(w) {
      const { savings } = await now(w);
      // The borrower pays 5 percent a year on what is lent, so no month brings more than half a percent.
      w.life.earns = { most: cents(savings.worth) / 200n };
      w.had = cents(savings.earned ?? '0');
      await press(w, /^A month goes by/);
    },
    after: async (s, w) => s.came_in.earned > w.had + 100_000n && same(w, s),
  },
  {
    name: 'the pool runs dry, and a payment out of it doesn’t half happen',
    seconds: 60,
    async run(w) {
      const { me, handle } = w;
      await press(w, /^Everything is lent out/);
      await until('nothing can come back', async () => (await now(w)).savings.canLeaveNow === '0', { seconds: 40, every: 1000 });
      const before = (await now(w)).savings.worth;
      w.words = await failsQuietly('a payment without money', async () => {
        const words = await payFriend(me, handle, 200, 'Too much');
        await wait(15_000);
        const o = await now(w);
        if (quiet(o) && o.savings.worth >= before) throw new Error(`refused after: ${words}`);
      });
      await press(w, /^Borrowers pay back/);
    },
    after: (s, w) => s.parts['on its way'] === 0n && same(w, s),
  },
  {
    name: 'they turn payments from their wallet off, and savings still come home',
    seconds: 150,
    async run(w) {
      await w.me.wallet('/off', {});
      await press(w, /^Switch off, and bring all of it back/);
    },
    after: async (s, w) => s.parts.savings === 0n && quiet(await now(w)),
  },
  {
    name: 'and nothing goes back in',
    seconds: 5,
    async run(w) {
      w.wallet = null;
      await wait(20_000);
    },
    after: (s) => s.parts.savings === 0n && s.parts.wallet > 0n,
  },
];
