/** Everything of mine that stands at a price: what it is called, how sure it is, and what dragging it would ask for. */
import { pulledTo } from '../../../base/trail.ts';
import { trailShown } from '../../../base/trail-same.ts';
import { alertStateShort, isOpen } from '../../../base/alerts.ts';
import { comesLate, endSays } from '../../../base/cover.ts';
import { madeInCents } from '../../../base/total.ts';
import type { Alert } from '../../../plug/markets.ts';
import type { PriceWhen, Wait, WaitLook } from '../../../plug/waits.ts';
import { add, cmp, div, mul, sub } from '../../../base/dec.ts';
import { waitingSize } from '../../../base/waiting-size.ts';
import type { Dec, Draft, Order, Position } from '../../../plug.ts';
import type { Held } from '../parts.ts';

export type MarkInk = 'last' | 'text' | 'warn' | 'up' | 'down' | 'risk' | 'draft';
export interface Mark {
  key: string;
  kind: 'last' | 'entry' | 'stop' | 'target' | 'liq' | 'order' | 'draft' | 'draft stop' | 'draft target' | 'alert' | 'wait' | 'even';
  value: Dec;
  name: string;
  /** The whole of it for a screen reader, where the name is short. */
  says?: string;
  /** Behind the name when there is room. */
  extra?: string;
  ink: MarkInk;
  /** Works at the exchange now. Everything else is drawn with a broken edge, so that nobody takes it for protection. */
  firm: boolean;
  drag: boolean;
  /** Over: a small mark on the scale, and its name only under the pointer. */
  quiet?: boolean;
  /** Where it still stands while the review asks about another price. */
  faint?: boolean;
  /** Of a ladder that isn't placed yet: the end of its price band that moves with this mark. */
  end?: 'from' | 'to';
  /** Can be taken back with one press: an order, an alert. */
  gone?: 'order' | 'alert' | 'wait';
  /** The price a thumb points at: it leads as the last one does, and says that it can be pulled. */
  thumb?: true;
  /** The length of the candle whose close it waits for. */
  closes?: string;
  id?: string;
}
// Use the whole trading term or its short form. A state, price direction or rung number must survive a narrow chart.
export function tagName(name: string, arrow: string, extra: string | undefined, fits: (label: string) => boolean): string {
  const full = arrow + name;
  if (extra && fits(`${full} ${extra}`)) return `${full} ${extra}`;
  if (fits(full)) return full;
  return full.replace(/\b[Tt]ake profit\b/, 'TP').replace(/^(↑ |↓ )?(\d+) more$/, '$1$2');
}

export interface Mine {
  position?: Position;
  /** The positions are old or couldn't be read. */
  unsure: boolean;
  orders: readonly Order[];
  alerts: readonly Alert[];
  waits: readonly Wait[];
  /** The one that is being typed. */
  typed: WaitLook | null;
  held: Held | null;
  cash(value: Dec): string;
  share(value: Dec): string;
  size(value: Dec): string;
  /** The nearest price that this market has. */
  step(value: Dec): Dec;
}

/**
 * Every order of the ladder in the ticket at its own price. The first and the last are the ends of the band, so those two can be pulled. An end keeps
 * its line, its key and its place in the list, also when it is pulled past the other one and becomes the last to be met. While the ladder can't be placed
 * the way it stands, its lines stay where they would be, and none of them says a size that nobody worked out.
 */
function rungsOf(d: Extract<Held['draft'], { do: 'ladder' }>, { rungs }: Held['preview'], m: Mine): Mark[] {
  // They are sent from the price outwards: a purchase starts at the upper end of the band, a sale at the lower one.
  const near = cmp(d.from, d.to) > 0 === (d.side === 'long') ? 'from' : 'to',
    far = near === 'from' ? 'to' : 'from',
    last = d.count - 1;
  const marks = Array.from({ length: d.count }, (_, i): Mark => {
    const end = i === 0 ? near : i === last ? far : null,
      along = () => add(d[near], div(mul(sub(d[far], d[near]), String(i), 'half-up'), String(last), 'half-up')),
      rung = rungs?.[i];
    return {
      key: end ? `draft-${end}` : `draft-rung-${i}`,
      kind: 'draft',
      value: end ? d[end] : (rung?.price ?? m.step(along())),
      name: `${d.side === 'long' ? 'Buy' : 'Sell'} ${i + 1}`,
      ...(rung ? { extra: m.size(rung.size) } : {}),
      ink: 'draft',
      firm: false,
      drag: end !== null,
      ...(end ? { end } : {}),
    };
  });
  return near === 'from' ? marks : marks.reverse();
}

/** What `endSays` says, short enough for a line's name. */
const LINE: Record<NonNullable<ReturnType<typeof endSays>>, string> = {
  'Below liq. price': 'below liq.',
  'Above liq. price': 'above liq.',
  'Too close to liq. price': 'at liq.',
  'Close to liq. price': 'near liq.',
};
export function marksOf(m: Mine): Mark[] {
  const out: Mark[] = [];
  const p = m.position;
  if (p) {
    out.push({
      key: 'entry',
      kind: 'entry',
      value: p.entry,
      name: 'Entry',
      extra: m.cash(madeInCents(p)),
      ink: 'text',
      firm: true,
      drag: !m.unsure,
    });
    const seen = new Set<string>();
    for (const g of p.guards ?? []) {
      seen.add(g.orderId);
      // Orders that stand at one price, such as a stop that was taken along with an added part, are one line for what they cover together.
      const alike =
        g.state === 'armed' ? p.guards!.filter((x) => x.kind === g.kind && x.state === 'armed' && cmp(x.trigger, g.trigger) === 0) : [g];
      if (alike[0] !== g) continue;
      const covers = add(...alike.map((x) => x.covers)),
        whole = cmp(covers, p.size) >= 0;
      const word = g.kind === 'stop' ? 'Stop' : 'Take profit';
      const sure = p.guardsRead === 'known';
      const first = (g.kind === 'stop' ? p.stop : p.target)?.orderId,
        only = alike.some((x) => x.orderId === first);
      // The liquidation comes first, or is about to: the line says so itself, and one that comes too late is never drawn as protection.
      const ends = g.kind === 'stop' && g.state === 'armed' && sure ? endSays(p, g.trigger) : null,
        late = ends !== null && comesLate(p, g.trigger);
      const name = !sure
        ? `${word}?`
        : {
            armed: ends ? `${word} ${LINE[ends]}` : word,
            waiting: `${word} waits`,
            asked: `${word} sent`,
            lost: `${word} lost`,
          }[g.state];
      out.push({
        key: g.orderId,
        id: g.orderId,
        kind: g.kind,
        value: g.trigger,
        name,
        ...(!whole && g.state === 'armed'
          ? { extra: m.share(div(covers, p.size, 'floor')) }
          : g.trail
            ? { extra: `trails ${trailShown(g.trail)}` }
            : alike.every((x) => x.rests === 'ours') && g.state === 'armed'
              ? { extra: 'our server' }
              : {}),
        ink: g.state === 'lost' || late ? 'risk' : g.kind === 'stop' ? 'warn' : 'up',
        firm: sure && g.state === 'armed' && !late, // a moved stop takes the place of every other, whichever of them was pulled
        drag: sure && (only || g.kind === 'stop' || alike.length === 1) && g.state === 'armed' && !alike.some((x) => x.rests === 'ours'),
      });
    }
    for (const kind of ['stop', 'target'] as const) {
      const e = p[kind];
      if (!e || seen.has(e.orderId)) continue;
      const sure = p.guardsRead !== 'unknown' && p.guardsRead !== 'old';
      out.push({
        key: e.orderId,
        id: e.orderId,
        kind,
        value: e.trigger,
        name: (kind === 'stop' ? 'Stop' : 'Take profit') + (sure ? '' : '?'),
        ...(e.covers ? { extra: m.share(e.covers) } : e.trail ? { extra: `trails ${trailShown(e.trail)}` } : {}),
        ink: kind === 'stop' ? 'warn' : 'up',
        firm: sure,
        drag: sure,
      });
    }
    if (p.liquidation) out.push({ key: 'liq', kind: 'liq', value: p.liquidation, name: 'Liq.', ink: 'risk', firm: true, drag: false });
  }
  for (const o of m.orders) {
    const role = o.role ?? (o.kind === 'stop' || o.kind === 'target' ? (o.closesOnly ? o.kind : 'entry') : 'entry');
    if (role !== 'entry') continue; // a stop or a target of the position stands there already
    const value = o.kind === 'limit' ? o.price : (o.trigger ?? o.price);
    if (!value) continue;
    const waits = o.trigger !== null && o.kind !== 'limit';
    const left = waitingSize(o);
    out.push({
      key: o.id,
      id: o.id,
      kind: 'order',
      value,
      name: (o.side === 'buy' ? 'Buy' : 'Sell') + (waits ? (o.side === 'buy' ? ' above' : ' below') : ''),
      extra: m.size(left),
      ink: o.side === 'buy' ? 'up' : 'down',
      firm: !waits,
      drag: o.kind === 'limit' || (waits && !o.closesOnly),
      gone: 'order',
    });
    for (const kind of ['stop', 'target'] as const) {
      const at = o[kind];
      if (at)
        out.push({
          key: `${o.id}-${kind}`,
          id: o.id,
          kind: 'order',
          value: at,
          name: kind === 'stop' ? 'Stop waits' : 'Take profit waits',
          ink: kind === 'stop' ? 'warn' : 'up',
          firm: false,
          drag: false,
        });
    }
  }
  const h = m.held;
  if (h) {
    if (h.draft.do === 'ladder') out.push(...rungsOf(h.draft, h.preview, m));
    else {
      const price = h.draft.when ?? (h.draft.kind === 'limit' ? h.draft.price : undefined);
      if (price)
        out.push({
          key: 'draft',
          kind: 'draft',
          value: price,
          name: h.draft.when ? 'Trigger' : 'Limit',
          ...(h.preview.size ? { extra: m.size(h.preview.size) } : {}),
          ink: 'draft',
          firm: false,
          drag: true,
        });
    }
    const stands = (kind: 'stop' | 'target', at: Dec) => p?.[kind] && cmp(p[kind].trigger, at) === 0;
    if (h.draft.stop !== 'none' && !stands('stop', h.draft.stop))
      out.push({ key: 'draft-stop', kind: 'draft stop', value: h.draft.stop, name: 'Stop', ink: 'warn', firm: false, drag: true });
    if (h.draft.target !== 'none' && !stands('target', h.draft.target)) {
      const parts = h.preview.targets ?? [];
      out.push({
        key: 'draft-target',
        kind: 'draft target',
        value: h.draft.target,
        name: 'Take profit',
        ...(parts[0] ? { extra: m.size(parts[0].size) } : {}),
        ink: 'up',
        firm: false,
        drag: true,
      });
      // The one the price meets first is pulled here; the others are typed.
      for (const [i, one] of parts.slice(1).entries())
        out.push({
          key: `draft-target-${i + 2}`,
          kind: 'draft target',
          value: one.at,
          name: `Take profit ${i + 2}`,
          extra: m.size(one.size),
          ink: 'up',
          firm: false,
          drag: false,
        });
    }
  }
  for (const a of m.alerts) {
    if (a.state === 'ended') continue;
    if (isOpen(a)) {
      // Nobody has said yet that it watches here, so it is as faint and broken as whatever isn't placed. The next pull goes after this one.
      out.push({
        key: `alert-${a.id}`,
        id: a.id,
        kind: 'alert',
        value: a.price,
        name: a.state === 'saving' ? 'Saving' : a.state === 'leaving' ? 'Going' : 'Not sure',
        says: `Alert ${alertStateShort(a)}`,
        ink: 'draft',
        firm: false,
        drag: a.state !== 'leaving' && !a.fresh,
        ...(a.state === 'leaving' || a.fresh ? {} : { gone: 'alert' as const }),
      });
      continue;
    }
    out.push({
      key: `alert-${a.id}`,
      id: a.id,
      kind: 'alert',
      value: a.price,
      name: a.state === 'rang' ? 'Alert rang' : a.state === 'watching' ? 'Alert' : 'Alert off',
      ink: a.state === 'watching' ? 'text' : 'draft',
      ...(a.state === 'watching' ? {} : { quiet: true }),
      firm: a.state === 'watching',
      drag: a.state === 'watching' || a.state === 'rang',
      gone: 'alert',
    });
  }
  const named = (w: PriceWhen) => (w.is === 'close' ? `${w.step} close` : 'Waits');
  for (const w of m.waits)
    // What isn't one price has no place on the scale of prices.
    if (w.state === 'waiting' && w.when.is !== 'watch')
      out.push({
        key: `wait-${w.id}`,
        id: w.id,
        kind: 'wait',
        value: w.when.price,
        name: named(w.when),
        ink: 'warn',
        firm: false,
        drag: true,
        gone: 'wait',
        ...(w.when.is === 'close' ? { closes: w.when.step } : {}),
      });
  const t = m.typed?.when;
  if (t && t.is !== 'watch')
    out.push({
      key: 'wait-typed',
      kind: 'wait',
      value: t.price,
      name: named(t),
      ink: 'warn',
      firm: false,
      drag: false,
      ...(t.is === 'close' ? { closes: t.step } : {}),
    });
  // The exit an order brings along stands once at its price: under the position's own one, or under the first that waits.
  return out.filter(
    (x, i) =>
      !x.name.endsWith(' waits') ||
      !out.some((y, j) => j !== i && (y.firm || j < i) && y.name.split(' ')[0] === x.name.split(' ')[0] && cmp(y.value, x.value) === 0),
  );
}

/** What letting go of a mark at another price asks for. Null: it isn't an order (a draft in the ticket, an alert). */
export function asks(mark: Mark, to: Dec, p: Position | undefined, now: Dec): Draft | null {
  if (mark.kind === 'order' && mark.id) return { do: 'change order', orderId: mark.id, price: to };
  if (!p) return null;
  const kind = mark.kind === 'entry' ? exitAt(p, to, now) : mark.kind;
  // Of several targets only the one in the hand moves, and one for a part goes on closing that part.
  const armed = p.guards?.filter((g) => g.kind === 'target' && g.state === 'armed') ?? [],
    own = armed.length > 1 || armed.some((g) => cmp(g.covers, p.size) < 0),
    of = kind === 'target' && mark.kind === 'target' && own && mark.id ? { of: mark.id } : {};
  if (kind === 'stop') return pulledTo({ ...p, mark: now }, to);
  if (kind === 'target') return { do: 'protect', market: p.market, stop: 'keep', target: to, ...of };
  return null;
}
/** Pulled out of the entry: on the losing side of the price now it is a stop, on the other side a target. */
export const exitAt = (p: Position, to: Dec, now: Dec): 'stop' | 'target' => (cmp(to, now) < 0 === (p.side === 'long') ? 'stop' : 'target');

/** How many times the risk: "2.4". Null when nothing is at risk. */
export const timesRisk = (result: Dec, risk: Dec | null): Dec | null => {
  if (!risk || cmp(risk, '0') === 0) return null;
  return div(result, risk.replace('-', ''), 'half-up');
};
