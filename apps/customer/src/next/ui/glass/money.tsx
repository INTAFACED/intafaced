import { Win } from '../rooms/payday/win.tsx';
/**
 * Money: where it lies and how it flows. The picture stays all the time; the form beside it is always ready, and what is typed there is poured in
 * the picture at once. Money that waits for the person stands above the form and is answered there.
 */
import { leads } from '../columns/can.ts';
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type JSX,
  type ReactNode,
} from 'react';
import { add, apportion, cmp, toPixel } from '../../base/dec.ts';
import { missingOf } from '../../base/elsewhere.ts';
import { linesElsewhere, useBeside, useElsewhere } from '../columns/beside.tsx';
import { KEPT_ROW, useKeptCount, useKeptSilent } from '../columns/doors.tsx';
import { useFrozen } from '../../base/frozen.ts';
import { useLive } from '../../base/use-live.ts';
import { KeepUsual } from '../../base/use-smaller-next.ts';
import type { Dec, Live } from '../../plug.ts';
import type { Gap, Place, Where } from '../../plug/money.ts';
import { gapLine, inCents, placesRead, pricesRead, tenthsText } from '../../base/total.ts';
import { Guard } from '../columns/guard.tsx';
import { freePart, heldName, leavesOf, useAllLeaves, useByName } from '../columns/leaves.ts';
import { SOME, Unread, useGap, useHad, useUnread, useWhy } from '../columns/state.tsx';
import { ColIs, HouseIs, Sign, seenOf, useKnown, useOpen, usePlug, type Col, type House, useSomeRead } from '../columns/kit.tsx';
import { cash } from '../columns/figure.ts';
import { PageOf, titleOf } from '../columns/pages.tsx';
import { ShutWallet, useShut } from '../columns/shut.tsx';
import { Simulated } from '../columns/simulated.tsx';
import { keyOf, known, paysOf, placePage, type Page } from '../columns/trail.ts';
import {
  Form,
  MoveCard,
  NAME,
  Review,
  Waits,
  draftOf,
  isEmpty,
  paysPeople,
  planOf,
  useCameFor,
  useTill,
  type Till,
} from './money-form.tsx';
import { Payday } from '../rooms/payday/index.tsx';
import { AskReferral } from '../rooms/referral.tsx';
import { useBillComes } from '../columns/bill-noted.ts';
import { BillsPane } from './money-bills.tsx';
import { Costs, Lately, Months, Years } from './money-lately.tsx';
import { takeOff } from './loan-off.ts';
import { CENT, Picture } from './money-picture.tsx';
import { GlassFromWallet } from '../from-wallet/glass.tsx';
import { usePay } from '../pay/here.ts';
import { GlassSpend } from '../spend/glass.tsx';
import { useSpend } from '../spend/said.ts';
import { usePayItem } from '../pay/acts.ts';
import { BetweenYou } from '../pay/between.tsx';
import { GlassPaid, GlassSurePay } from '../pay/glass.tsx';
import { useAsking } from '../pay/wallet-asks.tsx';
import { Pane } from './pool.tsx';
import { TO_PAYMENT } from './stage-money.tsx';
import { Stage, type RoomProps } from './stage.tsx';
import { useWould } from './would-is.ts';
import './money.css';

const NEVER: Live<never> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
/** What opens beside the picture. Anything else (a coin, a trade) rises over the room as it does at Home. */
const BESIDE: ReadonlySet<string> = new Set([
    'add',
    'people',
    'send',
    'shift',
    'suremoney',
    'move',
    'place',
    'line',
    'told',
    'activity',
    'taxes',
    'months',
    'done',
    'pay',
    'surepay',
    'paid',
  ]),
  FILLS: ReadonlySet<string> = new Set(['add', 'people', 'send', 'shift', 'pay']);
const WIDE = matchMedia('(min-width:2500px) and (min-height:1150px)'),
  VAST = matchMedia('(min-width:4200px) and (min-height:1150px)');
function useMedia(m: MediaQueryList): boolean {
  return useSyncExternalStore(
    (f) => {
      m.addEventListener('change', f);
      return () => m.removeEventListener('change', f);
    },
    () => m.matches,
  );
}
const HOME: Col = { lane: 'home', at: 0, pick: null, span: 1, rows: 26, next: null, from: null };

export function MoneyRoom({ trail, back, shut, ahead }: RoomProps): JSX.Element {
  const house = useContext(HouseIs),
    plug = usePlug(),
    last = trail.at(-1),
    over = !!last && !BESIDE.has(last.k),
    side = over ? undefined : last,
    places = useLive<readonly Place[]>(plug.money?.places ?? NEVER),
    gaps = useLive<readonly Gap[]>(plug.money?.gaps ?? NEVER),
    empty = isEmpty(known(places), known(gaps)),
    [t, set, fresh] = useTill(side, empty);
  useKnown(plug.money?.ways);
  useKnown(plug.holdings);
  // From a page beside the picture the next one opens after it; whatever rises over the room starts anew.
  const hand = useRef<HTMLDivElement>(null),
    now = side && keyOf(side);
  const inner = useMemo<House>(
    () => ({
      ...house,
      open: (lane, at, id, page, walk) => {
        // The move that stands open already, pressed in the list above it, stays the one for its payment.
        const same = page?.k === 'move' && side?.k === 'move' && page.id === side.id;
        house.open(page && !BESIDE.has(page.k) ? 'home' : lane, at, id, same ? side : page, walk);
        if (page && (FILLS.has(page.k) || keyOf(page) === now)) requestAnimationFrame(() => answer(hand.current));
      },
    }),
    [house, now, side],
  );
  const col = useMemo<Col>(() => ({ ...HOME, ...(trail.length ? { lane: 'stage', at: trail.length - 1 } : {}) }), [trail.length]),
    typed = useWould((x) => x.money),
    d = typed ?? (side?.k === 'suremoney' ? side.draft : draftOf(plug, t)),
    paying = usePaying(side),
    plan = !typed && paying ? planOf(plug, { ...t, ...paying }, null) : planOf(plug, t, d),
    opened = useKnown(side?.k === 'move' ? plug.money?.move(side.id) : undefined)?.id,
    waits = (useKnown(plug.money?.moves) ?? [])
      .filter((m) => m.needs && !m.endedAt)
      .sort((a, b) => Number(opened === b.id) - Number(opened === a.id));
  const wide = useMedia(WIDE),
    vast = useMedia(VAST),
    /** Three months side by side fill the widest screen. With fewer, the years stand beside them. */
    months = useKnown(ahead ? plug.money?.preparedStatements : plug.money?.statements)?.length ?? 0,
    /** Nothing of theirs has moved yet. */
    quiet = useKnown(plug.money?.activity({ what: 'money' }))?.lines.length === 0;
  const pays = paysOf(side),
    leave = (): void => (pays ? inner.open('home', 0, '', pays) : trail.length > 1 ? back(trail.length - 2) : shut());
  useCameFor(side, leave);
  // What waits is answered in its list here, and its row is gone while the wallet asks. So it is this room that they leave.
  useAsking();
  const form = !side || FILLS.has(side.k),
    pay = usePay(),
    people = form && !!pay && paysPeople(plug, t),
    /** Search brought a bill while the form for people stands here, which otherwise has the place of the bills. */ [noted, note] =
      useState(false),
    comes = useBillComes(),
    /** The form for people stays under its review, so that whoever goes back finds what they typed. */
    under = side?.k === 'surepay' && t.mode === 'send' && !t.outside,
    away = !!house.elsewhere?.({ room: 'money', part: 'move' }),
    pour = (from: Where, to: Where, text: string): void => {
      if (away) {
        house.open('home', 0, '', { k: 'shift', from, to });
        return;
      }
      shut();
      set({ mode: 'move', from, to, text });
    };
  if (comes && people && !noted) note(true);
  useEffect(() => {
    if (!people) note(false);
  }, [people]);
  return (
    <HouseIs.Provider value={inner}>
      <KeepUsual plug={plug} />
      <div className={`money${quiet ? ' quiet' : ''}`}>
        <Picture plan={plan} pour={pour} to={t.who?.address ?? null}>
          <Total />
        </Picture>
        {vast && quiet ? null : <Lately />}
        {vast ? (
          <div className="m-under">
            {quiet ? <Lately /> : null}
            <Months each ahead={!!ahead} />
            {months < 3 ? <Years /> : null}
          </div>
        ) : (
          <>
            <Months taxes={!wide} ahead={!!ahead} />
            {wide ? <Years /> : null}
          </>
        )}
        <div className="hand" data-rolls>
          {waits.length ? (
            <Pane className="m-waits" needs label="Waits for you">
              {waits.map((m) => (
                <Waits key={m.id} m={m} />
              ))}
            </Pane>
          ) : null}
          <Pane className="m-hand" edge={20} label="Move, send, add">
            {side && (!form || pays) ? (
              <button type="button" className="m-back" onClick={leave}>
                <Sign of="go" />
                {pays ? TO_PAYMENT : trail.length > 1 ? titleOf(plug, trail.at(-2)!) : 'Back'}
              </button>
            ) : null}
            <div className="m-scroll" ref={hand} key={form || under ? 'form' : keyOf(side!)}>
              <Guard>
                {form || under ? (
                  <div className="m-stays" hidden={!form}>
                    <ColIs.Provider value={HOME}>
                      {away ? (
                        <Doors />
                      ) : (
                        <Form
                          t={t}
                          set={set}
                          pays={pays}
                          unsure={fresh && (empty === true || places.is === 'loading' || gaps.is === 'loading')}
                        />
                      )}
                    </ColIs.Provider>
                    {/* In the card of the form and not beside it: one more card of its own shrank to nothing there, and the next one lay over its buttons. */}
                    <AskReferral plug={plug} on={UnderForm} />
                  </div>
                ) : null}
                {form ? null : <Beside page={side!} col={col} leave={leave} />}
              </Guard>
            </div>
          </Pane>
          {pay && form ? <BetweenYou mine={!people} /> : null}
          {form ? <GlassFromWallet /> : null}
          {form ? <Payday on={Pane} /> : null}
          {form ? <Win /> : null}
          {people && !vast ? (
            noted ? (
              <BillsPane />
            ) : null
          ) : (form && t.mode !== 'send') || (form && wide) || side?.k === 'suremoney' || side?.k === 'move' ? (
            <Costs under={form ? <BillsPane /> : null} />
          ) : form ? (
            <BillsPane />
          ) : null}
          {vast && months > 2 ? <Years tall /> : null}
        </div>
      </div>
      {over ? <Stage trail={trail} back={back} shut={shut} /> : null}
    </HouseIs.Provider>
  );
}
/**
 * Beside the review of a payment the picture shows what that one takes out, and not what still stands in a form. Beside the page of one that was sent it
 * shows nothing: the wallet already stands without it.
 */
function usePaying(page: Page | undefined): Pick<Till, 'mode' | 'outside' | 'paying'> | null {
  const draft = page?.k === 'surepay' ? page.draft : null,
    asked = usePayItem(draft?.do === 'answer' ? draft.item : '');
  if (!draft && page?.k !== 'paid') return null;
  return { mode: 'send', outside: false, paying: !draft ? null : 'amount' in draft ? draft.amount : (asked?.amount ?? null) };
}
/** A press that leads to what stands open already still answers: the cursor goes to the amount, or the card lights up once. */
function answer(hand: HTMLElement | null): void {
  const field = hand?.querySelector<HTMLElement>('[data-main]');
  if (field) field.focus({ preventScroll: true });
  else hand?.animate?.({ opacity: [0.35, 1] }, 260);
}
function UnderForm({ label, className, children }: { label: string; className?: string; children: ReactNode }): JSX.Element {
  return (
    <section className={`${className ?? ''} m-under`} aria-label={label}>
      {children}
    </section>
  );
}
/** The ways to move money, where another product of the house has them. */
function Doors(): JSX.Element {
  const open = useOpen(),
    plug = usePlug(),
    all: readonly (readonly [string, string, string, Page])[] = [
      ['in', 'Add money', 'Deposit from outside.', { k: 'add' }],
      ['person', 'Send', 'To any address.', { k: 'people' }],
      ['out', 'Withdraw', 'From trading to your wallet or an address.', { k: 'shift', from: 'trading', to: 'wallet' }],
    ];
  useKnown(plug.money?.ways);
  return (
    <div className="m-doors">
      {all
        .filter(([, , , to]) => leads(plug, to))
        .map(([sign, name, words, to]) => (
          <button key={name} type="button" onClick={() => open('', to)}>
            <Sign of={sign} />
            <span>
              <b>{name}</b>
              <small>{words}</small>
            </span>
            <Sign of="go" />
          </button>
        ))}
    </div>
  );
}
/** After a review the receipt takes its place, so that nobody goes back to a review that was sent. */
function Beside({ page, col, leave }: { page: Page; col: Col; leave: () => void }): JSX.Element {
  if (page.k === 'suremoney')
    return (
      <ColIs.Provider value={HOME}>
        <Review draft={page.draft} leave={leave} pays={page.pays ?? null} />
      </ColIs.Provider>
    );
  if (page.k === 'surepay' || page.k === 'paid')
    return (
      <ColIs.Provider value={page.k === 'paid' ? col : HOME}>
        {page.k === 'paid' ? (
          <GlassPaid key={page.id} id={page.id} leave={leave} />
        ) : (
          <GlassSurePay key={JSON.stringify(page.draft)} draft={page.draft} />
        )}
      </ColIs.Provider>
    );
  return (
    <ColIs.Provider value={col}>
      {page.k === 'move' ? (
        <MoveCard id={page.id} />
      ) : (
        <div className="columns">
          <PageOf page={page} />
        </div>
      )}
    </ColIs.Provider>
  );
}
/** One piece of all the money: where it lies, and whether it can leave. Every amount is the account's own, and together they are the sum. */
interface Slice {
  id: string;
  name: string;
  amount: Dec;
  is: 'free' | 'held' | 'way';
  /** It can be paid to somebody by name, and nowhere else before the network's own coin is there. */ byName?: true;
  /** What may leave of it, where that is a cent less than it is worth: it is said, and nobody is promised that cent. */ leaves?: Dec;
  /** What could leave when its place was last read: nobody promises it now. */ was?: true;
  /** Nobody holds it: it lies in their own wallet, and no way out of there begins here. */ stays?: true;
  /** It earns, and comes back by itself when they pay. */ earns?: true;
  /** The whole sentence, where the name is shorter. */ words?: string;
  /** In another wallet of theirs: it counts, and nothing of it can be used while this one is open. */ apart?: true;
  /** Beside a copied account: it stands in the list, and has no share of the total. */ aside?: true;
  to: Page;
}
/** The same name where seven parts stand beside each other on a small screen; the whole name stays in the title. */
const SHORT: Readonly<Record<string, string>> = {
  'Free in trading': 'Free',
  'Dollars in trading': 'Dollars',
  'Coins in trading': 'Coins',
  'Coins less your loan': 'Coins less loan',
  'Dollars less your loan': 'Less your loan',
  'Margin in use': 'Trades',
  'Behind your orders': 'Orders',
  'Wallet for orders': 'For orders',
};
/** What can leave. "Dollars in trading" is the name of all that lies there, on Home too, with what is behind the open trades. */
const FREE: Record<Where, string> = {
    trading: 'Free in trading',
    wallet: 'Your wallet',
    spending: 'Spending',
    savings: 'Savings',
    protected: 'Protected money',
    ideas: 'Ideas and copies',
    orders: 'Wallet for orders',
  },
  ALL: Record<Where, string> = { ...FREE, trading: 'Dollars in trading' };
function useSlices(): readonly Slice[] {
  const plug = usePlug(),
    places = useKnown(plug.money?.places) ?? [],
    holdings = useSomeRead(plug.holdings),
    moves = useSomeRead(plug.money?.moves),
    gaps = useKnown(plug.money?.gaps) ?? [],
    elsewhere = useElsewhere(plug),
    byName = useByName(places.find((p) => p.where === 'wallet')),
    frozen = useFrozen(plug),
    /** While a place or a price is missing there is no sum for the parts to come to. */ even =
      places.every((p) => p.aside || p.read !== 'unknown') && pricesRead(gaps),
    all: Slice[] = [];
  for (const p of places) {
    const worth = even ? freePart(p) : p.mayLeave;
    all.push({
      id: p.where,
      name: FREE[p.where],
      amount: worth,
      ...(worth === p.mayLeave ? {} : { leaves: p.mayLeave }),
      is: 'free',
      ...(leavesOf(p, gaps).now && !frozen ? {} : { was: true as const }),
      ...(p.aside ? { aside: p.aside } : {}),
      to: p.where === 'trading' ? { k: 'shift', from: 'trading', to: 'wallet' } : placePage(p.where),
    });
    if (byName && p.where === 'wallet')
      all.push({
        id: 'wallet-by-name',
        name: cmp(p.mayLeave, '0') > 0 ? 'Paid by name' : FREE.wallet,
        amount: byName.part,
        ...(byName.part === byName.amount ? {} : { leaves: byName.amount }),
        is: 'free',
        byName: true,
        ...(p.aside ? { aside: p.aside } : {}),
        words: `You can pay it to somebody by name. ${byName.needs}`,
        to: { k: 'pay' },
      });
  }
  for (const p of places) {
    const loan = p.stuck.find((x) => x.why === 'loan');
    for (const x of byName && p.where === 'wallet' ? byName.stuck : p.stuck) {
      if (x === loan) continue;
      all.push({
        id: `${p.where}-${x.why}-${x.words}`,
        name: heldName(byName && p.where === 'wallet' ? { mayLeave: byName.amount } : p, x) ?? ALL[p.where],
        amount: x.amount,
        is: 'held',
        ...(p.where === 'orders' ? { stays: true as const } : {}),
        ...(p.where === 'savings' ? { earns: true as const } : {}),
        ...(p.aside ? { aside: p.aside } : {}),
        words: x.words,
        to: placePage(p.where),
      });
    }
    if (loan) takeOff(loan.amount, p.where, all);
  }
  holdings
    .filter((h) => h.onItsWay && h.value)
    .forEach((h, i) => {
      const m = moves.find((x) => !x.endedAt && x.asset === h.asset && x.to.where === h.where);
      all.push({
        id: `way-${h.where}-${h.asset}-${i}`,
        name: 'On its way',
        amount: inCents(h)!,
        is: 'way',
        ...(h.aside ? { aside: h.aside } : {}),
        words: `On its way to ${NAME[h.where].toLowerCase()}`,
        to: m ? { k: 'move', id: m.id } : { k: 'activity' },
      });
    });
  // None of it can be used from here: who wants to opens that wallet.
  for (const x of elsewhere.flatMap(linesElsewhere))
    if (x.amount !== null)
      all.push({ id: x.id, name: x.name, amount: x.amount, is: x.id.endsWith('-way') ? 'way' : 'held', apart: true, to: { k: 'worth' } });
  return all.filter((x) => toPixel(x.amount) >= CENT);
}
const SAYS = { held: 'held', earns: 'earns', way: 'coming', stays: 'stays there' } as const,
  /** `kept`: their limit or a stop holds it back from others, and between their own places it moves. */
  says = ({ is, was, leaves, byName, stays, earns, apart }: Slice, brief: boolean, kept: boolean): string =>
    is !== 'free'
      ? apart && is === 'held'
        ? 'not open'
        : SAYS[stays ? 'stays' : earns ? 'earns' : is]
      : byName
        ? `${leaves ? `${cash(leaves)} ` : ''}${brief || kept ? 'by name' : 'can be paid by name'}`
        : `${leaves ? `${cash(leaves)} ` : ''}${was ? 'could' : 'can'} ${kept && !was ? 'move' : brief ? 'go' : 'leave'}`;
/** The sum, and one bar of all of it: first what can leave now, then what is held and by what. */
function Total(): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    a = useKnown(seenOf(plug).account),
    may = useAllLeaves(),
    wallet = useKnown(plug.money?.places)?.find((p) => p.where === 'wallet' && !p.aside),
    byName = useByName(wallet),
    gaps = useKnown(missingOf(plug)) ?? [],
    unread = useUnread(),
    /** One calm line for all places that don't answer. What may leave one of them isn't said a second time. */ others = gaps.filter(
      (g) => !unread.some((x) => x.id === g.id) && !(unread.length && g.id.startsWith('leaves-')),
    ),
    why = useWhy('Your account', plug.account, plug.holdings),
    shut = useShut(plug),
    had = useHad(),
    gap = useGap(plug.account),
    beside = useBeside(plug, true),
    unkept = useKeptCount(plug) === 0,
    silentKept = useKeptSilent(plug),
    { leave } = useContext(HouseIs),
    passes = useKnown(plug.more?.goes)?.find((one) => one.room.name === 'passes'),
    slices = useSlices(),
    counted = slices.filter((x) => !x.aside),
    total = counted.reduce<Dec>((n, x) => add(n, x.amount), '0'),
    sum = toPixel(total) || 1,
    /** While a place or a price is missing, nobody knows what share of all of it the others are. */ split =
      placesRead(useKnown(plug.money?.places) ?? []) && pricesRead(gaps),
    /** In tenths of a percent, given out together: rounded one by one they could come to 99.9%. */ tenths = split
      ? apportion(
          counted.map((x) => x.amount),
          1000,
        )
      : null,
    shares = new Map(counted.map((x, i) => [x, tenths?.[i]] as const)),
    share = (x: Slice): string => {
      const n = shares.get(x);
      return n === undefined ? '' : `${tenthsText(n, x.amount, total)}, `;
    },
    [whole, cents] = (a?.everything ? cash(a.everything) : gap).split('.');
  const spend = useSpend(),
    /** "You can spend" says beside it what trading can add, so the bar doesn't say a third time what can go. */ quiet = (
      x: Slice,
    ): boolean => !!spend && !x.aside && x.is === 'free' && !x.byName;
  const parts = (
    <>
      <div className="m-all">
        <h2>{had ?? (unread.length ? SOME : 'Everything you have')}</h2>
        <strong>
          {whole}
          {cents ? <i>{`.${cents}`}</i> : null}
        </strong>
        <Simulated plug={plug} />
        <p>
          {shut ? (
            <ShutWallet next={shut} />
          ) : (
            (why ??
            (had
              ? ' '
              : may && !spend
                ? may.now
                  ? may.kept
                    ? cmp(may.amount, '0') > 0
                      ? `${cash(may.amount)} of it can move between your own accounts now`
                      : byName && cmp(may.kept.left, '0') > 0
                        ? `${cash(may.kept.left)} of it can be paid by name now`
                        : ' '
                    : byName
                      ? cmp(may.amount, '0') > 0
                        ? `${cash(may.amount)} can leave now, ${cash(byName.amount)} more by name`
                        : `${cash(byName.amount)} of it can be paid by name now`
                      : `${cash(may.amount)} of it can leave now`
                  : `${may.label}: ${cash(may.amount)}`
                : a && !a.everything
                  ? 'Total unknown here yet.'
                  : ' '))
          )}
        </p>
        {may?.kept && !spend && !had && !why && !shut ? <p className="m-kept">{may.kept.words}</p> : null}
        {beside ? <p>{beside}</p> : null}
        {unkept ? (
          <button type="button" className="m-kept-row" onClick={() => open('', KEPT_ROW.to)}>
            <Sign of="shield" />
            <span>
              {KEPT_ROW.name}: {KEPT_ROW.does.toLowerCase()}
            </span>
            <em>{KEPT_ROW.press}</em>
          </button>
        ) : null}
        {silentKept ? (
          <button type="button" className="m-kept-row" onClick={() => open('', { k: 'account', act: { do: 'kept money' } })}>
            <Sign of="shield" />
            <span>
              {KEPT_ROW.name}: {KEPT_ROW.silent.toLowerCase()}
            </span>
            <em>Turn on</em>
          </button>
        ) : null}
        {passes && leave ? (
          <button type="button" className="m-kept-row" onClick={() => leave({ room: 'more', part: 'passes' })}>
            <Sign of="card" />
            <span>{passes.now}</span>
            <em data-verb>Open</em>
          </button>
        ) : null}
        {unread.length > 1 ? (
          <p>
            <Unread all={unread} />
          </p>
        ) : null}
        {(unread.length > 1 ? others : [...unread, ...others])
          .filter((g) => !(shut && g.unconnected))
          .map((g) => (
            <p key={g.id} className="warn">
              {gapLine(g)}
            </p>
          ))}
      </div>
      {spend?.whole ? <GlassSpend said={spend} /> : null}
      {slices.length ? (
        <div className="m-lies" style={{ '--parts': slices.length } as CSSProperties}>
          <div className="m-tube" aria-hidden>
            {counted.map((x, i) => (
              <i key={x.id} className={x.is} style={{ flexGrow: toPixel(x.amount) / sum, '--i': i } as CSSProperties} />
            ))}
          </div>
          <div className={`m-keys${slices.length > 6 ? ' most' : slices.length > 5 ? ' many' : ''}`}>
            {slices.map((x, i) => (
              <button key={x.id} type="button" title={x.words ?? x.name} onClick={() => open('', x.to)}>
                <span>
                  <i className={x.is} style={{ '--i': i } as CSSProperties} />
                  {/* Listened to, a part has its whole name also where the eye gets the short one. */}
                  <em className="name">{x.name}</em>
                  <em className="whole" aria-hidden>
                    {x.name}
                  </em>
                  <em className="brief" aria-hidden>
                    {SHORT[x.name] ?? x.name}
                  </em>
                </span>
                <b>{cash(x.amount)}</b>
                <small>
                  {x.aside ? 'not counted' : <em className="share">{quiet(x) ? share(x).replace(/, $/, '') : share(x)}</em>}
                  <em className="whole">
                    {x.aside ? ', ' : ''}
                    {quiet(x) ? '' : says(x, false, !!may?.kept)}
                  </em>
                  <em className="brief">{x.aside || quiet(x) ? '' : says(x, true, !!may?.kept)}</em>
                </small>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </>
  );
  return (
    <Pane
      className={`m-total${!spend ? '' : spend.whole ? ' spends whole' : ' spends'}`}
      edge={20}
      label={spend && !spend.whole ? 'You can spend' : 'Everything you have'}
    >
      {spend && !spend.whole ? <GlassSpend said={spend} /> : null}
      {/* What everything comes to keeps its own name for whoever listens to the page. */}
      {spend && !spend.whole ? (
        <section className="m-whole" aria-label="Everything you have">
          {parts}
        </section>
      ) : (
        parts
      )}
    </Pane>
  );
}
