/**
 * The hand that moves money on a chart: stops, targets, orders and alerts, and a price for the ticket. It is the only part of a chart that holds the door to
 * the one review. The chart says where the hand is and draws what stands here; the chart and its drawing tools have neither the door nor the app's orders.
 */
import type { Alert } from '../../../plug/markets.ts';
import type { Wait, WaitLook } from '../../../plug/waits.ts';
import { cmp, toStep } from '../../../base/dec.ts';
import { money, percent, price as stepped } from '../../../base/format.ts';
import type { Dec, Draft, Market, Order, Plug, Position } from '../../../plug.ts';
import type { Hands, Held } from '../parts.ts';
import { aged } from '../protection.ts';
import { typedWait } from '../waits/typed.ts';
import { isWaking, onAwake } from '../waking.ts';
import { indexByMarket, val } from './by-market.ts';
import { type Mark, asks, exitAt, marksOf } from './marks.ts';
import type { Range } from './scale.ts';

/** What the hand needs of the chart it lies on. */
export interface Ground {
  readonly market: Market;
  /** The price orders are judged by. */
  mark(): Dec | undefined;
  exact(value: number): Dec;
  /** The prices on the screen: those that somebody chose, or the ones that fit. */
  prices(): Range | null;
  /** Prices that stand still, whatever the candles do. Null: they fit themselves again. */
  held(): Range | null;
  hold(prices: Range | null): void;
  /** So far pulled from `from`: the price there, and the scale that still shows it. */
  tugged(first: Range, from: number, by: number): { to: number; range: Range };
  /** What stands here is something else now. */
  remark(): void;
  redraw(): void;
  say(words: string): void;
}
export interface Drag {
  mark: Mark;
  from: Dec;
  to: Dec;
  y: number;
  /** Where the chart itself stood then. What opens or shuts above it moves the chart, and never the price in the hand. */
  over: number;
  moved: boolean;
  /** How the ticket hears of it. It is the one from the start until the hand lets go, whatever becomes of the ticket's draft on the way. */
  move: Held['move'] | undefined;
  /** The prices on the screen when the hand began, and now. They stand still in between, unless the hand goes past an edge. */
  scale?: { first: Range; now: Range };
}
interface Mine {
  position?: Position;
  unsure: boolean;
  orders: readonly Order[];
  alerts: readonly Alert[];
  waits: readonly Wait[];
  typed: WaitLook | null;
  held: Held | null;
}
const ordersForMarket = indexByMarket<Order>();

export class MoneyHand {
  private readonly on: Ground;
  private readonly plug: Plug;
  private readonly hands: Hands;
  private mine: Mine = { unsure: false, orders: [], alerts: [], waits: [], typed: null, held: null };
  private moving: Dec | null = null;
  private later = 0;
  private askedLate = 0;
  /** `back`: the prices that stand still if the answer is no, as before the hand took it. */
  private asked: { mark: Mark; to: Dec; as: Mark['kind']; back: Range | null } | null = null;
  private pulls: Drag | null = null;

  constructor(on: Ground, plug: Plug, hands: Hands) {
    this.on = on;
    this.plug = plug;
    this.hands = hands;
  }

  // ---------------------------------------------------------------- what stands here

  /** Follows what this person has on this market. Gives back how to stop. */
  follow(): () => void {
    const { plug, on } = this,
      { id } = on.market,
      ends: (() => void)[] = [];
    const follow = (live: { watch(f: () => void): () => void }, take: () => Partial<Mine>): (() => void) => {
      const heard = (): void => {
        this.mine = { ...this.mine, ...take() };
        on.remark();
      };
      heard();
      ends.push(live.watch(heard));
      return heard;
    };
    ends.push(
      onAwake(
        follow(plug.positions, () => {
          const k = plug.positions.read(),
            p = val(k)?.find((x) => x.market === id);
          return { unsure: k.is !== 'known', position: p && k.is === 'old' && !isWaking() ? aged(p) : p };
        }),
      ),
    );
    follow(plug.orders, () => ({ orders: ordersForMarket(val(plug.orders.read()), id) }));
    const alerts = plug.daily?.alerts,
      { waits } = plug;
    // An alert on funding, on a day's move or on liquidation has no price of its own, so it is no line here.
    if (alerts) follow(alerts, () => ({ alerts: (val(alerts.read())?.list ?? []).filter((a) => a.market === id && !('on' in a && a.on)) }));
    if (waits) follow(waits, () => ({ waits: (val(waits.read()) ?? []).filter((w) => w.market === id) }));
    follow(typedWait, () => {
      const typed = typedWait.read();
      return { typed: typed?.market === id ? typed : null };
    });
    this.takeHeld();
    ends.push(this.hands.held.watch(() => this.takeHeld()));
    return () => ends.forEach((end) => end());
  }
  /** What the ticket holds. One that goes while its line is in the hand stays until the hand lets go. */
  private takeHeld(): void {
    const h = val(this.hands.held.read()) ?? null,
      held = h?.draft.market === this.on.market.id ? h : null;
    if (!held && this.pulls?.mark.kind.startsWith('draft')) return;
    this.mine = { ...this.mine, held };
    this.on.remark();
  }
  get position(): Position | undefined {
    return this.mine.position;
  }
  /** Another price is proposed for the stop, beside the chart. */
  moveStop(value: Dec | null): void {
    this.moving = value;
    this.on.remark();
  }
  /** Everything that stands at a price. `mine`: whether this chart shows it. */
  marks(mine: boolean): Mark[] {
    const { market } = this.on,
      sized = (v: Dec): string => stepped(v, market.sizeStep);
    let marks = mine
      ? marksOf({
          ...this.mine,
          cash: (v) => money(v, { plus: true }).replace(/^([+−]?)/, '$1$'),
          share: (v) => percent(v, { plus: false, places: 0 }),
          size: (v) =>
            sized(v)
              .replace(/(\.\d*?)0+$/, '$1')
              .replace(/\.$/, ''),
          step: (v) => toStep(v, market.priceStep(v), 'half-up'),
        })
      : [];
    // On an account that somebody only looks at, a line stands where it stands: nothing moves it and nothing takes it away.
    if (this.plug.mode === 'watching') marks = marks.map((one) => ({ ...one, gone: undefined, drag: false }));
    if (this.moving) {
      marks = marks.filter((x) => x.kind !== 'stop' && x.kind !== 'draft stop');
      marks.push({
        key: 'moving-stop',
        kind: 'stop',
        value: this.moving,
        name: 'Stop · if hit',
        ink: 'warn',
        firm: false,
        drag: false,
      });
    }
    const a = this.asked;
    if (a && marks.some((x) => x.kind === a.as && cmp(x.value, a.to) === 0)) this.stands();
    return marks;
  }

  // ---------------------------------------------------------------- a line in the hand

  /** The line that is held now. */
  get drag(): Readonly<Drag> | null {
    return this.pulls;
  }
  /** It stays where the hand left it until the answer: yes, or Escape. */
  get unanswered(): Readonly<{ mark: Mark; to: Dec; as: Mark['kind'] }> | null {
    return this.asked;
  }
  /** What an entry becomes at the price it is pulled to: the trade's stop or its target. */
  becomes(d: Pick<Drag, 'mark' | 'to'>, now = this.on.mark()): Mark['kind'] {
    const p = this.mine.position;
    return d.mark.kind === 'entry' && p ? exitAt(p, d.to, now ?? d.to) : d.mark.kind;
  }
  /** The order that letting go there would ask for. Null: it asks for none. */
  would(d: Pick<Drag, 'mark' | 'to'>): Draft | null {
    return asks(d.mark, d.to, this.mine.position, this.on.mark() ?? d.to);
  }
  /** `asks`: the ticket hears of it only when the hand lets go. */
  take(mark: Mark, y: number, over = 0, asks = false): void {
    this.pulls = { mark, from: mark.value, to: mark.value, y, over, moved: false, move: asks ? undefined : this.mine.held?.move };
  }
  /** False: this line stands where it stands. */
  to(y: number, over = 0): boolean {
    const d = this.pulls;
    if (!d?.mark.drag) return false;
    d.moved = true;
    const to = this.tug(d, y + over - d.over);
    if (to !== d.to) {
      d.to = to;
      this.tell(d, to);
    }
    return true;
  }
  /** The price under the hand that pulls a mark, and the scale that shows it. */
  private tug(d: Drag, y: number): Dec {
    const first = d.scale?.first ?? this.on.prices();
    if (!first) return d.to;
    const { to, range } = this.on.tugged(first, Number(d.from), y - d.y);
    d.scale = { first, now: range };
    return this.on.exact(to);
  }
  /** What isn't placed yet stands in the ticket: that goes along with the hand. */
  private tell({ mark: m, move }: Drag, to: Dec): void {
    if (m.kind.startsWith('draft'))
      move?.(m.kind === 'draft stop' ? 'stop' : m.kind === 'draft target' ? 'target' : (m.end ?? 'price'), to);
  }
  /** The hand is off it, and nothing was asked. */
  letGo(): void {
    this.pulls = null;
    this.takeHeld();
  }
  /** The hand lets go there. `off`: on the small cross that takes it back. */
  drop(off: (m: Mark) => boolean): void {
    const d = this.pulls;
    this.letGo();
    if (!d) return;
    if (!d.moved) return d.mark.gone && off(d.mark) ? this.takeBack(d.mark) : this.press(d.mark);
    const s = d.scale;
    this.settle(d, s && (s.now.lo !== s.first.lo || s.now.hi !== s.first.hi) ? s.now : this.on.held());
  }
  /** Everything as before the hand took it. True: it had been moved. */
  cancel(): boolean {
    const d = this.pulls;
    if (d?.moved) this.tell(d, d.from);
    this.letGo();
    return !!d?.moved;
  }
  /** By the market's own step, for the keyboard. The price it stands at now, or null where it can't be moved. */
  nudge(m: Mark | undefined, by: number): Dec | null {
    if (!m?.drag) return null;
    const was = this.pulls?.mark.key === m.key ? this.pulls : null,
      from = was?.to ?? m.value,
      to = this.on.exact(Number(from) + by * Number(this.on.market.priceStep(from)));
    this.pulls = {
      mark: m,
      from: was?.from ?? m.value,
      to,
      y: 0,
      over: 0,
      moved: true,
      move: was ? was.move : this.mine.held?.move,
    };
    this.tell(this.pulls, to);
    return to;
  }
  /** Enter on a mark: what the keys moved is asked for, and one that stands still opens. The next key can arrive before the chart has painted the price just chosen. */
  enter(mark: Mark): boolean {
    const d = this.pulls;
    if (!d?.moved || d.mark.key !== mark.key) {
      this.press(mark);
      return false;
    }
    this.letGo();
    this.settle(d, this.on.held());
    return true;
  }

  // ---------------------------------------------------------------- the one door

  /**
   * A mark was let go at a price: the one review, or the alert moves, which its list shows in the same moment as being saved. The scale that the hand opened
   * for it stays, so that the line stays where it was let go. A double click, or the way back to the newest candle, fits the prices again.
   */
  private settle(d: Drag, held: Range | null): void {
    const { mark: m, to } = d,
      back = this.on.held();
    if (m.kind.startsWith('draft')) return this.on.hold(held);
    if (cmp(to, m.value) === 0) return;
    if (m.kind === 'alert' && m.id) {
      this.on.hold(held);
      return this.hear(this.plug.daily?.alerts.change(m.id, { price: to }));
    }
    if (m.kind === 'wait' && m.id) {
      this.on.hold(held);
      return this.hear(this.plug.waits?.change(m.id, { price: to }));
    }
    const draft = this.would(d);
    if (!draft) return;
    const stops = this.plug.preview(draft).problems.find((x) => x.weight === 'stops');
    if (stops) this.on.say(stops.words);
    else {
      this.asked = { mark: m, to, as: this.becomes(d), back };
      this.on.hold(held);
      this.hands.review(draft);
      window.clearTimeout(this.askedLate);
      this.askedLate = window.setTimeout(() => this.answered(false), 900); // no review opened
    }
  }
  private hear(answer: Promise<object> | undefined): void {
    void answer?.then((a) => {
      if ('refused' in a && 'words' in a) this.on.say(String(a.words));
    });
  }
  /** The review stands open. */
  asking(): void {
    window.clearTimeout(this.askedLate);
  }
  /** After a yes the mark waits for the new one to arrive, so that it never jumps back in between. */
  answered(yes: boolean): void {
    window.clearTimeout(this.askedLate);
    if (!this.asked) return;
    if (yes) this.askedLate = window.setTimeout(() => this.answered(false), 6000);
    else {
      this.on.hold(this.asked.back);
      this.asked = null;
    }
    this.on.redraw();
  }
  /** It was placed there: the line is where the hand left it, and so are the prices around it. */
  private stands(): void {
    window.clearTimeout(this.askedLate);
    this.asked = null;
    this.on.redraw();
  }
  private takeBack(m: Mark): void {
    if (!m.id) return;
    if (m.gone === 'order') this.hands.review({ do: 'cancel', orders: [m.id], market: this.on.market.id });
    else this.hear(m.gone === 'wait' ? this.plug.waits?.drop(m.id) : this.plug.daily?.alerts.remove(m.id));
  }
  /** A press on a mark opens what it belongs to. */
  press(m: Mark): void {
    const pos = this.mine.position,
      order = m.kind === 'order' ? this.mine.orders.find((o) => o.id === m.id) : undefined;
    if (m.kind === 'wait') this.hands.find?.(`waiting ${this.on.market.base}`);
    else if (order) this.hands.open(order);
    else if (pos && (m.kind === 'stop' || m.kind === 'target' || m.kind === 'entry')) this.hands.open(pos);
    else if (m.kind === 'last' || m.kind === 'liq') this.name(m.value);
  }
  /** Names a price for the ticket. */
  name(at: Dec): void {
    this.hands.press(this.on.market.id, at);
  }
  /** One that was pressed. `waits`: where a double click brings the view back, so that it doesn't also change the ticket. */
  pressed(at: Dec, waits: boolean): void {
    this.forget();
    if (waits) this.later = window.setTimeout(() => this.name(at), 230);
    else this.name(at);
  }
  /** It was the first half of a double click. */
  forget(): void {
    window.clearTimeout(this.later);
  }
  /** The chart is out of sight: nothing is held, and nothing that waits goes through any more. */
  rest(): void {
    window.clearTimeout(this.askedLate);
    this.forget();
    if (this.asked) {
      this.on.hold(this.asked.back);
      this.asked = null;
    }
    this.pulls = null;
  }
}
