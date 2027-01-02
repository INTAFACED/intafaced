/** The pieces of the Pay room, once for the laptop and the phone. */
import { useCallback, useContext, useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { alsoCalled } from '../../../base/command/heard.ts';
import { cmp, isZero, sub } from '../../../base/dec.ts';
import { useFreeze, useFrozen } from '../../../base/frozen.ts';
import { useSpendNow } from '../../../base/spend-now.ts';
import { letThemGo, STOPPED } from '../../../base/stopped.ts';
import { scannedWith } from '../../../get-paid/came-with.ts';
import type { Dec } from '../../../plug.ts';
import type { Payee, PayNow } from '../../../plug/pay.ts';
import type { PayPart } from '../../../plug/rooms/pay.ts';
import { ENGLISH, useSpeech, type Speech } from '../../../speech/speech.ts';
import { HouseIs, Sign, useKnown, usePlug } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { hadWords } from '../../columns/state.tsx';
import { useComing, useLack } from '../../pay/acts.ts';
import { FROZEN, at as nameOf, short } from '../../pay/words.ts';
import { dayOf, keyOf, lastOf } from '../../pay/more-words.ts';
import { onTold } from '../../pay/tells-line.ts';
import { WalletCut } from '../../pay/wallet-asks.tsx';
import { beginsLike, type PayAsked } from '../../pay/form.ts';
import { canStartInvoice, linesOf, receiptLine } from './received-invoice.ts';
import { Letter, Sum, afterSays, brief, canUse, useAsked, fromMinor } from '../family.tsx';
import { Plate, Small } from '../card/metal.tsx';
import { isOpen, opensOnWallet, useCards } from '../card/state.ts';
import type { Page } from '../../columns/trail.ts';
import { Bring, useSource } from './bring.tsx';
import { Camera } from './camera.tsx';
import { passesLike, placeOfForm, usePassShops, type PassAt } from './passes-in.ts';
import { FromCode, isPaidHere } from './abroad.tsx';
import { shopSays, splitSays, billSays, canBePaid, cantPay, isSent, meantBy, opensAs, useBill, type Meant } from './state.ts';

/** What a press in this room can begin. */
export interface Begins {
  people(asked: PayAsked): void;
  address(to: string, amount?: string): void;
  bill(id: string): void;
  /** The code at an Indonesian till, as it was scanned. */
  shop(code: string | null): void;
  /** A shop that is paid with a pass: its form in the room of passes. */
  pass(where: string): void;
  /** An invoice from elsewhere, or only the account it is paid to. */
  invoice(text: string): void;
  /** Money that comes over from Spending or trading first: its review, or the page of what is on its way. */
  bring(page: Page): void;
}
/** Holds the line while nobody has said yet whether the account is frozen: no figure is better than one that is gone a second later. */
const NOTHING_YET = '\u00a0';
/** The first figure of the room: what they can pay with now. What their limit for 24 hours keeps is named under it, and never counted in it. */
export function Can(): JSX.Element {
  const plug = usePlug(),
    now = useSpendNow(plug);
  if (!now || now.is === 'unknown') return <CanSend />;
  const limit = now.is === 'reading' ? null : now.says(canUse);
  return (
    <div className="py-can" aria-live="polite">
      <h2>
        {now.is === 'late'
          ? hadWords(now.at, 'You could spend')
          : limit === null || now.is === 'reading' || now.held === 'frozen'
            ? 'You can spend'
            : 'You can spend now'}
      </h2>
      <Sum>{now.is === 'reading' ? NOTHING_YET : canUse(now.sum)}</Sum>
      <p className="rk-note">
        {now.is === 'reading' ? NOTHING_YET : [limit, splitSays({ ...now.of, parts: now.parts })].filter(Boolean).join(' ')}
      </p>
    </div>
  );
}
/** What the day still lets go, only where it is what holds them back. */
const heldToday = (now: PayNow): PayNow['today'] | null =>
  now.today && now.most !== null && cmp(now.today.left, now.most) < 0 ? now.today : null;
/** The figure under "You can send now". Whatever counts on from it takes it from here. */
export const sendsNow = (now: PayNow): Dec | null => heldToday(now)?.left ?? now.most;
/** What can go to a person or an address now: the wallet's own dollars. It takes the place of the first figure as soon as somebody is typed or chosen, so that nobody reckons with more than can go to them. */
/** `filled`: a form stands under it, and the way on with a wallet that was cut off stands there. */
export function CanSend({ after, filled = false }: { after?: ReactNode; filled?: boolean }): JSX.Element {
  const plug = usePlug(),
    now = useKnown(plug.pay?.now),
    frozen = useFreeze(plug),
    besides = useKnown(plug.spend?.now)?.parts.find((one) => one.pocket === 'spending')?.amount ?? null,
    speech = useSpeech(),
    { say, money } = speech,
    { leave } = useContext(HouseIs),
    isOff = frozen === false && now?.stopped === true,
    again = isOff ? letThemGo(leave) : undefined,
    cut = frozen === false && !isOff && !filled && now?.shut ? now.cant : undefined,
    today = frozen === false && !isOff && now ? heldToday(now) : null;
  return (
    <div className="py-can" aria-live="polite">
      <h2>{say('You can send now')}</h2>
      <Sum>{!now ? '…' : frozen === null ? NOTHING_YET : money(canUse(frozen || isOff ? '0' : sendsNow(now)))}</Sum>
      {cut ? (
        <WalletCut words={cut} />
      ) : (
        <p className="rk-note">
          {frozen === null ? NOTHING_YET : frozen ? say(FROZEN) : isOff ? say(STOPPED) : (after ?? canSay(now, besides, speech))}
        </p>
      )}
      {again ? (
        <button type="button" className="m-copy py-add" onClick={() => void again.start()}>
          {speech.heard(again.words)}
        </button>
      ) : null}
      {today ? (
        <button type="button" className="m-copy py-add" onClick={() => leave?.({ room: 'more', part: 'limits' })}>
          {say('Daily limit')}
        </button>
      ) : null}
    </div>
  );
}
/** Nothing is there to pay with: the first thing under that figure is the way to money. `sent`: it is for somebody, so only the wallet counts. */
function Empty({ sent, begins }: { sent: boolean; begins: Begins }): JSX.Element | null {
  const plug = usePlug(),
    all = useKnown(plug.spend?.now),
    now = useKnown(plug.pay?.now),
    source = useSource(plug),
    coming = useComing(),
    { leave } = useContext(HouseIs),
    // What comes out of trading lands in the wallet they brought, which is of no use where that one can't pay.
    isOther = !!now?.cant,
    none =
      sent || !all
        ? !!now && !now.off && now.most !== null && isZero(now.most)
        : isZero((all.earlier?.of ?? all).now) && all.parts.every((one) => one.amount !== null);
  if (!none || isOther) return null;
  return source || coming ? (
    <Bring goes={begins.bring} />
  ) : (
    <button type="button" className="m-copy py-add" onClick={() => leave?.({ room: 'money', part: 'add' })}>
      Add money
    </button>
  );
}
const canSay = (now: PayNow | null, besides: Dec | null, { lang, say, money, heard }: Speech = ENGLISH): string =>
  now === null
    ? say('Loading wallet balance')
    : ((now.off ? heard(now.off, 'Payments can’t go out right now.') : now.cant ? heard(now.cant) : null) ??
      (now.most === null
        ? say('Wallet balance unavailable. We’ll keep checking.')
        : now.saved && lang !== 'en'
          ? say('{amount} of it is earning in savings.', { amount: money(cash(now.saved)) })
          : now.saved !== undefined
            ? splitSays({
                bills: null,
                parts: [
                  { pocket: 'wallet', amount: sub(now.most, now.saved ?? '0') },
                  { pocket: 'savings', amount: now.saved },
                ],
              })
            : (now.brought ? say('From {wallet}.', { wallet: now.brought }) : say('From your wallet.')) +
              (besides && !isZero(besides) ? ` ${say('{amount} more is in Spending.', { amount: money(cash(besides)) })}` : '')));

const Go = ({ press, face, title, children }: { press(): void; face: ReactNode; title: ReactNode; children?: ReactNode }): JSX.Element => (
  <button type="button" className="py-hit" onClick={press}>
    {face}
    <span>
      <b>{title}</b>
      {children ? <small>{children}</small> : null}
    </span>
    <Sign of="go" />
  </button>
);
const mark = (of: string): JSX.Element => (
  <i className="rk-dot" aria-hidden>
    <Sign of={of} />
  </i>
);
export const shortAddress = (to: string): string => `${to.slice(0, 6)}…${to.slice(-4)}`;

/** A sale opens in the till's own room where that is open here, else on its public page. */
export function useSale(): (code: string) => void {
  const rooms = useKnown(usePlug().more?.rooms),
    { leave } = useContext(HouseIs);
  return (code) =>
    leave && rooms?.some((one) => one.name === 'till')
      ? leave({ room: 'more', part: `till/pay/${code}` })
      : location.assign(`/pay/${code}${scannedWith(code)}`);
}
/** The one line: a name, an address, a link or a code. What it understood stands under it, and Enter takes the first of it. */
export function Line({
  engine,
  begins,
  said = '',
  figure = false,
  phone = false,
  children,
}: {
  engine: PayPart;
  begins: Begins;
  /** What somebody pressed instead of typing it. */ said?: string;
  /** What they can pay with stands over the line, and follows whom they type. */ figure?: boolean;
  /** Beside Scan there is room for a shorter hint only. */ phone?: boolean;
  /** What stands there while nothing is typed. */ children: ReactNode;
}): JSX.Element {
  const [text, put] = useState(said),
    { has: hasPasses, shops } = usePassShops(text.trim().length > 1),
    /** A bill that came whole needs no second press: opening it pays nothing. */
    type = (next: string): void => {
      const is = meantBy(next, engine, shops);
      // So does a shop's code: its price and who it pays are read next.
      const shop = is.is === 'shop' && isPaidHere(is.code);
      put(is.is === 'bill' || is.is === 'invoice' || shop ? '' : next);
      if (is.is === 'bill') begins.bill(is.id);
      if (is.is === 'invoice') begins.invoice(is.text);
      if (shop) begins.shop(next.trim());
    },
    [camera, look] = useState(false),
    sale = useSale(),
    people = useKnown(usePlug().pay?.people) ?? [],
    meant = meantBy(text, engine, shops),
    /** Shops whose name begins like this. */ alike = meant.is === 'pass' ? [] : passesLike(text, shops),
    lack = useLack(meant.is === 'people' && isSent(meant) ? (meant.asked.amount ?? null) : null),
    near = meant.is === 'name' ? beginsLike(people, meant.name).slice(0, 5) : [],
    whole =
      meant.is === 'name' && /^[a-z0-9_]{3,32}$/i.test(meant.name) && !near.some((p) => keyOf(p) === meant.name.toLowerCase())
        ? meant.name
        : null,
    done = (go: () => void): void => {
      type('');
      go();
    },
    take = (one: Meant): void => {
      if (one.is === 'people') done(() => begins.people(one.asked));
      else if (one.is === 'address') done(() => begins.address(one.to, one.amount));
      else if (one.is === 'bill') done(() => begins.bill(one.id));
      else if (one.is === 'pass') done(() => begins.pass(placeOfForm(one)));
      else if (one.is === 'bank') done(() => begins.invoice(one.text));
      else if (one.is === 'name' && near[0]) done(() => begins.people({ who: [near[0]!] }));
      else if (one.is === 'name' && whole) done(() => begins.people({ names: [whole] }));
    },
    // The camera goes on looking while the page is drawn anew, so it always hands over to the newest of these.
    // Then the first figure is what goes from the wallet: nothing, and why.
    stopped = useKnown(usePlug().pay?.now)?.stopped === true,
    hear = useRef(type),
    read = useCallback((code: string) => {
      look(false);
      hear.current(code.trim());
    }, []);
  useEffect(() => {
    hear.current = type;
  });
  // What was put into the field for a name of a form, and is none.
  useEffect(() => onTold((text) => hear.current(linesOf(text))), []);
  return (
    <>
      {figure ? isSent(meant) || stopped ? <CanSend /> : <Can /> : null}
      <div className="py-line">
        <Sign of="find" />
        <input
          value={text}
          maxLength={2048}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="go"
          aria-label="Pay to"
          placeholder={
            phone
              ? hasPasses
                ? 'Name, shop or address'
                : 'Name or address'
              : hasPasses
                ? 'Name, shop, address or link'
                : 'Name, address or link'
          }
          onChange={(e) => type(e.target.value)}
          onPaste={(e) => {
            // One line would run an invoice's facts into each other.
            const lines = linesOf(e.clipboardData.getData('text'));
            if (!lines.includes('\n') || (meantBy(lines, engine).is === 'unknown' && !/^(?:BCD|SPC)\b/.test(lines))) return;
            e.preventDefault();
            type(lines);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              // Some keyboards put in what was copied without a word about it, so an invoice in one line is read here as well.
              const lines = meant.is === 'unknown' ? linesOf(text) : text;
              if (lines !== text && meantBy(lines, engine).is === 'invoice') type(lines);
              else take(meant);
            }
            if (e.key === 'Escape' && text) {
              e.stopPropagation();
              type('');
            }
          }}
        />
        {text ? (
          <button type="button" aria-label="Clear" onClick={() => type('')}>
            <Sign of="shut" />
          </button>
        ) : (
          <button
            type="button"
            className="py-scan"
            aria-pressed={camera}
            aria-label={camera ? 'Close camera' : 'Scan QR code'}
            onClick={() => look(!camera)}
          >
            <svg viewBox="0 0 16 16" aria-hidden>
              <path d="M2.500 5.500v-2a1 1 0 0 1 1-1h2M10.500 2.500h2a1 1 0 0 1 1 1v2M13.500 10.500v2a1 1 0 0 1-1 1h-2M5.500 13.500h-2a1 1 0 0 1-1-1v-2M4.500 8h7" />
            </svg>
            <span aria-hidden data-verb>
              {camera ? 'Close' : 'Scan'}
            </span>
          </button>
        )}
      </div>
      {camera && !text ? <Camera read={read} /> : null}
      {meant.is === 'nothing' ? (
        camera ? null : (
          children
        )
      ) : (
        <div className="py-hits" role="status">
          {meant.is === 'people' ? (
            <Go
              press={() => take(meant)}
              face={mark(meant.way === 'split' ? 'people' : meant.asked.link ? 'link' : 'person')}
              title={opensAs(meant)}
            >
              {lack
                ? `${short(lack)} more than your wallet balance`
                : [meant.asked.note, meant.asked.every ? `every ${meant.asked.every}` : null].filter(Boolean).join(' · ') ||
                  'Review the details before you confirm'}
            </Go>
          ) : null}
          {(meant.is === 'pass' ? [meant] : alike.map((shop) => ({ shop }))).map((one: PassAt) => (
            <Go
              key={one.shop.id}
              press={() => done(() => begins.pass(placeOfForm(one)))}
              face={<Letter of={one.shop.name} />}
              title={`${one.shop.name}${one.amount ? ` ${cash(one.amount)}` : ''}`}
            >
              Shop pass · {one.shop.about}
            </Go>
          ))}
          {near.map((p) => (
            <Go key={keyOf(p)} press={() => done(() => begins.people({ who: [p] }))} face={<Letter of={p.handle} />} title={nameOf(p)}>
              {knownAs(p)}
            </Go>
          ))}
          {whole ? (
            <Go press={() => done(() => begins.people({ names: [whole] }))} face={mark('find')} title={`Find @${whole}`}>
              New recipient
            </Go>
          ) : null}
          {meant.is === 'name' && !near.length && !whole && !alike.length ? (
            <p className="rk-note">Names have at least 3 letters, digits or _.</p>
          ) : null}
          {meant.is === 'address' ? (
            <Go
              press={() => take(meant)}
              face={mark('wallet')}
              title={`Send ${meant.amount ? `${brief(meant.amount)} ` : ''}to ${shortAddress(meant.to)}`}
            >
              Wallet address. Transfers can’t be reversed.
            </Go>
          ) : null}
          {meant.is === 'shop' ? <FromCode code={meant.code}>We can’t verify this merchant or pay this code yet.</FromCode> : null}
          {meant.is === 'sale' ? (
            <Go press={() => done(() => sale(meant.code))} face={mark('link')} title="Open checkout">
              See the item and price before you pay
            </Go>
          ) : null}
          {meant.is === 'other money' ? <p className="rk-note">Payments are in US dollars. Enter the amount in dollars.</p> : null}
          {meant.is === 'bank' ? (
            <Go press={() => take(meant)} face={mark('out')} title="Pay this bank account">
              Add the name, total and due date
            </Go>
          ) : null}
          {meant.is === 'unknown' && !alike.length ? <p className="rk-note">{meant.why}</p> : null}
        </div>
      )}
      {figure && !camera ? <Empty sent={isSent(meant)} begins={begins} /> : null}
    </>
  );
}
const knownAs = (p: Payee): string =>
  p.other ? 'Different person, same name' : p.was ? `Formerly @${p.was}` : (lastOf(p) ?? 'No payments yet');
/** When money last went between the two, either way. */
const last = (p: Payee): string => ((p.lastPaid ?? p.lastGot) ? dayOf(Math.max(p.lastPaid ?? 0, p.lastGot ?? 0)) : 'New');
/** Whom they paid last, a press each. */
export function People({ begins, most }: { begins: Begins; most: number }): JSX.Element | null {
  const people = useKnown(usePlug().pay?.people);
  if (!people?.length) return null;
  return (
    <div className="py-people" role="group" aria-label="Recipients">
      {people.slice(0, most).map((p) => (
        <button key={keyOf(p)} type="button" onClick={() => begins.people({ who: [p] })}>
          <Letter of={p.handle} />
          <b>{p.handle}</b>
          <small className={p.other ? 'odd' : undefined}>{p.other ? 'someone else' : last(p)}</small>
        </button>
      ))}
    </div>
  );
}
/** The first time: what the line understands, said by letting it be tried. */
export const TRY: readonly (readonly [string, string])[] = [
  ['maya 40 dinner', 'Pay someone'],
  ['split 120 with ana and leo', 'Split a bill'],
  ['ask tomas for 24', 'Request money'],
];
export const Examples = ({ press }: { press?: (line: string) => void }): JSX.Element => (
  <div className="py-try">
    {TRY.map(([line, says]) => {
      // What is pressed is what stood there, in the words of the app's language.
      const shown = alsoCalled(line) ?? line;
      const it = (
        <>
          <b>{shown}</b>
          <small>{says}</small>
        </>
      );
      return press ? (
        <button key={line} type="button" onClick={() => press(shown)}>
          {it}
        </button>
      ) : (
        <div key={line}>{it}</div>
      );
    })}
  </div>
);
export function Ways({
  begins,
  engine: {
    bank,
    abroad: { codes },
  },
  invoice,
  joins,
}: {
  begins: Begins;
  /** The shop they stand in takes nothing of ours. */ joins: () => void;
  engine: Pick<PayPart, 'bank' | 'abroad'>;
  invoice: (id: string) => void;
}): JSX.Element {
  const invoices = useAsked(
    useCallback(() => bank.home(), [bank]),
    8000,
  );
  const home = invoices.is;
  // Any answer means that shops can be paid here, also for somebody whose Spending is still empty.
  const shops = useAsked(
    useCallback(() => bank.shopsOpen(), [bank]),
    null,
  ).is;
  const abroad = !!useAsked(
    useCallback(() => codes(), [codes]),
    null,
  ).is?.length;
  const plug = usePlug(),
    frozen = useFrozen(plug),
    links = useKnown(plug.pay?.now)?.links,
    hasTill = useKnown(plug.more?.rooms)?.some((one) => one.name === 'till'),
    { leave } = useContext(HouseIs),
    all: readonly (readonly [string, string, string, PayAsked])[] = [
      ['in', 'Request money', 'The recipient can pay or decline.', { way: 'ask' }],
      ['people', 'Split a bill', 'Set each share and see who paid.', { way: 'split' }],
      ...(links ? ([['link', 'Send by link', 'The recipient doesn’t need an account yet.', { way: 'pay', link: true }]] as const) : []),
    ];
  return (
    <div className="py-ways">
      {all.map(([sign, title, why, asked]) => (
        <Go key={title} press={() => begins.people(asked)} face={mark(sign)} title={title}>
          {why}
        </Go>
      ))}
      {home?.unavailable ? (
        <p className="rk-note" role="status">
          The bank is unavailable. You can still check or cancel scheduled payments.
        </p>
      ) : null}
      {home?.orders
        .filter(
          (o) =>
            o.reference &&
            (home.unavailable ||
              o.stage === 'waiting' ||
              o.stage === 'reserved' ||
              o.stage === 'cancelling' ||
              o.stage === 'review' ||
              o.stage === 'submitting'),
        )
        .map((o) => (
          <Go
            key={o.id}
            press={() => invoice(o.plan)}
            face={mark('out')}
            title={`${home.payees.find((p) => p.id === o.payee)?.name ?? 'Invoice'} · ${o.reference}`}
          >
            {cash(fromMinor(o.debit))} · {o.missing ? `${cash(fromMinor(o.missing))} missing` : receiptLine(o, frozen)}
          </Go>
        ))}
      {!invoices.lost && canStartInvoice(home) ? (
        <Go press={() => invoice('new')} face={mark('out')} title="Pay an invoice">
          {home?.onlyWallet ? 'Pay it from your wallet.' : 'Pay now or on the due date.'}
        </Go>
      ) : null}
      {(shops !== undefined && !home?.unavailable) || abroad ? (
        <Go press={() => begins.shop(null)} face={mark('wallet')} title="Scan a shop’s code">
          {abroad ? 'Indonesia, Singapore, Thailand, Malaysia, Brazil and India. ' : 'QRIS in Indonesia. '}You pay in dollars, the shop gets{' '}
          {abroad ? 'its own money' : 'rupiah'}.
        </Go>
      ) : null}
      {hasTill && leave ? (
        <Go press={() => leave({ room: 'more', part: 'till' })} face={mark('wallet')} title="Take a payment">
          In person. The customer pays by phone.
        </Go>
      ) : null}
      {hasTill ? (
        <Go press={joins} face={mark('link')} title="A shop that isn’t here yet">
          It opens an account while you wait, and you pay it.
        </Go>
      ) : null}
    </div>
  );
}
/** Whether the card for the shops has a place here: not while nobody can get one and this person has none. */
export const useHasCard = (): boolean => !useKnown(usePlug().more?.rooms)?.find((one) => one.name === 'card')?.closed;
const STAYS = (): void => undefined;
/** The card they pay shops with: pressed, it opens its own room. Which one that is, the room itself says (`opensOnWallet`), so both show the same. */
export function AtShop({ engine }: { engine: PayPart }): JSX.Element {
  const { leave } = useContext(HouseIs),
    now = useCards(engine.card, '', STAYS),
    onWallet = now.all ? opensOnWallet(engine.card, '', now) : null,
    card = onWallet === false && now.card && isOpen(now.card) ? now.card : null,
    first = onWallet ? engine.card.walletCard : undefined,
    wallet = useAsked(
      useCallback(async () => first?.read(), [first]),
      first ? 15000 : null,
    ),
    own =
      first && wallet.is?.current
        ? {
            panTail: wallet.is.cardId.slice(-4).toUpperCase(),
            status: wallet.is.current.frozen ? ('frozen' as const) : ('active' as const),
          }
        : undefined;
  return (
    <button type="button" className="py-shop" onClick={() => leave?.({ room: 'more', part: 'card' })}>
      <Plate engine={engine.card} card={card ?? own} name={card ? card.purpose?.trim() || 'Everyday' : own ? 'Wallet' : undefined} />
      <span>
        <b>Pay by card</b>
        <small>
          {card
            ? now.lost || now.reportLost
              ? 'Card details unavailable.'
              : card.status === 'active' && !now.report
                ? 'Loading card'
                : shopSays(card, now.report)
            : first
              ? wallet.lost !== null
                ? 'Card details unavailable.'
                : !wallet.is
                  ? 'Loading card'
                  : !own
                    ? 'Create a card to pay from your wallet.'
                    : own.status === 'frozen'
                      ? 'Wallet card frozen'
                      : 'Pay from your wallet.'
              : onWallet === false
                ? now.makes === true
                  ? 'Create a card to pay from Spending.'
                  : now.makes === false
                    ? 'Cards are unavailable.'
                    : 'Loading card'
                : now.lost
                  ? 'Card details unavailable.'
                  : 'Loading card'}
        </small>
      </span>
      <Sign of="go" />
    </button>
  );
}

// ---------------------------------------------------------------- a bill
/** A shop's bill: how much, with which card, and one yes. `hold` is the press of the screen it stands on. */
export function Bill({
  engine,
  id,
  hold,
  back,
}: {
  engine: PayPart;
  id: string;
  hold(p: { off: boolean; go(): void; words: string }): ReactNode;
  back(): void;
}): JSX.Element {
  const now = useBill(engine, id),
    { leave } = useContext(HouseIs),
    { bill, amount } = now,
    says = billSays(now),
    asks = !!bill && canBePaid(bill) && !(bill.seller && !bill.mine);
  return (
    <div className={`py-bill ${bill?.state ?? 'none'}`}>
      <header>
        <Letter of={bill?.shop ?? '·'} />
        <h2>{bill?.shop ?? 'Bill'}</h2>
        <button type="button" className="m-copy" onClick={back}>
          {!bill || canBePaid(bill) ? 'Cancel' : 'Done'}
        </button>
      </header>
      {amount ? <Sum>{cash(amount)}</Sum> : null}
      <p className="py-state" role="status">
        {bill?.state === 'paid' ? (
          <svg viewBox="0 0 16 16" aria-hidden>
            <path d="M3.400 8.400l3 3 6.200-6.800" />
          </svg>
        ) : null}
        {says.state}
      </p>
      {says.means ? <p className="rk-note">{says.means}</p> : null}
      {asks ? (
        <>
          {now.cards?.length ? (
            <div className="py-cards" role="radiogroup" aria-label="Pay with">
              {now.cards.map((card) => {
                const no = cantPay(card, bill);
                return (
                  <button
                    key={card.id}
                    type="button"
                    role="radio"
                    aria-checked={card.id === now.card?.id}
                    disabled={!!no || now.busy || now.pressed}
                    onClick={() => now.choose(card.id)}
                  >
                    <Small engine={engine.card} cold={!!no} />
                    <span>
                      <b>{card.purpose?.trim() || 'Everyday'}</b>
                      <small>{no ?? `•• ${card.panTail}`}</small>
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="rk-note">
              {now.cards
                ? 'You need a card to pay this bill.'
                : now.cardsLost
                  ? 'Cards unavailable. We’ll keep checking.'
                  : 'Loading cards'}
            </p>
          )}
          {now.card ? (
            <p className={now.lacks ? 'rk-warn' : 'rk-note'}>
              {now.has === null ? 'Available on card unknown.' : `Available on card · ${canUse(now.has)}.`}
              {now.why ? ` ${now.why}` : ''}
              {now.spending !== null && (now.ready || now.spending !== now.has)
                ? ` Spending · ${now.ready && amount ? afterSays(now.spending, amount).words : canUse(now.spending)}.`
                : ''}
              {now.ready ? ' No fee.' : ''}
            </p>
          ) : null}
          {now.bad ? (
            <p className="rk-warn" role="alert">
              {now.bad}
            </p>
          ) : null}
          {now.cards && !now.cards.length ? (
            <button type="button" className="press" onClick={() => leave?.({ room: 'more', part: 'card' })}>
              Get a card
            </button>
          ) : now.lacks && !now.pressed && now.card && !now.needsMoney ? (
            <button
              type="button"
              className="press"
              onClick={() => leave?.({ room: 'more', part: now.card ? `card/${now.card.id}` : 'card' })}
            >
              View card
            </button>
          ) : now.needsMoney && !now.pressed ? (
            <button type="button" className="press" onClick={() => leave?.({ room: 'money', part: 'add' })}>
              Add money
            </button>
          ) : (
            hold({
              off: !now.ready,
              go: () => void now.pay(),
              words: now.busy
                ? 'Confirming payment'
                : now.pressed
                  ? 'Hold to retry the same payment'
                  : bill.state === 'declined'
                    ? `Hold to retry ${cash(amount!)}`
                    : `Hold to pay ${cash(amount!)}`,
            })
          )}
        </>
      ) : null}
      {bill?.state === 'declined' && now.card && !now.pressed ? (
        <button type="button" className="m-copy" onClick={() => leave?.({ room: 'more', part: now.card ? `card/${now.card.id}` : 'card' })}>
          See reason
        </button>
      ) : null}
    </div>
  );
}
