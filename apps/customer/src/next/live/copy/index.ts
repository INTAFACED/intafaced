/** A public account of the real exchange as this person's play money (`plug/copy.ts`). Our service does it. This follows it and says how far it is. */
import {
  ACCOUNT_COPY_CLEAR,
  ACCOUNT_COPY_GET,
  ACCOUNT_COPY_READ,
  ACCOUNT_COPY_TAKE,
} from '@intafaced/contracts/trade-account-copy-procedures';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { Known } from '../../plug';
import type { Copied, CopyNow, CopyPart, Found } from '../../plug/copy';
import { cell } from '../cell';
import type { Store } from '../store';
import { ASKS, BY_KEY, failed, leftOf, lineOf, NO_WALLET, NOT_SENT, REFUSED, RESTLESS, turnedOf, type Reading, type View } from './words';

export interface CopyDeps {
  api(): ApiClient;
  /** Whose play-money account it is. */
  readonly owner: Store<{ readonly address: string | null; readonly unknown: boolean }>;
  /** Another account stands there now, so everything read of the one before is over. */
  changed(): void;
}

/** While it is being read, and while the copy is made behind it. */
const EVERY_MS = 300;
/** One answer that got lost says nothing. So many in a row do. */
const LOST_MOST = 5;

type Source = Pick<
  NonNullable<View['copy']>,
  'address' | 'at' | 'steady' | 'there' | 'here' | 'elsewhere' | 'left' | 'leftInAll' | 'turned'
>;
const sourceOf = (one: Source, reading: Reading | null) => ({
  address: one.address,
  byKey: reading?.byKey ? BY_KEY : null,
  others: reading?.others ?? [],
  at: Date.parse(one.at),
  restless: one.steady ? null : RESTLESS,
  there: one.there,
  here: one.here,
  elsewhere: one.elsewhere,
  left: one.left.map(leftOf),
  leftInAll: one.leftInAll,
  turned: one.turned.map(turnedOf),
  line: lineOf(one),
});

function foundOf(reading: Reading): Found | null {
  const { found } = reading;
  if (!found) return null;
  return {
    ...sourceOf(found, reading),
    dollars: found.dollars,
    trades: found.positions.map(({ symbol, leverage, ...trade }) => ({ ...trade, market: symbol, leverage: String(leverage) })),
    orders: found.orders.map(({ symbol, price, limit, placedAt, ...order }) => ({
      ...order,
      market: symbol,
      price: limit ? price : null,
      placed: Date.parse(placedAt),
    })),
    coins: found.coins,
  };
}

const running = ({ reading, copy, refused }: View): boolean =>
  reading !== null &&
  (reading.state === 'waiting' ||
    reading.state === 'reading' ||
    (reading.state === 'done' && refused === null && copy?.reading !== reading.id));

/** `pressed`: it was asked for on this page. A reading that failed on an earlier visit is no news any more. */
function nowOf(view: View, pressed: boolean): CopyNow {
  const { reading, copy, refused, traded } = view;
  if (reading && copy?.reading !== reading.id) {
    if (reading.state === 'waiting' || reading.state === 'reading') return { at: 'reading', ahead: reading.ahead };
    const found = foundOf(reading);
    if (found) {
      const other = refused === null || refused === 'has_traded' ? null : REFUSED[refused];
      return { at: 'read', found, asks: refused === 'has_traded' ? ASKS : null, refused: other };
    }
    if (pressed) return { at: 'failed', ...failed(reading), others: reading.others };
  }
  if (!copy) return { at: 'none' };
  const of = reading?.id === copy.reading ? reading : null;
  const { positions: trades, orders, coins, copiedAt } = copy;
  const made: Copied = { ...sourceOf(copy, of), copied: Date.parse(copiedAt), trades, orders, coins, touched: traded };
  return { at: 'copied', made, found: of && foundOf(of) };
}

export function createCopy({ api, owner, changed }: CopyDeps): CopyPart {
  const now = cell<CopyNow>();
  let whose: string | null = null;
  let view: View | null = null;
  let pressed = false;
  /** A newer press, or another person, makes every older answer late. */
  let turn = 0;
  let watching = 0;

  const say = (value: CopyNow) => now.set({ is: 'known', value, at: Date.now() });
  const show = (next: View) => {
    const before = view;
    view = next;
    say(nowOf(next, pressed));
    if (before && before.stands !== next.stands) changed();
  };

  /** Asks how far it is until nothing more happens by itself. */
  async function follow(mine: number, of: string): Promise<void> {
    for (let lost = 0; ;) {
      const answer = await api().call(ACCOUNT_COPY_GET, { owner: of });
      if (mine !== turn) return;
      if (answer.ok) {
        lost = 0;
        show(answer.data);
        if (!running(answer.data)) return;
      } else if ((lost += 1) >= LOST_MOST || !view) {
        if (pressed) say({ at: 'failed', why: 'not sent', words: NOT_SENT, others: [] });
        else now.set({ is: 'unknown', why: NOT_SENT });
        return;
      }
      await new Promise((go) => setTimeout(go, EVERY_MS));
      if (mine !== turn) return;
    }
  }

  /** Every call here may be sent twice and does its thing once. So a lost answer is looked up, and nothing is sent again by itself. */
  function press(send: (api: ApiClient, of: string) => Promise<ApiResult<View>>): void {
    look();
    const of = whose;
    pressed = true;
    if (of === null) return say({ at: 'failed', why: 'not sent', words: NO_WALLET, others: [] });
    const mine = ++turn;
    void send(api(), of).then((answer) => {
      if (mine !== turn) return;
      if (answer.ok) show(answer.data);
      if (!answer.ok || running(answer.data)) void follow(mine, of);
    });
  }

  /** Another person signed in, or another wallet: what was known belongs to somebody else. */
  function look(): void {
    const { address } = owner.read();
    if (address === whose) return;
    whose = address;
    view = null;
    pressed = false;
    const mine = ++turn;
    now.set({ is: 'loading' } satisfies Known<CopyNow>);
    if (address !== null) void follow(mine, address);
  }

  let stop: () => void = () => undefined;
  return {
    now: {
      read: now.read,
      watch(onChange) {
        if (watching++ === 0) {
          stop = owner.watch(look);
          look();
        }
        const own = now.watch(onChange);
        return () => {
          own();
          if (--watching === 0) stop();
        };
      },
    },
    read(from) {
      if (!('address' in from)) return;
      press((to, of) => {
        say({ at: 'reading', ahead: 0 });
        return to.call(ACCOUNT_COPY_READ, { owner: of, address: from.address.slice(0, 200) });
      });
    },
    copy() {
      const [reading, over] = [view?.reading, view?.traded ? view.stands : null];
      if (reading?.found) press((to, of) => to.call(ACCOUNT_COPY_TAKE, { owner: of, reading: reading.id, over }));
    },
    clear() {
      const one = view;
      if (one?.copy) press((to, of) => to.call(ACCOUNT_COPY_CLEAR, { owner: of, stands: one.stands, evenTraded: one.traded }));
    },
  };
}
