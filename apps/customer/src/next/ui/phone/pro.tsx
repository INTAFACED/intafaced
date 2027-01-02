/**
 * The order page of Pro: the book beside the form, every kind of order, and the size counted in dollars, coins, a share or a loss. All of it is the desk's
 * own ticket (`usePlan`): the same rules, the same words for what is missing and the same order in the end. Here it is only drawn for one thumb.
 */
import { useLayoutEffect, useEffectEvent, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import { unsureIn, type Counts } from '../../base/command/field-number.ts';
import { slipSaid } from '../../base/slippage.ts';
import { noBetter } from '../../base/cents.ts';
import { div, sub, toPixel } from '../../base/dec.ts';
import { shownOpenSums } from '../../base/dollars.ts';
import { losesAt, winsAt } from '../../base/exits.ts';
import { when as at_ } from '../../base/locale.ts';
import { LOSS_SHARES } from '../../base/loss.ts';
import { oneLineOn } from '../../base/one-line.ts';
import { RISKS, riskOf } from '../../base/risk.ts';
import { stopCap, stopNoun } from '../../base/stop-words.ts';
import { needsAccount } from '../../base/ticket-terms.ts';
import { FIRST_TRAIL, trailBehind, TRAILS } from '../../base/trail.ts';
import { useLive } from '../../base/use-live.ts';
import type { Dec, Draft, Market, Side } from '../../plug.ts';
import { youCanUse } from '../columns/can-pay.ts';
import { DangerWords, useDanger } from '../columns/danger.tsx';
import { Fresh } from '../columns/fresh.tsx';
import { Face, plain, useKnown, useMarket, usePlug } from '../columns/kit.tsx';
import { useAsset, useDoor } from '../columns/pieces.tsx';
import { cash, many, pct, priced, tone } from '../columns/figure.ts';
import { OrderNote } from '../columns/note.tsx';
import { SpreadField, useSlips } from '../columns/spread.tsx';
import { MoreTargets, TargetList } from '../columns/target-list.tsx';
import { known } from '../columns/trail.ts';
import { WhichNumber } from '../columns/which-number.tsx';
import { DeskEvents, Engine, Shell, type DeskEventState } from '../desk/core.tsx';
import { DraftKeeper, makeDrafts, useDraftEpoch, type Drafts, type Typed } from '../desk/drafts.ts';
import { asMeant, RUNGS, shifted, usePlan, valid, type Plan } from '../desk/parts/plan.ts';
import { coverage } from '../desk/protection.ts';
import { costs, gets, makes } from './cents.ts';
import { Chips, End, Fact, GoBar, Tick, Top, useTyped } from './forms.tsx';
import { useOpens } from './opens.ts';
import { placeOf } from './place.ts';
import { ProBook } from './pro-book.tsx';
import { HoldSwitch, useHolds } from './pro-hold.tsx';
import { Pick } from './pro-pick.tsx';
import { ProSwitch } from './pro-switch.tsx';
import { usePro, type ProProps } from './pro-way.ts';
import { Slider } from './slider.tsx';
import { tick } from './touch.ts';
import './pro.css';

type Page = ProProps['page'];
/** Each side has an order of its own, as on the page without Pro. */
const seatOf = (side: Side): string => `phone-${side}`;
const IDLE: Draft = { do: 'cancel', orders: [] };
const BLANK: Omit<Typed, 'side'> = {
  sided: true,
  kind: 'market',
  size: null,
  unit: null,
  limit: null,
  stop: null,
  target: null,
  targetEnabled: false,
  when: null,
  lasts: 'rests',
  expiry: '',
  protect: null,
  reduce: false,
  laddered: false,
  from: null,
  to: null,
  count: RUNGS.first,
};
const NOBODY = { side: null, openedAt: null };
const put = (drafts: Drafts, market: string, typed: Typed): void =>
  drafts.keep(market, seatOf(typed.side), { typed, beside: NOBODY, heard: { limit: null, instruction: null } });
/** A page that already says what the order is (a sentence in Search, a warning, somebody's trade) is that order, and nothing older slips into it. */
function saidIn({ side, amount, risk, stop, target, at, when }: Page): Typed | null {
  if ([amount, risk, stop, target, at, when].every((x) => x === undefined)) return null;
  return {
    ...BLANK,
    side,
    kind: at ? 'limit' : 'market',
    size: (risk ?? amount) || null,
    unit: risk !== undefined ? (oneLineOn() ? 'loss' : 'risk') : amount ? 'quote' : null,
    limit: at ?? null,
    stop: stop && stop !== 'none' ? stop : null,
    protect: stop === 'none' ? false : null,
    target: target && target !== 'none' ? target : null,
    targetEnabled: !!target && target !== 'none',
    when: when ?? null,
  };
}

export function Pro({ page, at }: ProProps): JSX.Element {
  const plug = usePlug(),
    open = useOpens(),
    m = useMarket(page.market),
    unsent = known(useLive(plug.unsent?.all ?? NONE)),
    [drafts] = useState(() => {
      const all = makeDrafts(plug.unsent);
      if (unsent) all.load(unsent.of, unsent.orders);
      const said = saidIn(page);
      if (said) put(all, page.market, said);
      return all;
    }),
    [since] = useState(() => Date.now()),
    events = useMemo<DeskEventState>(() => ({ limit: null, accepted: null, instruction: null, drafts }), [drafts]);
  const nothing = (): void => {},
    shell = {
      page: 'desk' as const,
      market: page.market,
      ...events,
      connected: true,
      tell: nothing,
      go: nothing,
      popup: nothing,
      workspace: 'Trading' as const,
      layout: nothing,
      settings: { volume: false, rail: false, levels: false },
      setSettings: nothing,
      at: nothing,
      prepare: nothing,
      review: (d: Draft): void => {
        // As it is sent, an order that adds to a trade with a stop says whether the added part gets it too.
        open({ k: 'sure', draft: asMeant(d) }, at);
      },
    };
  return (
    <Engine.Provider value={plug}>
      <Shell.Provider value={shell}>
        <DeskEvents.Provider value={events}>
          <DraftKeeper />
          {m ? <Sides m={m} page={page} at={at} since={since} drafts={drafts} /> : <div className="sh-body pro" />}
        </DeskEvents.Provider>
      </Shell.Provider>
    </Engine.Provider>
  );
}
const NONE = { read: () => ({ is: 'loading' }) as const, watch: () => () => {} };

interface FormProps {
  m: Market;
  page: Page;
  at: number;
  /** What was written before this is from an earlier visit. */ since: number;
}
function Sides({ drafts, ...p }: FormProps & { drafts: Drafts }): JSX.Element {
  const [side, turn] = useState<Side>(p.page.side),
    epoch = useDraftEpoch();
  return (
    <Form
      key={`${epoch}:${side}`}
      {...p}
      side={side}
      other={(t) => {
        const next = side === 'long' ? 'short' : 'long';
        // How much and how go along to the other side. A price, a stop and a target were meant for this one.
        if (!drafts.read(p.m.id, seatOf(next)) && !t.selected)
          put(drafts, p.m.id, {
            ...BLANK,
            side: next,
            kind: t.kind,
            size: t.sizeText || null,
            unit: t.sizeText ? t.unit : null,
            lasts: t.lasts === 'maker only' ? 'maker only' : 'rests',
          });
        turn(next);
      }}
    />
  );
}
type Way = 'market' | 'limit' | 'stop' | 'ladder';
type Edit = 'price' | 'stop' | 'target';
/** Distances, in percent, with what a price is multiplied by to get there. */
const AWAY = {
  price: [
    ['0.5%', '1.005', '0.995'],
    ['1%', '1.01', '0.99'],
    ['2%', '1.02', '0.98'],
    ['5%', '1.05', '0.95'],
  ],
  stop: [
    ['1%', '1.01', '0.99'],
    ['2%', '1.02', '0.98'],
    ['3%', '1.03', '0.97'],
    ['5%', '1.05', '0.95'],
  ],
  target: [
    ['2%', '1.02', '0.98'],
    ['4%', '1.04', '0.96'],
    ['6%', '1.06', '0.94'],
    ['10%', '1.1', '0.9'],
  ],
} as const;
const far = (price: Dec | null | undefined, from: Dec | null | undefined): string =>
  price && from && valid(price) && valid(from) ? pct(sub(div(price, from, 'half-up'), '1'), 1) : '';
const EMPTY = 'Enter a size above zero';

function Form({ m, page, since, side: seat, other }: FormProps & { side: Side; other(t: Plan): void }): JSX.Element {
  const plug = usePlug(),
    t = usePlan(m, seatOf(seat)),
    { side, pos, quote: q, preview: v, selected } = t,
    a = useAsset(page.id),
    pro = usePro(plug),
    up = side === 'long',
    base = m.base,
    [edit, turn] = useState<Edit>('price'),
    /** Which end of a ladder the book fills next. */ [end, endTo] = useState<'from' | 'to'>('from'),
    /** The unit that stood there before a thumb took the slider: who types again means that one. */
    [slid, slides] = useState<Plan['unit'] | null>(null),
    door = useDoor(),
    visitor = needsAccount(useKnown(plug.who)),
    holds = useHolds(m, t);
  // The ticket begins on the side that is open here. This page was opened for the side that was pressed.
  const begin = useEffectEvent(() => {
    if (t.side !== seat) t.sideChange(seat);
    if (page.lever && !pos) t.pick({ leverage: String(page.lever) });
  });
  useLayoutEffect(() => begin(), []);

  const past = plug.replayAt !== undefined;
  const way: Way = t.ladder ? 'ladder' : t.when !== null && !selected ? 'stop' : t.kind,
    ways = [
      ['market', 'Market'],
      ['limit', 'Limit'],
      ...(!selected && (t.breaks || t.when !== null) ? ([['stop', 'Stop']] as const) : []),
      // A replay knows neither a book nor a ladder.
      ...(!selected && !past ? ([['ladder', 'Ladder']] as const) : []),
    ] as const,
    to = (next: Way): void => {
      if (next === way) return;
      tick(4);
      const post = t.lasts === 'maker only';
      if (next !== 'market') t.scheduleTo(null);
      t.wayTo(next === 'stop' ? 'stop entry' : next === 'market' ? 'market' : 'limit');
      if (next === 'ladder') t.ladderTo(true);
      else if (t.ladder) t.ladderTo(false);
      if (post && (next === 'limit' || next === 'ladder')) t.lastsFor('maker only');
      if (next !== 'market') turn('price');
      else if (edit === 'price') turn('stop');
    };
  /** A price out of the book. At the market there was none, so the order becomes a limit. */
  const take = (price: Dec): void => {
    if (t.ladder) {
      (end === 'from' ? t.fromTo : t.toTo)(price);
      endTo(end === 'from' ? 'to' : 'from');
    } else if (way === 'stop') t.waitFor(price);
    else {
      t.scheduleTo(null);
      t.kindTo('limit');
      t.limitTo(price);
    }
    turn('price');
  };
  const rests = t.kind === 'limit' && (!!selected || t.when === null),
    byLoss = !selected && (t.unit === 'loss' || t.unit === 'risk'),
    byShare = (selected ? t.closeIn : t.unit) === 'percent',
    from = t.when ?? t.starts ?? null,
    /** Against an open trade on the other side this order makes that one smaller before it opens anything. */
    against = pos && pos.side !== side && !selected ? pos : null;
  const sums = shownOpenSums(v),
    slips = useSlips(t.canSpread && !t.spread ? v : null),
    danger = useDanger(plug, t.draft ?? IDLE, m, false),
    s = losesAt(t.draft, v),
    wins = winsAt(v),
    /** How far the thumb stands along the slider for an amount that was typed: only its place, no figure that is said. */
    used = selected
      ? v?.size
        ? (toPixel(v.size) / toPixel(selected.size)) * 100
        : 0
      : sums.margin && t.free && valid(t.free)
        ? (toPixel(sums.margin) / toPixel(t.free)) * 100
        : 0,
    empty = (t.sizeText === '' || unsureIn(t.sizeText) !== null) && t.issue === EMPTY,
    issue = t.issue && !empty ? plain(t.issue) : null,
    targetAt = t.targets.fields.length > 0 ? null : t.targetValue || null,
    now = (what: Edit, [, above, below]: readonly [string, string, string], higher: boolean): Dec | '' => {
      const of = what === 'price' ? (q?.mark ?? null) : from;
      return of && valid(of) ? shifted(m, of, higher ? above : below) : '';
    };
  const chips = (what: Edit, higher: boolean): readonly (readonly [string, string])[] =>
    AWAY[what].map((x) => [`${higher ? '+' : '−'}${x[0]}`, now(what, x, higher)] as const);
  const typed = (x: string): void => {
    if (slid && !selected) {
      t.unitTo(slid);
      t.sizeTo(x);
      slides(null);
    } else t.typeSize(x);
  };
  const unitTo = (to: Plan['unit']): void => {
    // The same order counted the other way, in the figures the engine has for it.
    const next = to === 'base' ? v?.size : to === 'quote' ? v?.value && noBetter(v.value) : null,
      same = !byLoss && t.sizeText !== '' && next;
    slides(null);
    t.chooseUnit(to);
    t.sizeTo(same || '');
    if (to === 'loss' || to === 'risk') t.protectTo(true);
  };
  const stopName = stopCap(side);
  const exits = selected ? null : (
    <>
      {t.trail ? (
        <label className={`f-end p-trail${edit === 'stop' ? ' on' : ''}`} onPointerDown={() => turn('stop')}>
          <span>
            Trailing
            <small>{t.trailAt ? `from ${priced(m, t.trailAt)}` : ''}</small>
          </span>
          <Num
            label={`${stopName} distance`}
            value={t.trail.away}
            set={(away) => t.trailBy({ by: t.trail!.by, away })}
            focus={() => turn('stop')}
          />
          <Pick
            label="Distance in"
            value={t.trail.by}
            of={[
              ['percent', '%'],
              ['price', '$'],
            ]}
            set={t.trailUnit}
          />
        </label>
      ) : (
        <End
          name={stopName}
          on={edit === 'stop'}
          pick={() => turn('stop')}
          text={t.protect ? t.stopValue : ''}
          value={t.protect ? t.stopValue : ''}
          far={t.protect ? far(t.stopValue, from) : ''}
          set={(x) => {
            if (!x) return t.protect ? t.stopTo(x) : undefined;
            t.protectTo(true);
            t.stopTo(x);
          }}
          mark={q?.mark}
        />
      )}
      {t.spread ? null : (
        <End
          name="Take profit"
          on={edit === 'target'}
          pick={() => turn('target')}
          text={t.targets.fields.length > 0 ? (t.targets.draft?.target ?? '') : t.targetValue}
          value={t.targets.fields.length > 0 ? (t.targets.draft?.target ?? '') : t.targetValue}
          far={t.targets.fields.length > 0 ? `${t.targets.fields.length} prices` : far(t.targetValue, from)}
          set={(x) => {
            if (t.targets.fields.length > 0) return x ? t.targets.pull(x) : undefined;
            if (x === null) {
              t.enableTarget(false);
              return t.targetTo(null);
            }
            t.enableTarget(true);
            t.targetTo(x);
          }}
          mark={q?.mark}
        />
      )}
    </>
  );
  return (
    <>
      <div className="sh-body pro" data-way={way}>
        <Top
          face={<Face of={a?.symbol ?? page.id} share={a?.group === 'stock'} />}
          name={selected ? `Close ${base} ${selected.side}` : `${up ? 'Long' : 'Short'} ${a?.name ?? page.id}`}
          sub={
            pos
              ? `${pos.side === 'long' ? 'Long' : 'Short'} ${many(pos.size, 8)} open`
              : [`${m.maxLeverage ? `Up to ${m.maxLeverage}×` : ''}`, placeOf(plug, a, m.id)].filter(Boolean).join(', ')
          }
          market={m.id}
        />
        {t.keptFrom !== null && t.keptFrom < since && t.typed ? (
          <p className="f-say f-unsent">
            Unsent order from {at_(t.keptFrom)}
            <button
              type="button"
              className="f-cut"
              onClick={() => {
                t.startAgain();
                t.sideChange(seat);
              }}
            >
              Start again
            </button>
          </p>
        ) : null}
        <div className="f-tabs p-sides">
          {(['long', 'short'] as const).map((one) => (
            <button
              key={one}
              type="button"
              className={one === 'long' ? 'up' : 'down'}
              aria-pressed={!selected && side === one}
              onClick={() => {
                tick(4);
                if (selected) t.reduceTo(false);
                if (one !== side) other(t);
              }}
            >
              {one === 'long' ? 'Long' : 'Short'}
            </button>
          ))}
        </div>
        <div className="f-tabs p-ways" role="group" aria-label="Order type">
          {ways.map(([k, w]) => (
            <button key={k} type="button" aria-pressed={way === k} onClick={() => to(k)}>
              {w}
            </button>
          ))}
        </div>
        <div className={`p-two${past ? ' left alone' : pro.left ? ' left' : ''}`}>
          <div className="p-form">
            {t.ladder ? (
              <>
                {(['from', 'to'] as const).map((one) => (
                  <End
                    key={one}
                    name={one === 'from' ? 'From' : 'To'}
                    on={end === one}
                    pick={() => {
                      turn('price');
                      endTo(one);
                    }}
                    text={t[one]}
                    value={t[one]}
                    far={far(t[one], q?.mark)}
                    set={(x) => (one === 'from' ? t.fromTo : t.toTo)(x ?? '')}
                    mark={q?.mark}
                  />
                ))}
                <div className="p-count">
                  <span>Orders</span>
                  <button
                    type="button"
                    aria-label="One order fewer"
                    disabled={t.count <= RUNGS.fewest}
                    onClick={() => t.countTo(t.count - 1)}
                  >
                    −
                  </button>
                  <b>{t.count}</b>
                  <button type="button" aria-label="One order more" disabled={t.count >= RUNGS.most} onClick={() => t.countTo(t.count + 1)}>
                    +
                  </button>
                </div>
              </>
            ) : (
              <>
                {way === 'stop' ? (
                  <End
                    name="Trigger"
                    what="Trigger price"
                    on={edit === 'price'}
                    pick={() => turn('price')}
                    text={t.when}
                    value={t.when ?? ''}
                    far={far(t.when, q?.mark)}
                    set={(x) => t.waitFor(x ?? '')}
                    mark={q?.mark}
                  />
                ) : null}
                {t.kind === 'limit' ? (
                  <End
                    name="Limit"
                    what="Limit price"
                    on={edit === 'price' && way !== 'stop'}
                    pick={() => turn('price')}
                    text={t.ref ?? ''}
                    value={t.ref ?? ''}
                    far={far(t.ref, q?.mark)}
                    set={t.limitTo}
                    mark={q?.mark}
                  />
                ) : way === 'market' ? (
                  <div className="p-now">
                    <span>Est. fill</span>
                    <b>{priced(m, v?.price ?? (up ? (q?.ask ?? q?.mark) : (q?.bid ?? q?.mark)))}</b>
                  </div>
                ) : null}
              </>
            )}
            <div className={`p-size f-end${issue && v?.problems.some((x) => x.field === 'size' && x.weight === 'stops') ? ' wrong' : ''}`}>
              <div>
                <span>{selected ? 'Close' : byLoss ? 'Loss' : 'Size'}</span>
                {selected ? (
                  <Pick
                    label="Close in"
                    value={t.closeIn}
                    of={[
                      ['quote', m.quote],
                      ['base', base],
                      ['percent', '% of the trade'],
                    ]}
                    shows={t.closeIn === 'base' ? base : t.closeIn === 'percent' ? '%' : m.quote}
                    set={(to) => {
                      t.closeTo(to);
                      // The same coins stay. In dollars or percent they would be rounded, and could leave a crumb open.
                      t.sizeTo((to === 'base' && t.sizeText !== '' && v?.size) || '');
                    }}
                  />
                ) : (
                  <Pick
                    label="Size in"
                    value={t.unit}
                    of={[
                      ['quote', m.quote],
                      ['base', base],
                      ['percent', '% of max'],
                      t.offerLoss || t.unit === 'loss' ? (['loss', 'Loss at stop'] as const) : (['risk', 'Risk at stop'] as const),
                    ]}
                    shows={t.unit === 'base' ? base : t.unit === 'percent' ? '%' : byLoss ? '$' : m.quote}
                    set={unitTo}
                  />
                )}
              </div>
              <Num
                label={selected ? 'How much to close' : byLoss ? 'Loss' : 'Size'}
                value={t.sizeText}
                counts={t.sizeCounts}
                set={typed}
              />
              <small>
                {v?.size
                  ? (selected ? t.closeIn : t.unit) === 'base'
                    ? `≈ ${cash(v.value)}`
                    : `${many(v.size, 8)} ${base}`
                  : empty || !t.sizeText
                    ? ''
                    : '–'}
              </small>
            </div>
            <WhichNumber value={t.sizeText} pick={typed} unit={t.sizeCounts === 'dollars' ? '$' : base} />
            {byLoss ? (
              <Chips
                of={(t.unit === 'loss' ? LOSS_SHARES : RISKS.map((x) => [pct(x, 1, false).replace('.0%', '%'), x] as const))
                  .slice(0, 3)
                  .map(([w, x]) => [w, riskOf(t.a ?? null, x) ?? ''] as const)}
                on={t.sizeText}
                set={(x) => x && t.sizeTo(x)}
              />
            ) : (
              <Slider
                label={selected ? 'How much of the trade' : 'How much of the most you can use'}
                at={byShare ? (valid(t.sizeText) ? toPixel(t.sizeText) : 0) : used}
                set={(x) => {
                  if (selected) t.closeTo('percent');
                  else if (t.unit !== 'percent') {
                    slides(t.unit);
                    t.unitTo('percent');
                  }
                  t.sizeTo(x === 0 ? '' : String(x));
                }}
              />
            )}
            {exits}
            <div className="p-ticks">
              {rests ? (
                <Tick on={t.lasts === 'maker only'} set={(on) => t.lastsFor(on ? 'maker only' : 'rests')}>
                  Post only
                </Tick>
              ) : null}
              {rests && !selected && !t.ladder && t.ways?.once ? (
                <Tick on={t.lasts === 'now or never'} set={(on) => t.lastsFor(on ? 'now or never' : 'rests')}>
                  IOC
                </Tick>
              ) : null}
              {way === 'stop' ? (
                <Tick on={t.kind === 'limit'} set={(on) => t.kindTo(on ? 'limit' : 'market')}>
                  With a limit
                </Tick>
              ) : null}
              {pos ? (
                <Tick
                  on={!!selected}
                  set={(on) => {
                    slides(null);
                    t.reduceTo(on);
                  }}
                >
                  Reduce only
                </Tick>
              ) : null}
              {!selected && t.protect && t.offersTrail ? (
                <Tick
                  on={!!t.trail}
                  set={(on) => {
                    turn('stop');
                    t.trailBy(on ? FIRST_TRAIL : null);
                  }}
                >
                  Trailing stop
                </Tick>
              ) : null}
            </div>
            {selected ? null : <Lever t={t} m={m} />}
          </div>
          {past ? null : (
            <ProBook
              m={m}
              own={t.ladder ? null : way === 'stop' ? t.when : t.kind === 'limit' ? (t.ref ?? null) : null}
              stops={pos && coverage(pos).trigger ? coverage(pos).trigger! : null}
              take={take}
              left={pro.left}
              swap={() => {
                tick(4);
                pro.set({ left: !pro.left });
              }}
            />
          )}
        </div>
        {edit === 'price' && (way === 'limit' || way === 'stop') ? (
          <Distances name={way === 'stop' ? 'Trigger' : 'Limit'}>
            <Chips
              of={chips('price', selected ? selected.side === 'long' : way === 'stop' ? up : !up)}
              on={(way === 'stop' ? t.when : t.ref) ?? ''}
              set={way === 'stop' ? t.waitFor : t.limitTo}
              near
            />
          </Distances>
        ) : edit === 'stop' && !selected ? (
          <Distances name={t.trail ? 'Trails by' : stopName}>
            {t.trail ? (
              <Chips
                of={TRAILS.map((x) => [`${x}%`, x] as const)}
                on={t.trail.by === 'percent' ? t.trail.away : ''}
                set={(away) => t.trailBy({ by: 'percent', away })}
              />
            ) : (
              <Chips
                of={[...chips('stop', !up), ...(byLoss || pos?.stop ? [] : [['None', 'none'] as const])]}
                on={t.protect ? t.stopValue : 'none'}
                set={(x) => {
                  t.protectTo(x !== 'none');
                  t.stopTo(x === 'none' ? null : x);
                }}
                near
              />
            )}
          </Distances>
        ) : edit === 'target' && !selected && t.targets.fields.length === 0 ? (
          <Distances name="Take profit">
            <Chips
              of={[...chips('target', up), ['None', 'none'] as const]}
              on={t.targetValue || 'none'}
              set={(x) => {
                t.enableTarget(x !== 'none');
                t.targetTo(x === 'none' ? null : x);
              }}
              near
            />
          </Distances>
        ) : null}
        {t.trail && !selected ? <p className="f-say">{trailBehind(t.trail, side, (x) => priced(m, x))}. The exchange moves it.</p> : null}
        {!selected && !t.spread ? (
          <>
            {t.targets.fields.length > 0 ? (
              <TargetList targets={t.targets} near={q?.mark} parts={v?.targets} here={() => turn('target')} />
            ) : null}
            <MoreTargets targets={t.targets} at={targetAt} />
          </>
        ) : null}
        {t.canSpread && !byLoss ? (
          <SpreadField
            market={m}
            mark={q?.mark ?? null}
            size={v?.size ?? null}
            value={t.spread}
            slips={slips}
            change={(terms) => {
              t.scheduleTo(terms);
            }}
            protectedFills={t.protect}
          />
        ) : null}
        {v?.size ? (
          <div className="facts">
            {t.ladder
              ? v.rungs?.map((one, i) => (
                  <Fact key={one.price} name={`Limit ${i + 1} · ${priced(m, one.price)}`}>
                    {many(one.size, 8)} {base}
                  </Fact>
                ))
              : null}
            <Fact name="Order value">{cash(v.value)}</Fact>
            {selected ? (
              v.earns ? (
                <Fact name="Est. PnL after fee">
                  <span className={tone(v.earns.amount)}>{makes(v.earns.amount)}</span>
                </Fact>
              ) : null
            ) : (
              <>
                {/* An order that makes the open trade smaller opens nothing that a stop or a liquidation could end. */}
                {against && !s ? null : (
                  <Fact name={t.protect ? `At ${stopNoun(side)}, after fees` : stopName} warn={!t.protect && !against}>
                    {!t.protect ? 'none, all of it can go' : s ? <span className={tone(s)}>{makes(s)}</span> : '–'}
                  </Fact>
                )}
                {wins ? (
                  <Fact name={t.targets.fields.length > 1 ? 'At all take profits' : 'At take profit'}>
                    <span className={tone(wins)}>{makes(wins)}</span>
                  </Fact>
                ) : null}
              </>
            )}
            {way === 'market' && v.worst ? (
              <Fact name="Worst price">{[priced(m, v.worst), slipSaid(v)].filter(Boolean).join(' · ')}</Fact>
            ) : null}
            {v.fee ? <Fact name="Est. fee">{costs(v.fee)}</Fact> : null}
            {!selected && sums.margin != null ? <Fact name="Margin">{cash(sums.margin)}</Fact> : null}
            {!selected && !(against && !v.liquidation.after && !v.noLiquidationAfter) ? (
              <Fact name="Liq. price">
                {v.noLiquidationAfter ? 'None at this size' : v.liquidation.after ? priced(m, v.liquidation.after) : '–'}
              </Fact>
            ) : null}
            {!selected && sums.freeAfter !== null ? <Fact name="Available after">{gets(sums.freeAfter)}</Fact> : null}
          </div>
        ) : null}
        {against ? (
          <p className="f-say">
            You are {against.side} {many(against.size, 8)} {base}. This order makes that smaller first. To close it, take Reduce only.
          </p>
        ) : null}
        {t.warning && !issue ? <p className="f-say">{plain(t.warning)}</p> : null}
        <OrderNote market={m.id} held={pos ?? null} />
        <HoldSwitch m={m} />
        <div className="sh-end" />
      </div>
      <GoBar
        off={!!t.issue || !t.draft || !v}
        step={visitor ? (door ?? t.next) : t.next}
        press={t.submit}
        begins={t.begins}
        mode={<ProSwitch />}
        hold={holds?.button}
        beside={
          <>
            {danger && !issue ? (
              <DangerWords
                of={danger}
                names={{ line: 'f-say impact', mark: 'f-mark', cut: 'f-cut' }}
                take={(smaller) => {
                  if (smaller.size.in !== 'quote' && smaller.size.in !== 'base') return;
                  slides(null);
                  t.unitTo(smaller.size.in);
                  t.sizeTo(smaller.size.amount);
                }}
              />
            ) : null}
          </>
        }
        note={
          issue ? (
            <span className="warn">
              {issue}
              {t.fits ? (
                <button
                  type="button"
                  className="f-cut"
                  onClick={() => {
                    slides(null);
                    t.unitTo('quote');
                    t.sizeTo(t.fits!);
                  }}
                >
                  Use {cash(t.fits)}
                </button>
              ) : null}
            </span>
          ) : (
            (holds?.line ?? youCanUse(t.a, t.free))
          )
        }
        answer={
          issue ??
          holds?.line ??
          (v?.size ? (
            <>
              {many(v.size, 8)} {base}
              {!selected && t.protect && s ? (
                <>
                  , at the {stopNoun(side)} <i className={tone(s)}>{makes(s)}</i>
                </>
              ) : null}
            </>
          ) : null)
        }
      >
        <Fresh market={m.id}>Review</Fresh>
      </GoBar>
    </>
  );
}
const Distances = ({ name, children }: { name: string; children: ReactNode }): JSX.Element => (
  <div className="f-row p-away">
    <span>{name}</span>
    {children}
  </div>
);
/** A figure as it is typed. An iPhone with a comma on its keys means the same as one with a point. */
function Num({
  label,
  value,
  set,
  counts,
  focus,
}: {
  label: string;
  value: string;
  set(to: string): void;
  counts?: Counts | undefined;
  focus?: () => void;
}): JSX.Element {
  const n = useTyped(value, set, counts),
    ref = useRef<HTMLInputElement>(null);
  return (
    <input
      ref={ref}
      aria-label={label}
      value={n.value}
      placeholder="0"
      inputMode="decimal"
      autoComplete="off"
      spellCheck={false}
      enterKeyHint="done"
      onFocus={(e) => {
        focus?.();
        e.currentTarget.select();
      }}
      onChange={n.onChange}
      onBlur={n.left}
      onKeyDown={(e) => {
        if (e.key === 'Enter') ref.current?.blur();
      }}
    />
  );
}
const LEVERS = [1, 2, 3, 5, 10, 15, 20, 25, 30, 40, 50];
/** Leverage and margin. An open trade keeps what it has: changing that is an order of its own. */
function Lever({ t, m }: { t: Plan; m: Market }): JSX.Element {
  const most = m.maxLeverage || 1,
    all = [...new Set([...LEVERS, most, Number(t.lev)])].filter((x) => x >= 1 && x <= most).sort((a, b) => a - b);
  return (
    <div className="p-lever">
      <span>Leverage</span>
      {t.pos ? (
        <b>
          {t.pos.leverage}× {t.pos.marginMode}
        </b>
      ) : (
        <>
          <Pick
            label="Leverage"
            value={t.lev}
            of={all.map((x) => [String(x), `${x}×`] as const)}
            set={(leverage) => t.pick({ leverage })}
          />
          {m.isolatedOnly ? (
            <b>isolated</b>
          ) : (
            <Pick
              label="Margin mode"
              value={t.mode ?? 'cross'}
              of={[
                ['cross', 'Cross'],
                ['isolated', 'Isolated'],
              ]}
              {...(t.mode ? {} : { shows: 'Margin' })}
              set={(marginMode) => t.pick({ marginMode })}
            />
          )}
        </>
      )}
    </div>
  );
}
