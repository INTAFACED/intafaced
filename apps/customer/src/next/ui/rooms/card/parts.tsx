/** The pieces of the Card room, once for the laptop and the phone. */
import { useContext, useEffect, useState, type JSX } from 'react';
import { cmp, isDec } from '../../../base/dec.ts';
import { clockTime, dayHeading, dayIn, weekdayShort } from '../../../../shared/time.ts';
import type { CardPart, Metal, PocketCard } from '../../../plug/rooms/card.ts';
import { HouseIs, Sign, cash } from '../../columns/kit.tsx';
import { useNumber } from '../../columns/number.ts';
import { Chips, Letter, Sum, brief, fromMinor } from '../family.tsx';
import { METALS, Plate, Small, metalOf } from './metal.tsx';
import { counts, daysOf, isOpen, moneyOf, nameOf, saidOf, stateWords, sumOf, whereWords, type Bought, type CardsNow } from './state.ts';

export const useMoneyRoom = (): (() => void) => {
  const { leave } = useContext(HouseIs);
  return () => leave?.({ room: 'money', part: 'add' });
};

/** What it can pay with, right beside the card. */
export function Can({ now }: { now: CardsNow }): JSX.Element {
  const said = saidOf(now.card!, now.report, now.reportLost),
    held = now.report?.held,
    poor = now.card!.status === 'active' && now.report?.spending === '0',
    add = useMoneyRoom();
  return (
    <div className="cd-can" aria-live="polite">
      <h2>You can spend</h2>
      <Sum>{said.figure}</Sum>
      <p className="rk-note">
        {said.under}
        {held && cmp(held, '0') > 0 ? ` ${cash(held)} more is set aside for shops.` : ''}
      </p>
      {poor ? (
        <button type="button" className="m-copy" onClick={add}>
          Add money
        </button>
      ) : null}
    </div>
  );
}
/** Freezing is one press, and it says what it doesn't stop. */
export function Freeze({ now }: { now: CardsNow }): JSX.Element | null {
  const card = now.card!,
    cold = card.status === 'frozen';
  if (card.status !== 'active' && !cold) return null;
  return (
    <button
      type="button"
      className={`cd-act${cold ? ' on' : ''}`}
      aria-pressed={cold}
      disabled={!!now.busy}
      onClick={() => void now.freeze(!cold)}
    >
      <svg viewBox="0 0 16 16" aria-hidden>
        <path d="M8 1.800v12.400M2.600 4.900l10.800 6.200M13.400 4.900 2.600 11.100M6.300 2.900 8 4.300l1.700-1.400M6.300 13.100 8 11.700l1.700 1.400M2.500 7.100l2.100-.8-.4-2.200M13.500 8.900l-2.100.8.4 2.200M13.500 7.100l-2.100-.8.4-2.200M2.500 8.900l2.100.8-.4 2.200" />
      </svg>
      {now.busy === 'freeze' ? 'Freezing' : now.busy === 'unfreeze' ? 'Unfreezing' : cold ? 'Unfreeze' : 'Freeze'}
    </button>
  );
}
export function Bad({ now }: { now: CardsNow }): JSX.Element | null {
  return now.bad ? (
    <p className="rk-warn" role="alert">
      {now.bad}
    </p>
  ) : null;
}

/** All their cards, small. The one that is open is lit, and the last place makes a new one. */
export function Pile({ now, engine, to, making }: { now: CardsNow; engine: CardPart; to(at: string): void; making: boolean }): JSX.Element {
  return (
    <div className="cd-pile" role="group" aria-label="Your cards">
      {now.open.map((one) => (
        <button key={one.id} type="button" aria-pressed={!making && one.id === now.card?.id} onClick={() => to(one.id)}>
          <Small engine={engine} metal={metalOf(one.designId)} cold={one.status !== 'active'} />
          <span>
            <b>{nameOf(one)}</b>
            <small>{one.status === 'frozen' ? 'Frozen' : one.status === 'inactive' ? 'Not active' : `•• ${one.panTail}`}</small>
          </span>
        </button>
      ))}
      <button type="button" className="new" aria-pressed={making} onClick={() => to('new')}>
        <i className="cm-small none" aria-hidden>
          <svg viewBox="0 0 16 16">
            <path d="M8 3.500v9M3.500 8h9" />
          </svg>
        </i>
        <span>
          <b>One more</b>
          <small>For one thing</small>
        </span>
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- what was bought
/** A refused purchase, its reason, and the one press that lets the next one through. */
export function Refused({ now }: { now: CardsNow }): JSX.Element | null {
  const [seen, close] = useState<string | null>(null),
    add = useMoneyRoom(),
    one = now.bought?.[0];
  if (!one || one.state !== 'refused' || one.id === seen || Date.now() - one.at > 30 * 60_000) return null;
  const card = now.card!,
    done =
      one.repair === 'limit'
        ? cmp(card.perAuthorizationLimit, one.amount) >= 0
        : one.repair === 'unfreeze'
          ? card.status === 'active'
          : false;
  return (
    <div className="cd-no" role="status">
      <Letter of={one.shop} />
      <span>
        <b>
          {one.shop} was refused, {brief(one.amount)}
        </b>
        <small>{done ? 'It goes through now. Try it again at the shop.' : one.says}</small>
      </span>
      {done ? null : one.repair === 'limit' ? (
        <button
          type="button"
          className="m-copy"
          disabled={!!now.busy}
          onClick={() => void now.settle({ perAuthorizationLimit: one.amount })}
        >
          {now.busy === 'settings' ? 'One moment' : `Allow ${brief(one.amount)}`}
        </button>
      ) : one.repair === 'unfreeze' ? (
        <button type="button" className="m-copy" disabled={!!now.busy} onClick={() => void now.freeze(false)}>
          {now.busy === 'unfreeze' ? 'One moment' : 'Unfreeze'}
        </button>
      ) : one.repair === 'fund' ? (
        <button type="button" className="m-copy" onClick={add}>
          Add money
        </button>
      ) : null}
      <button type="button" className="cd-x" aria-label="Put this away" onClick={() => close(one.id)}>
        <Sign of="shut" />
      </button>
    </div>
  );
}
const heading = (at: number): string => {
  const day = dayIn(at);
  return day === dayIn(Date.now())
    ? 'Today'
    : day === dayIn(Date.now() - 86_400_000)
      ? 'Yesterday'
      : `${weekdayShort(at)}, ${dayHeading(at)}`;
};
/** Two weeks, a bar for each day. */
export function Weeks({ all }: { all: readonly Bought[] }): JSX.Element {
  const days = daysOf(all, 14),
    most = Math.max(1, ...days.map((day) => day.cents)),
    [on, look] = useState<string | null>(null),
    day = days.find((x) => x.key === on);
  return (
    <div className="cd-weeks" onPointerLeave={() => look(null)}>
      <div aria-hidden>
        {days.map((x) => (
          <i key={x.key} className={`${x.cents ? '' : 'none'}${x.key === on ? ' on' : ''}`} onPointerEnter={() => look(x.key)}>
            <b style={{ height: `${x.cents ? Math.max(7, (x.cents / most) * 100) : 0}%` }} />
          </i>
        ))}
      </div>
      <p>
        <span>{day ? heading(day.at) : heading(days[0]!.at)}</span>
        <span>{day ? (day.cents ? cash(fromMinor(String(day.cents))) : 'Nothing') : 'Today'}</span>
      </p>
    </div>
  );
}
export function Purchases({ now, most }: { now: CardsNow; most?: number }): JSX.Element {
  const all = now.bought ?? [],
    shown = most ? all.slice(0, most) : all;
  let last = '';
  return (
    <div className="list cd-list" data-fresh={now.came.id ?? undefined}>
      {shown.map((one) => {
        const day = heading(one.at),
          head = day === last ? null : (last = day),
          words = stateWords(one);
        return (
          <div key={one.id} className={`cd-one ${one.state}${one.id === now.came.id ? ' came' : ''}`}>
            {head ? <h3>{head}</h3> : null}
            <div title={one.says}>
              <Letter of={one.shop} dim={!counts(one)} />
              <span>
                <b>{one.shop}</b>
                <small>
                  {clockTime(one.at, undefined, { bare: true })}
                  {words ? <em> · {words}</em> : null}
                </small>
              </span>
              <strong>{moneyOf(one)}</strong>
            </div>
          </div>
        );
      })}
    </div>
  );
}
/** Before the first purchase: where it will stand, and a way to see one arrive. */
export function NoneYet({ now, engine }: { now: CardsNow; engine: CardPart }): JSX.Element {
  const [till, has] = useState(false),
    active = now.card?.status === 'active';
  useEffect(() => {
    let gone = false;
    void engine.tillReady?.().then(
      (is) => void (gone || has(is && !!engine.tryOut)),
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [engine]);
  if (!now.bought)
    return (
      <p className="rk-note cd-pad">
        {now.reportLost ? 'What was bought can’t be read right now. We keep asking.' : 'Reading what was bought…'}
      </p>
    );
  return (
    <div className="cd-none cd-pad">
      <p>Nothing bought yet. A purchase stands here the second it happens, also one that was refused, with the reason.</p>
      {till && active ? (
        <button type="button" className="m-copy" disabled={!!now.busy} onClick={() => void now.tryOut()}>
          {now.busy === 'try' ? 'Paying' : 'Try it: a $4.50 coffee at our own till'}
        </button>
      ) : null}
    </div>
  );
}
export const total = (all: readonly Bought[]): string => cash(sumOf(all));

// ---------------------------------------------------------------- what it may do
const STEPS = ['20', '50', '100', '250', '500'] as const;
/** The most in one purchase: a few round amounts, or their own. */
export function Most({ value, set }: { value: string; set(next: string): void }): JSX.Element {
  const typed = useNumber(STEPS.includes(value as never) ? '' : value, set, { group: true });
  return (
    <div className="cd-most">
      <Chips
        label="The most in one purchase"
        of={STEPS.map((x) => [x, brief(x)] as const)}
        on={STEPS.find((x) => isDec(value) && cmp(x, value) === 0) ?? null}
        set={set}
      />
      <label className="rk-field">
        <span>$</span>
        <input
          inputMode="decimal"
          autoComplete="off"
          aria-label="Another amount"
          placeholder="Other"
          value={typed.value}
          onChange={typed.onChange}
          onBlur={typed.left}
        />
      </label>
    </div>
  );
}
export const goodMost = (text: string): boolean => /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(text) && /[1-9]/.test(text);
export interface Where {
  readonly is: 'any' | 'kind' | 'shop';
  readonly kind: string | null;
  readonly shop: string;
}
export const whereOf = (card: PocketCard | null): Where => ({
  is: card?.onlyMerchant ? 'shop' : card?.onlyCategory ? 'kind' : 'any',
  kind: card?.onlyCategory ?? null,
  shop: card?.onlyMerchant ?? '',
});
export const goodWhere = (w: Where): boolean => w.is === 'any' || (w.is === 'kind' ? !!w.kind : !!w.shop.trim());
export const limitsOf = (w: Where): { onlyMerchant: string | null; onlyCategory: string | null } => ({
  onlyMerchant: w.is === 'shop' ? w.shop.trim() : null,
  onlyCategory: w.is === 'kind' ? w.kind : null,
});
/** Anywhere, one kind of shop, or one shop. One they bought at before is chosen and not typed, so its name is right to the letter. */
export function WhereIt({
  value,
  set,
  engine,
  shops,
}: {
  value: Where;
  set(next: Where): void;
  engine: CardPart;
  shops: readonly string[];
}): JSX.Element {
  return (
    <div className="cd-where">
      <Chips
        label="Where it works"
        of={[
          ['any', 'Any shop'],
          ['kind', 'One kind'],
          ['shop', 'One shop'],
        ]}
        on={value.is}
        set={(is) => set({ ...value, is })}
      />
      {value.is === 'kind' ? (
        <Chips
          label="Which kind"
          of={engine.categories.map((x) => [x.code, x.name] as const)}
          on={value.kind}
          set={(kind) => set({ ...value, kind })}
        />
      ) : null}
      {value.is === 'shop' ? (
        <>
          {shops.length ? (
            <Chips
              label="Where you bought before"
              of={shops.slice(0, 6).map((x) => [x, x] as const)}
              on={value.shop}
              set={(shop) => set({ ...value, shop })}
            />
          ) : null}
          <label className="rk-field">
            <input
              maxLength={96}
              autoComplete="off"
              spellCheck={false}
              aria-label="The shop"
              placeholder="Its name, as the receipt has it"
              value={shops.includes(value.shop) ? '' : value.shop}
              onChange={(e) => set({ ...value, shop: e.target.value })}
            />
          </label>
        </>
      ) : null}
    </div>
  );
}
/** What the card may do, a line for each, and the line opens where it stands. */
export function May({ now, engine }: { now: CardsNow; engine: CardPart }): JSX.Element {
  const card = now.card!,
    [open, turn] = useState<'most' | 'where' | 'name' | 'lost' | null>(null),
    [most, setMost] = useState(card.perAuthorizationLimit),
    [where, setWhere] = useState(() => whereOf(card)),
    [name, setName] = useState(nameOf(card)),
    shops = [...new Set((now.bought ?? []).filter(counts).map((x) => x.shop))],
    toggle = (which: NonNullable<typeof open>): void => {
      now.hush();
      setMost(card.perAuthorizationLimit);
      setWhere(whereOf(card));
      setName(nameOf(card));
      turn(open === which ? null : which);
    },
    save = (ok: boolean, next: Parameters<CardsNow['settle']>[0]): JSX.Element => (
      <button
        type="button"
        className="press cd-save"
        disabled={!ok || !!now.busy}
        onClick={() => void now.settle(next).then((done) => done && turn(null))}
      >
        {now.busy === 'settings' ? 'One moment' : 'Save'}
      </button>
    ),
    row = (which: NonNullable<typeof open>, label: string, value: string, body: JSX.Element): JSX.Element => (
      <div className={`cd-row${open === which ? ' open' : ''}`}>
        <button type="button" aria-expanded={open === which} disabled={!isOpen(card)} onClick={() => toggle(which)}>
          <span>{label}</span>
          <b>{value}</b>
          <Sign of="go" />
        </button>
        {open === which ? <div className="cd-body">{body}</div> : null}
      </div>
    );
  return (
    <div className="cd-may">
      {row(
        'most',
        'In one purchase',
        `Up to ${brief(card.perAuthorizationLimit)}`,
        <>
          <Most value={most} set={setMost} />
          {save(goodMost(most) && cmp(most, card.perAuthorizationLimit) !== 0, { perAuthorizationLimit: most })}
        </>,
      )}
      {row(
        'where',
        'Where it works',
        whereWords(card, engine.categories),
        <>
          <WhereIt value={where} set={setWhere} engine={engine} shops={shops} />
          {save(goodWhere(where) && JSON.stringify(limitsOf(where)) !== JSON.stringify(limitsOf(whereOf(card))), limitsOf(where))}
        </>,
      )}
      {row(
        'name',
        'You call it',
        nameOf(card),
        <>
          <label className="rk-field">
            <input maxLength={48} autoComplete="off" aria-label="Its name" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          {save(!!name.trim() && name.trim() !== nameOf(card), { purpose: name.trim() })}
        </>,
      )}
      <div className="cd-row still">
        <div>
          <span>Pays from</span>
          <b>Spending, never a trade</b>
        </div>
      </div>
      {row(
        'lost',
        'Lost it, or somebody has its number',
        '',
        <>
          <p className="rk-note">
            Freeze it if you may find it again. Closing is for good: this number never pays again. What a shop was already promised still
            goes.
          </p>
          <button
            type="button"
            className="m-copy red"
            disabled={!!now.busy}
            onClick={() => void now.close().then((done) => done && turn(null))}
          >
            {now.busy === 'close' ? 'Closing' : 'Close it for good'}
          </button>
        </>,
      )}
    </div>
  );
}

// ---------------------------------------------------------------- one more card
export interface Draft {
  readonly name: string;
  readonly most: string;
  readonly where: Where;
  readonly metal: Metal;
}
const ANY: Where = { is: 'any', kind: null, shop: '' };
type For = 'shop' | 'trip' | 'ai' | 'own';
/** A few things a card of its own is good for. Each fills the form in, and everything in it can still be changed. */
export const FOR: readonly { readonly is: For; readonly title: string; readonly why: string; readonly draft: Draft }[] = [
  {
    is: 'shop',
    title: 'One shop',
    why: 'Its number is worth nothing anywhere else.',
    draft: { name: 'One shop', most: '50', where: { ...ANY, is: 'shop' }, metal: 'tiger' },
  },
  {
    is: 'trip',
    title: 'One trip',
    why: 'See what it cost, and close it when you’re home.',
    draft: { name: 'Trip', most: '250', where: ANY, metal: 'tiger' },
  },
  {
    is: 'ai',
    title: 'One AI',
    why: 'For what it bills you, and not a dollar more at once.',
    draft: { name: 'My AI', most: '20', where: { ...ANY, is: 'shop' }, metal: 'wolf' },
  },
  { is: 'own', title: 'Something else', why: 'You decide what it may do.', draft: { name: '', most: '100', where: ANY, metal: 'dragon' } },
];
export function Purposes({ to }: { to(at: string): void }): JSX.Element {
  return (
    <div className="cd-for">
      {FOR.map((one) => (
        <button key={one.is} type="button" onClick={() => to(`new/${one.is}`)}>
          <span>
            <b>{one.title}</b>
            <small>{one.why}</small>
          </span>
          <Sign of="go" />
        </button>
      ))}
    </div>
  );
}
export function useDraft(at: string, old: PocketCard | null) {
  const [, which] = at.split('/'),
    preset = FOR.find((one) => one.is === which)?.draft ?? FOR[3]!.draft,
    [draft, set] = useState<Draft>(() =>
      old ? { name: nameOf(old), most: old.perAuthorizationLimit, where: whereOf(old), metal: metalOf(old.designId) } : preset,
    ),
    [id, renew] = useState(() => crypto.randomUUID()),
    [from, came] = useState(at);
  if (from !== at) {
    came(at);
    if (!old) set(preset);
    renew(crypto.randomUUID());
  }
  return { draft, set: (part: Partial<Draft>) => set((was) => ({ ...was, ...part })), id };
}
export function Make({
  now,
  engine,
  draft,
  set,
  id,
  old,
  shops,
}: { now: CardsNow; engine: CardPart; shops: readonly string[]; old: PocketCard | null } & ReturnType<typeof useDraft>): JSX.Element {
  const ok = !!draft.name.trim() && goodMost(draft.most) && goodWhere(draft.where),
    only = limitsOf(draft.where);
  return (
    <form
      className="cd-make"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok)
          void now.make({
            cardId: id,
            purpose: draft.name.trim(),
            perAuthorizationLimit: draft.most,
            designId: draft.metal,
            ...(only.onlyMerchant ? { onlyMerchant: only.onlyMerchant } : {}),
            ...(only.onlyCategory ? { onlyCategory: only.onlyCategory } : {}),
            ...(old ? { replacesCardId: old.id } : {}),
          });
      }}
    >
      <section>
        <h3>You call it</h3>
        <label className="rk-field">
          <input
            maxLength={48}
            autoComplete="off"
            aria-label="Its name"
            placeholder="Groceries"
            value={draft.name}
            onChange={(e) => set({ name: e.target.value })}
          />
        </label>
      </section>
      <section>
        <h3>In one purchase, up to</h3>
        <Most value={draft.most} set={(most) => set({ most })} />
      </section>
      <section>
        <h3>Where it works</h3>
        <WhereIt value={draft.where} set={(where) => set({ where })} engine={engine} shops={shops} />
      </section>
      <section>
        <h3>Its metal</h3>
        <div className="cd-metals" role="group" aria-label="Its metal">
          {METALS.map(([metal, animal, steel]) => (
            <button key={metal} type="button" aria-pressed={metal === draft.metal} onClick={() => set({ metal })}>
              <Small engine={engine} metal={metal} />
              <span>
                <b>{animal}</b>
                <small>{steel}</small>
              </span>
            </button>
          ))}
        </div>
      </section>
      <button type="submit" className="press" disabled={!ok || !!now.busy}>
        {now.busy === 'make' ? 'Making it' : old ? 'Make the new one' : 'Make this card'}
      </button>
    </form>
  );
}
/** The card they are looking at, or the one they are making. */
export function Face({ now, engine, draft }: { now: CardsNow; engine: CardPart; draft: Draft | null }): JSX.Element {
  const card = draft ? null : now.card;
  return (
    <Plate
      engine={engine}
      metal={draft ? draft.metal : metalOf(card?.designId ?? null)}
      card={card ?? undefined}
      name={draft ? draft.name.trim() || 'Its name' : card ? nameOf(card) : undefined}
      glints={now.came.n}
    />
  );
}
/** What it is, for whoever has none yet. */
export const TELLS: readonly (readonly [string, string, string])[] = [
  ['shield', 'Your trades stay out of it', 'It pays from Spending and never closes a trade for a coffee.'],
  ['dollar', 'It can’t run away', 'At most $100 in one purchase, until you say otherwise.'],
  ['bell', 'You see it the second it happens', 'Each purchase, and why one was refused.'],
];
