/** The pieces of the Card room, once for the laptop and the phone. */
import { SplitIt } from '../split-it.tsx';
import { useContext, useState, type JSX } from 'react';
import { cmp, isDec, isZero, toPixel } from '../../../base/dec.ts';
import { clockTime, dayHeading, dayIn, weekdayShort } from '../../../../shared/time.ts';
import type { CardPart, PocketCard } from '../../../plug/rooms/card.ts';
import { HouseIs, Sign } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { useAmount } from '../../columns/which-number.tsx';
import type { Page } from '../../columns/trail.ts';
import { Chips, Letter, Sum, brief, fromMinor } from '../family.tsx';
import { Collect, useCollection } from './collect.tsx';
import { MoneyBack, PhoneToo, seen } from './trouble.tsx';
import { METAL, Plate, Small } from './metal.tsx';
import { RefillPress, useRefill } from './refill.tsx';
import { backOf, counts, daysOf, isOpen, nameOf, placesOf, purchaseLine, saidOf, spentIn, whereWords, type CardsNow } from './state.ts';

export const useMoneyRoom = (): (() => void) => {
  const { leave } = useContext(HouseIs);
  return () => leave?.({ room: 'money', part: 'add' });
};

/** What it can pay with, right beside the card. `wallet`: their dollars lie there, so nothing sends them back to Spending. */
export function Can({ now, wallet }: { now: CardsNow; wallet?: boolean }): JSX.Element {
  const said = saidOf(now.card!, now.report, now.reportLost),
    held = now.report?.held,
    poor = now.card!.status === 'active' && now.report?.spending === '0',
    add = useMoneyRoom();
  return (
    <div className="cd-can" aria-live="polite">
      <h2>Available to spend</h2>
      <Sum>{said.figure}</Sum>
      <p className="rk-note">
        {poor && wallet ? 'No money in Spending. Your wallet card pays from your wallet.' : said.under}
        {held && cmp(held, '0') > 0 ? ` ${cash(held)} on hold.` : ''}
      </p>
      {poor && !wallet ? (
        <button type="button" className="m-copy" onClick={add}>
          Add money
        </button>
      ) : null}
    </div>
  );
}
/** Where the press to get a card would be while none can be made: why, and nothing to press. */
export const Shut = (): JSX.Element => (
  <div className="cd-shut" role="status">
    <b>Cards unavailable</b>
    <p className="rk-note">New cards can’t be created right now.</p>
  </div>
);
/** Under the card as long as there is no answer: no amount, and why. */
export const Unread = ({ lost }: { lost: boolean }): JSX.Element => (
  <div className="cd-can" aria-live="polite">
    <h2>{lost ? 'Your cards can’t be read right now' : 'Available to spend'}</h2>
    {lost ? null : <Sum>–</Sum>}
    <p className="rk-note">{lost ? 'We’ll keep checking.' : 'Loading cards'}</p>
  </div>
);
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

/** Beside the wallet card: what else they have, each with its number. Where all are closed, the one whose purchases can still be read. */
export function Others({ now, engine, to }: { now: CardsNow; engine: CardPart; to(at: string): void }): JSX.Element {
  return <Pile now={now.open.length ? now : { ...now, open: now.card ? [now.card] : [] }} engine={engine} to={to} making />;
}
/** All their cards, a line each: what it is for and what it may do. The open one is lit. */
export function Pile({ now, engine, to, making }: { now: CardsNow; engine: CardPart; to(at: string): void; making: boolean }): JSX.Element {
  return (
    <div className="cd-pile" role="group" aria-label="Your cards">
      {now.open.map((one) => (
        <button key={one.id} type="button" aria-pressed={!making && one.id === now.card?.id} onClick={() => to(one.id)}>
          <Small engine={engine} cold={one.status !== 'active'} />
          <span>
            <b>{nameOf(one)}</b>
            <small>
              {one.status === 'frozen'
                ? 'Frozen'
                : one.status === 'inactive'
                  ? 'Inactive'
                  : one.status === 'closed'
                    ? 'Closed'
                    : `${whereWords(one, engine.categories)} · ${brief(one.perAuthorizationLimit)} per purchase`}
            </small>
          </span>
          <i>{one.panTail}</i>
        </button>
      ))}
    </div>
  );
}
/** What went out of it lately. A stretch that isn't known in full isn't shown. */
export function Lately({ now }: { now: CardsNow }): JSX.Element | null {
  if (!now.bought?.some(counts)) return null;
  const all = (
    [
      ['Today', 1],
      ['7 days', 7],
      ['30 days', 30],
    ] as const
  )
    .flatMap(([words, days]) => {
      const sum = spentIn(now.bought!, days, now.since);
      return sum === null ? [] : [[words, sum] as const];
      // A card a week old has spent in thirty days what it spent in seven: said once.
    })
    .filter(([, sum], i, those) => i < 2 || cmp(sum, those[i - 1]![1]) !== 0);
  return all.length ? (
    <dl className="cd-lately">
      {all.map(([words, sum]) => (
        <div key={words}>
          <dt>{words}</dt>
          <dd>{cash(sum)}</dd>
        </div>
      ))}
    </dl>
  ) : null;
}
/** The shops their money went to, longest first. What came back is in none of these sums, and that is said. */
export function Places({ now }: { now: CardsNow }): JSX.Element {
  const all = placesOf(now.bought ?? []).slice(0, 9),
    cameBack = backOf(now.bought ?? []),
    most = toPixel(all[0]?.amount ?? '1');
  return (
    <div className="cd-places">
      {all.map((one) => (
        <div key={one.shop}>
          <i style={{ width: `${Math.max(2, (toPixel(one.amount) / most) * 100)}%` }} />
          <b>{one.shop}</b>
          {one.times > 1 ? <small>{one.times} purchases</small> : null}
          <strong>{cash(one.amount)}</strong>
        </div>
      ))}
      {isZero(cameBack) ? null : <p className="rk-note cd-back">{cash(cameBack)} in refunds deducted.</p>}
    </div>
  );
}

// ---------------------------------------------------------------- what was bought
/** A refused purchase, its reason, and the one press that lets the next one through. */
export function Refused({ now, goes }: { now: CardsNow; goes(page: Page): void }): JSX.Element | null {
  const [seen, close] = useState<string | null>(null),
    add = useMoneyRoom(),
    one = now.bought?.[0],
    refill = useRefill(one?.amount ?? '0', now.reportLost ? null : (now.report?.spending ?? null));
  if (!one || one.state !== 'refused' || one.id === seen || Date.now() - one.at > 30 * 60_000) return null;
  const card = now.card!,
    available = now.report?.available,
    funded =
      card.status === 'frozen'
        ? 'The money is in Spending. This card is still frozen.'
        : card.status !== 'active'
          ? 'The money is in Spending. This card can’t pay.'
          : available != null && cmp(available, one.amount) >= 0
            ? 'Spending has enough now. Try again at the merchant.'
            : 'The money is in Spending. Check what this card can spend before trying again.',
    done =
      one.repair === 'limit'
        ? cmp(card.perAuthorizationLimit, one.amount) >= 0
        : one.repair === 'unfreeze'
          ? card.status === 'active'
          : one.repair === 'fund' && refill?.is === 'there';
  return (
    <div className="cd-no" role="status">
      <Letter of={one.shop} />
      <span>
        <b>
          Declined: {one.shop}, {brief(one.amount)}
        </b>
        <small>
          {done
            ? one.repair === 'limit'
              ? 'Limit updated. Check the available amount, then try again.'
              : one.repair === 'fund'
                ? funded
                : 'Card unfrozen. Check the available amount, then try again.'
            : one.repair === 'fund' && refill?.is === 'coming'
              ? refill.words
              : one.says}
        </small>
      </span>
      {done ? null : one.repair === 'limit' ? (
        <button
          type="button"
          className="m-copy"
          disabled={!!now.busy}
          onClick={() => void now.settle({ perAuthorizationLimit: one.amount })}
        >
          {now.busy === 'settings' ? 'Saving' : `Raise limit to ${brief(one.amount)}`}
        </button>
      ) : one.repair === 'unfreeze' ? (
        <button type="button" className="m-copy" disabled={!!now.busy} onClick={() => void now.freeze(false)}>
          {now.busy === 'unfreeze' ? 'Unfreezing' : 'Unfreeze'}
        </button>
      ) : one.repair === 'fund' ? (
        <RefillPress refill={refill} goes={goes} add={add} />
      ) : null}
      <button type="button" className="cd-x" aria-label="Dismiss" onClick={() => close(one.id)}>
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
/** A bar for each of the last days. */
export function Weeks({ now, many = 14 }: { now: CardsNow; many?: number }): JSX.Element | null {
  const days = daysOf(now.bought ?? [], many, now.since),
    most = Math.max(1, ...days.map((day) => toPixel(day.amount))),
    [on, look] = useState<string | null>(null),
    day = days.find((x) => x.key === on);
  if (days.length < 2) return null;
  return (
    <div className="cd-weeks" onPointerLeave={() => look(null)}>
      <div aria-hidden>
        {days.map((x) => (
          <i key={x.key} className={`${isZero(x.amount) ? 'none' : ''}${x.key === on ? ' on' : ''}`} onPointerEnter={() => look(x.key)}>
            <b style={{ height: `${isZero(x.amount) ? 0 : Math.max(7, (toPixel(x.amount) / most) * 100)}%` }} />
          </i>
        ))}
      </div>
      <p>
        <span>{day ? heading(day.at) : heading(days[0]!.at)}</span>
        <span>{day ? (isZero(day.amount) ? 'No spending' : cash(day.amount)) : 'Today'}</span>
      </p>
    </div>
  );
}
/** Each purchase, and under a press what became of it and a card that works only there. */
export function Purchases({ now, most, to }: { now: CardsNow; most?: number; to(at: string): void }): JSX.Element {
  const all = now.bought ?? [],
    shown = most ? all.slice(0, most) : all,
    [open, turn] = useState<string | null>(null);
  let last = '';
  return (
    <div className="list cd-list" data-fresh={now.came.id ?? undefined}>
      {shown.map((one) => {
        const day = heading(one.at),
          head = day === last ? null : (last = day),
          { words, amount, quiet } = purchaseLine(one);
        return (
          <div key={one.id} className={`cd-one ${one.state}${one.id === now.came.id ? ' came' : ''}`}>
            {head ? <h3>{head}</h3> : null}
            <button type="button" aria-expanded={open === one.id} onClick={() => turn(open === one.id ? null : one.id)}>
              <Letter of={one.shop} dim={!counts(one)} />
              <span>
                <b>{one.shop}</b>
                <small>
                  {clockTime(one.at, undefined, { bare: true })}
                  {words ? <em> · {words}</em> : null}
                </small>
              </span>
              <strong className={quiet ? 'cd-even' : undefined}>{amount}</strong>
            </button>
            {open === one.id ? (
              <div className="cd-body">
                <p className="rk-note">
                  {one.says}
                  {/[.!?]$/.test(one.says) ? '' : '.'}
                  {one.until ? ` Request a refund by ${dayHeading(one.until)}.` : ''}
                </p>
                <MoneyBack one={one} now={now} />
                {counts(one) && !one.cameBack ? <SplitIt of={{ amount: one.amount, name: one.shop }} className="m-copy" /> : null}
                {now.makes ? (
                  <button type="button" className="m-copy" onClick={() => to(`new/shop/${encodeURIComponent(one.shop)}`)}>
                    New card for {one.shop}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
/** Before the first purchase: where it will stand, and a way to see one arrive. The till sells to each person once, so only a first card offers it. */
export function NoneYet({ now, engine }: { now: CardsNow; engine: CardPart }): JSX.Element {
  if (!now.bought)
    return (
      <p className="rk-note cd-pad">{now.reportLost ? 'Purchases can’t be read right now. We’ll keep checking.' : 'Loading purchases…'}</p>
    );
  return (
    <div className="cd-none cd-pad">
      <p>No purchases yet.</p>
      {now.makes && now.card?.status === 'active' && now.all?.length === 1 ? (
        <button type="button" className="press" disabled={!!now.busy} onClick={() => void now.tryOut()}>
          {now.busy === 'try' ? 'Paying' : `Pay ${cash(fromMinor(engine.trial().minor))} at our own shop`}
        </button>
      ) : null}
      <Tells />
    </div>
  );
}

// ---------------------------------------------------------------- what it may do
const STEPS = ['20', '50', '100', '250', '500'] as const;
/** The most in one purchase: a few round amounts, or their own. */
export function Most({ value, set }: { value: string; set(next: string): void }): JSX.Element {
  const typed = useAmount(STEPS.includes(value as never) ? '' : value, set, { group: true });
  return (
    <div className="cd-most">
      <Chips
        label="Limit per purchase"
        of={STEPS.map((x) => [x, brief(x)] as const)}
        on={STEPS.find((x) => isDec(value) && cmp(x, value) === 0) ?? null}
        set={set}
      />
      <label className="rk-field">
        <span>$</span>
        <input {...typed.field} aria-label="Custom amount" placeholder="Other" />
      </label>
      {typed.which}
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
        label="Allowed merchants"
        of={[
          ['any', 'Any merchant'],
          ['kind', 'Category'],
          ['shop', 'One merchant'],
        ]}
        on={value.is}
        set={(is) => set({ ...value, is })}
      />
      {value.is === 'kind' ? (
        <Chips
          label="Merchant category"
          of={engine.categories.map((x) => [x.code, x.name] as const)}
          on={value.kind}
          set={(kind) => set({ ...value, kind })}
        />
      ) : null}
      {value.is === 'shop' ? (
        <>
          {shops.length ? (
            <Chips
              label="Previous merchants"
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
              aria-label="Merchant name"
              placeholder="As shown on the receipt"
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
export function May({ now, engine, to }: { now: CardsNow; engine: CardPart; to(at: string): void }): JSX.Element {
  const card = now.card!,
    collection = useCollection(engine, now.makes === true && card.status === 'active' ? card.id : null),
    [open, turn] = useState<'most' | 'where' | 'name' | 'lost' | 'collect' | null>(null),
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
        {now.busy === 'settings' ? 'Saving' : 'Save'}
      </button>
    ),
    row = (which: NonNullable<typeof open>, label: string, value: string, body: JSX.Element): JSX.Element => (
      <div className={`cd-row${open === which ? ' open' : ''}`}>
        <button
          type="button"
          aria-expanded={open === which}
          disabled={!isOpen(card) || (which !== 'lost' && now.makes === false)}
          onClick={() => toggle(which)}
        >
          <span>{label}</span>
          <b>{value}</b>
          <Sign of="go" />
        </button>
        {open === which ? (
          <div className="cd-body" ref={seen}>
            {body}
          </div>
        ) : null}
      </div>
    );
  return (
    <div className="cd-may">
      {row(
        'most',
        'Limit per purchase',
        brief(card.perAuthorizationLimit),
        <>
          <Most value={most} set={setMost} />
          {save(goodMost(most) && cmp(most, card.perAuthorizationLimit) !== 0, { perAuthorizationLimit: most })}
        </>,
      )}
      {row(
        'where',
        'Allowed merchants',
        whereWords(card, engine.categories),
        <>
          <WhereIt value={where} set={setWhere} engine={engine} shops={shops} />
          {save(goodWhere(where) && JSON.stringify(limitsOf(where)) !== JSON.stringify(limitsOf(whereOf(card))), limitsOf(where))}
        </>,
      )}
      {row(
        'name',
        'Card name',
        nameOf(card),
        <>
          <label className="rk-field">
            <input maxLength={48} autoComplete="off" aria-label="Card name" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          {save(!!name.trim() && name.trim() !== nameOf(card), { purpose: name.trim() })}
        </>,
      )}
      <div className="cd-row still">
        <div>
          <span>Pays from</span>
          <b>Spending</b>
        </div>
      </div>
      {now.makes === true && engine.collection && card.status === 'active'
        ? row('collect', 'Metal card', collection.label, <Collect engine={engine} cardId={card.id} order={collection} />)
        : null}
      {row(
        'lost',
        'Lost, stolen, damaged or not received',
        '',
        <>
          <p className="rk-note">
            Freeze the card temporarily or close it permanently. Closing disables this number and its metal card. Approved purchases can
            still settle. You can request a replacement after closing.
          </p>
          <button
            type="button"
            className="m-copy red"
            disabled={!!now.busy}
            onClick={() => void now.close().then((done) => done && to(`again/${card.id}`))}
          >
            {now.busy === 'close' ? 'Closing' : 'Close card permanently'}
          </button>
          <PhoneToo />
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
}
const ANY: Where = { is: 'any', kind: null, shop: '' };
type For = 'shop' | 'trip' | 'ai' | 'own';
/** A few things a card of its own is good for. Each fills the form in, and everything in it can still be changed. */
export const FOR: readonly { readonly is: For; readonly title: string; readonly why: string; readonly draft: Draft }[] = [
  {
    is: 'shop',
    title: 'One merchant',
    why: 'Declined everywhere else.',
    draft: { name: 'One merchant', most: '50', where: { ...ANY, is: 'shop' } },
  },
  {
    is: 'trip',
    title: 'Travel',
    why: 'Track what the trip costs, then close the card.',
    draft: { name: 'Trip', most: '250', where: ANY },
  },
  {
    is: 'ai',
    title: 'AI subscription',
    why: 'One provider, with a limit per purchase.',
    draft: { name: 'My AI', most: '20', where: { ...ANY, is: 'shop' } },
  },
  { is: 'own', title: 'Custom', why: 'Set your own limits.', draft: { name: '', most: '100', where: ANY } },
];
/** Still called what the purpose called it, so the shop may give it its name. */
const unnamed = (name: string): boolean => !name.trim() || FOR.some((one) => one.draft.name === name);
export function Purposes({ to, at }: { to(at: string): void; at: string }): JSX.Element {
  return (
    <div className="cd-for">
      {FOR.map((one) => (
        <button key={one.is} type="button" aria-current={at.split('/')[1] === one.is || undefined} onClick={() => to(`new/${one.is}`)}>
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
/** What the form begins with: the card that is replaced, or what the new one is for. */
export function beginsAs(at: string, old: PocketCard | null): Draft {
  if (old) return { name: nameOf(old), most: old.perAuthorizationLimit, where: whereOf(old) };
  const [, which, there] = at.split('/'),
    plain = FOR.find((one) => one.is === which)?.draft ?? FOR[3]!.draft,
    shop = there ? decodeURIComponent(there) : '';
  return shop ? { ...plain, name: shop.slice(0, 48), where: { ...plain.where, shop } } : plain;
}
export function useDraft(at: string, old: PocketCard | null) {
  /** Another card to replace, or another purpose, is another form, and another card comes of it. */
  const form = old ? `again/${old.id}` : at,
    [draft, set] = useState<Draft>(() => beginsAs(at, old)),
    [id, renew] = useState(() => crypto.randomUUID()),
    [from, came] = useState(form);
  if (from !== form) {
    came(form);
    set(beginsAs(at, old));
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
            designId: METAL,
            ...(only.onlyMerchant ? { onlyMerchant: only.onlyMerchant } : {}),
            ...(only.onlyCategory ? { onlyCategory: only.onlyCategory } : {}),
            ...(old ? { replacesCardId: old.id } : {}),
          });
      }}
    >
      <section>
        <h3>Card name</h3>
        <label className="rk-field">
          <input
            maxLength={48}
            autoComplete="off"
            aria-label="Card name"
            placeholder="Groceries"
            value={draft.name}
            onChange={(e) => set({ name: e.target.value })}
          />
        </label>
      </section>
      <section>
        <h3>Limit per purchase</h3>
        <Most value={draft.most} set={(most) => set({ most })} />
      </section>
      <section>
        <h3>Allowed merchants</h3>
        <WhereIt
          value={draft.where}
          set={(where) =>
            set({
              where,
              ...(where.shop !== draft.where.shop && (unnamed(draft.name) || draft.name === draft.where.shop)
                ? { name: where.shop.slice(0, 48) }
                : {}),
            })
          }
          engine={engine}
          shops={shops}
        />
      </section>
      <button type="submit" className="press" disabled={!ok || !!now.busy || !now.makes}>
        {now.busy === 'make' ? 'Creating card' : old ? 'Create replacement' : 'Create card'}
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
      card={card ?? undefined}
      name={draft ? draft.name.trim() || 'Card name' : card ? nameOf(card) : undefined}
      glints={now.came.n}
    />
  );
}
/** What it is, for whoever has none yet or hasn't used it. */
const TELLS: readonly (readonly [string, string, string])[] = [
  ['shield', 'Separate from Trading', 'Card purchases don’t close positions.'],
  ['dollar', 'Purchase limit', 'Set a maximum for each purchase.'],
  ['bell', 'Purchase history', 'See purchases and reasons for declines.'],
];
export const Tells = (): JSX.Element => (
  <>
    {TELLS.map(([sign, title, says]) => (
      <div key={title} className="cd-tell">
        <Sign of={sign} />
        <span>
          <b>{title}</b>
          <small>{says}</small>
        </span>
      </div>
    ))}
  </>
);
