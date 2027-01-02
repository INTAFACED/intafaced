/** Paying at an Indonesian shop's till: its code, the price in rupiah and in dollars, one hold, and what the shop has then. */
import { useCallback, useContext, useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { clockTime, dayDate } from '../../../../shared/time.ts';
import { bankAmount } from '../../../base/bank-amount.ts';
import { billTime, wholeMinute } from '../../../base/bill-goes.ts';
import { cmp, isZero, sub } from '../../../base/dec.ts';
import { useFreeze } from '../../../base/frozen.ts';
import { hoursSay } from '../../../base/offer-hours.ts';
import { rupiah, wholeRupiah } from '../../../base/rupiah.ts';
import type { BankOrder, BankPlan, TillShop } from '../../../plug/rooms/bank.ts';
import type { Dec } from '../../../plug.ts';
import type { Move } from '../../../plug/money.ts';
import type { PayPart } from '../../../plug/rooms/pay.ts';
import { HouseIs, Sign, usePlug, useKnown } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { sumIn } from '../../columns/outcome.ts';
import type { Page } from '../../columns/trail.ts';
import { HALTED } from '../../../base/stopped.ts';
import { FROZEN } from '../../pay/words.ts';
import { Letter, ReceiptNo, Sum, afterSays, brief, canUse, fromMinor, isLateBack, useAsked, useOne } from '../family.tsx';
import { LoanFor } from '../borrow/to-pay.tsx';
import { TestMoney } from '../test-money.tsx';
import { Code } from '../till/ticket.tsx';
import { topUpPage, useTopUp, type More } from './bring.tsx';
import { Camera } from './camera.tsx';
import { BACK_TO_WALLET, FromBoth, fromSays, PayFrom, RaiseLimit, useOwnWallet, type From } from './pay-from.tsx';
import { useSpending } from './invoice.tsx';
import { Abroad, AbroadLately, AbroadReceipt, AbroadTries, isAbroad, isPaidHere, receiptOf, WAITS_MS } from './abroad.tsx';
import { ASKED, useAsking, WalletAsking, WalletCut } from '../../pay/wallet-asks.tsx';
import { Top } from './shop-top.tsx';
import './shop-pay.css';

/** The code that was scanned. It stays out of the address: an address can be opened again tomorrow, and a bill can't. */
let scanned: string | null = null;
export const scan = (code: string | null): void => {
  scanned = code;
};
const NOT_NOW = 'Shops can’t be paid right now. Nothing was sent. Pay another way.';
/** Nobody can confirm what a dollar is worth in rupiah, or the partner's price is too far from it. */
const NO_RATE = 'There’s no fair rate for rupiah right now. Nothing was sent. Pay another way.';
/** The partner takes the guest's own dollars, and only from somebody whom it has checked. */
const NO_GUEST = 'The partner that pays the shop doesn’t know you yet. Nothing was sent. Pay another way.';
const WHY_NOT = { rate: NO_RATE, guest: NO_GUEST } as const;
/** Nobody here can call them back, so it stands before the hold. */
const STRAIGHT = 'Your dollars go straight to the partner that pays the shop. If the shop can’t be paid, the partner sends them back.',
  STRAIGHT_FEE =
    'Your dollars go straight to the partner that pays the shop. If the shop can’t be paid, the partner sends all of them back, its fee included.';
type Bank = PayPart['bank'];
/** A part of nothing is none. */
const taken = (ours: string | undefined): boolean => !!ours && ours !== '0';
export type HoldOf = (p: { off: boolean; go(): void; words: string }) => ReactNode;
interface Props {
  readonly engine: PayPart;
  /** The number of a payment that was sent. None: a code is being read. */ readonly id: string | undefined;
  readonly to: (where: string) => void;
  readonly hold: HoldOf;
  /** Money that has to come over first, over this bill. Null: it came, so back to the bill. */ readonly bring: (page: Page | null) => void;
}
export function ShopPay({ engine, id, to, hold, bring }: Props): JSX.Element {
  const { leftOpen } = engine,
    [code, read] = useState(scanned),
    // Whoever comes back while a payment of theirs has no end yet, or has one they haven't read, gets that one before the scanner.
    [left, come] = useState(leftOpen.read),
    shown = id ?? (code ? undefined : left?.where),
    since = id ? undefined : left?.at,
    away = receiptOf(shown),
    told = useCallback(() => (shown ? leftOpen.told(shown) : undefined), [leftOpen, shown]),
    take = (next: string | null): void => {
      scanned = next;
      read(next);
      come(next === null ? leftOpen.read() : null);
      if (id) to('shop');
    },
    done = (): void => {
      told();
      take(null);
    };
  return (
    <div className="py-bill py-till">
      <TestMoney />
      {away ? (
        <AbroadReceipt key={away} abroad={engine.abroad} id={away} since={since} told={told} done={done} />
      ) : shown ? (
        <Paid key={shown} bank={engine.bank} id={shown} since={since} told={told} done={done} />
      ) : code && isAbroad(engine.scan(code)) ? (
        <Abroad key={code} engine={engine} code={code} to={to} hold={hold} bring={bring} back={() => take(null)} />
      ) : code ? (
        <Bill key={code} engine={engine} code={code} to={to} hold={hold} bring={bring} back={() => take(null)} />
      ) : (
        <Scan engine={engine} read={take} to={to} back={() => to('')} />
      )}
    </div>
  );
}

function Scan({
  engine,
  read,
  to,
  back,
}: {
  engine: PayPart;
  read(code: string): void;
  to: (where: string) => void;
  back(): void;
}): JSX.Element {
  const { bank } = engine,
    [camera, look] = useState(false),
    [pasted, paste] = useState(''),
    codes = useAsked(
      useCallback(() => bank.shopCodes(), [bank]),
      null,
    ).is,
    isOpen = useAsked(
      useCallback(() => bank.shopsOpen(), [bank]),
      5_000,
    ).is,
    offers = useAsked(
      useCallback(() => bank.shopOffers(), [bank]),
      30_000,
    ).is,
    others =
      useAsked(
        useCallback(() => engine.abroad.codes(), [engine]),
        null,
      ).is ?? [],
    [shown, show] = useState<string | null>(null),
    hear = useRef(read),
    seen = useCallback((code: string) => hear.current(code.trim()), []);
  useEffect(() => {
    hear.current = read;
  });
  return (
    <>
      <Top title="Pay a shop" press={back} words="Cancel" />
      <p className="rk-note">
        {others.length
          ? 'Scan the code at the till. You see the price in the shop’s money and in dollars before you pay.'
          : 'Scan the QRIS code at the till. You see the price in rupiah and dollars before you pay.'}
      </p>
      {isOpen === false ? (
        <p className="rk-warn" role="status">
          {NOT_NOW}
        </p>
      ) : null}
      {camera ? <Camera read={seen} /> : null}
      <button type="button" className="press" onClick={() => look(!camera)}>
        {camera ? 'Close camera' : others.length ? 'Scan code' : 'Scan QRIS code'}
      </button>
      <label className="py-paste">
        <span>No camera? Paste the code</span>
        <input
          value={pasted}
          maxLength={512}
          placeholder="000201…"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          onChange={(e) => {
            const code = e.target.value.trim();
            if (isPaidHere(engine.scan(code))) read(code);
            else paste(e.target.value);
          }}
        />
      </label>
      {pasted.trim() ? (
        <p className="rk-note" role="status">
          {others.length ? 'This isn’t a whole code of a shop yet.' : 'This isn’t a whole QRIS code yet.'}
        </p>
      ) : null}
      {offers?.length ? (
        <section className="py-tries py-firsts">
          <h3>5% of your first bill comes back</h3>
          <ul>
            {offers.map((one) => (
              <li key={`${one.name} ${one.city}`}>
                <Letter of={one.name} />
                <span>
                  <b>
                    {one.name}, {one.city}
                  </b>
                  <small>
                    {one.now ? 'Now · ' : ''}
                    {hoursSay(one)} · bills up to {rupiah(one.upTo)}
                  </small>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {codes?.length ? (
        <section className="py-tries">
          <h3>No code at hand? Try one of these</h3>
          {codes.map((one) => (
            <div key={one.code}>
              <button type="button" className="py-hit" onClick={() => read(one.code)}>
                <Letter of={one.name} />
                <span>
                  <b>{one.minor ? `${one.name} · ${rupiah(one.minor)}` : one.name}</b>
                  <small>{one.about}</small>
                </span>
                <Sign of="go" />
              </button>
              <button
                type="button"
                className="m-copy"
                aria-expanded={shown === one.code}
                onClick={() => show(shown === one.code ? null : one.code)}
              >
                {shown === one.code ? 'Hide code' : 'Show code to scan'}
              </button>
              {shown === one.code ? <Code url={one.code} words="On your phone, open Pay and press Scan." copy="Copy code" /> : null}
            </div>
          ))}
        </section>
      ) : null}
      <AbroadLately abroad={engine.abroad} to={to} />
      {others.length ? <AbroadTries codes={others} read={read} /> : null}
    </>
  );
}

/** What the total holds beyond the rupiah at their rate, so that whoever adds it up gets to the cent what leaves. Nothing where the rate is all of it. */
function AtRate({ debit, ours, theirs }: { debit: string; ours?: string | undefined; theirs?: string | undefined }): JSX.Element | null {
  if (theirs === undefined || (!taken(theirs) && !taken(ours))) return null;
  return (
    <>
      <div>
        <dt>At this rate</dt>
        <dd>{cash(fromMinor(String(BigInt(debit) - BigInt(ours ?? '0') - BigInt(theirs))))}</dd>
      </div>
      {taken(theirs) ? (
        <div>
          <dt>Partner’s fee</dt>
          <dd>{cash(fromMinor(theirs))}</dd>
        </div>
      ) : null}
    </>
  );
}
/** Why our part is what it is. Nothing where nobody could say whether they trade here. */
function Terms({ ours, free }: { ours?: string | undefined; free?: string | undefined }): JSX.Element | null {
  const why =
    free === undefined
      ? taken(ours)
        ? 'Our part is already in the price. If you trade here, your first $300 a month in shops has none.'
        : null
      : free === '0'
        ? 'You have paid shops $300 this month without our part. That starts again with the new month.'
        : `You trade here, so your first $300 a month in shops has no part of ours. ${cash(fromMinor(free))} of it is left.`;
  return why ? <p className="rk-note">{why}</p> : null;
}

const comingSays = ({ state, arrives }: Move): string =>
  state === 'needs you'
    ? 'Your transfer from Trading waits for you.'
    : `${arrives === null ? 'Your money' : cash(arrives)} is on its way from Trading. You can pay as soon as it’s here.`;
/** One move either way, so one fee. What the larger one leaves for the next bill is said before anything is pressed. */
function MoveCosts({ fee, more, isOwn }: { fee: Dec; more: More | null; isOwn: boolean }): JSX.Element | null {
  const isFree = isZero(fee),
    each = isFree
      ? ''
      : more
        ? `Each includes the same ${sumIn('USDC', fee)} fee.`
        : `Includes a ${sumIn('USDC', fee)} fee, the same for any amount.`,
    then = !more
      ? ''
      : isOwn
        ? `With ${brief(more.arrives)}, ${isFree ? '' : `${cash(more.leaves)} leaves Trading and `}${cash(more.left)} stays in your wallet after this bill.`
        : `With ${brief(more.arrives)}, ${isFree ? '' : `${cash(more.leaves)} leaves Trading and `}${cash(more.left)} stays in Spending after this bill.`;
  return each || then ? <p className="rk-note">{[each, then].filter(Boolean).join(' ')}</p> : null;
}
interface BillProps {
  readonly engine: PayPart;
  readonly code: string;
  readonly to: (where: string) => void;
  readonly hold: HoldOf;
  readonly bring: Props['bring'];
  readonly back: () => void;
}
function Bill({ engine, code, to, hold, bring, back }: BillProps): JSX.Element {
  const { bank, leftOpen } = engine,
    asked = useAsked(
      useCallback(() => bank.shop(code), [bank, code]),
      null,
    ),
    shop = asked.is,
    says = engine.scan(code);
  if (shop === undefined)
    return (
      <>
        <Top title="Pay a shop" press={back} words="Cancel" />
        <p role="status">{asked.lost === null ? 'Reading the code…' : 'This shop can’t be checked right now. Nothing was paid.'}</p>
        {asked.lost === null ? null : (
          <button type="button" className="press" onClick={() => void asked.again()}>
            Check again
          </button>
        )}
      </>
    );
  if (shop === null || shop.paid || shop.taken || shop.closed)
    return shop?.paid ? (
      <Paid bank={bank} id={shop.paid} done={back} />
    ) : (
      <>
        <Top title={shop?.name ?? 'This shop can’t be paid here'} press={back} words="Done" />
        <p role="status">
          {shop?.closed
            ? 'The shop cancelled this code. Nothing left your account. Ask for a new one.'
            : shop
              ? 'This bill has already been paid. Nothing left your account.'
              : `${says?.name ? `The code says ${says.name}. ` : ''}Only simulated shops can be paid so far. Nothing left your account.`}
        </p>
      </>
    );
  return <Ask bank={bank} leftOpen={leftOpen} shop={shop} code={code} to={to} hold={hold} bring={bring} back={back} />;
}
function Ask({
  bank,
  leftOpen,
  shop,
  code,
  to,
  hold,
  bring,
  back,
}: Omit<BillProps, 'engine'> & Pick<PayPart, 'bank' | 'leftOpen'> & { shop: TillShop }): JSX.Element {
  const [typed, type] = useState(''),
    // One number for this scan. A second press, or one after a lost answer, asks for the same payment again.
    [id, renew] = useState(() => crypto.randomUUID()),
    { busy, bad, run, hush } = useOne(),
    [sure, be] = useState(false),
    { leave } = useContext(HouseIs),
    frozen = useFreeze(usePlug()),
    [more, tip] = useState(''),
    [chosen, choose] = useState<From | null>(null),
    bill = shop.minor ?? wholeRupiah(typed),
    extra = /^0*$/.test(more.trim()) ? '0' : wholeRupiah(more),
    minor = bill && extra ? String(BigInt(bill) + BigInt(extra)) : null,
    asked = useAsked(
      useCallback(async () => {
        const at = Date.now();
        return minor ? { at, price: await bank.quote(shop.payee, minor, code) } : null;
      }, [bank, shop.payee, minor, code]),
      minor ? 10_000 : null,
    ),
    read = asked.is?.price,
    price = read?.minor === minor && read.currency === 'IDR' ? read : null,
    preview = price?.preview,
    costs = price ? fromMinor(price.debit) : null,
    has = useSpending(),
    // Whoever keeps their dollars in their wallet has no Spending to choose.
    onlyOwn = !!useKnown(usePlug().spend?.now) && has === undefined,
    missing = preview?.missing ? fromMinor(preview.missing) : null,
    short = missing !== null,
    over = !!preview && !!costs && (cmp(costs, preview.nowLeft) > 0 || !!preview.leavesMs),
    notNow = !!preview?.notNow,
    first = preview?.back,
    // Only the wallet can pay it then, and our contract that joins a part out of savings isn't in between.
    straight = preview?.straight,
    own = useOwnWallet('shop', !!straight),
    asks = useAsking(),
    partner = preview?.wallet,
    ownNo = costs ? own.no(costs) : null,
    split = costs && ownNo === null ? own.parts(costs) : null,
    // The wallet, as long as it can pay this. Spending where only that can without savings. What they chose themselves stays.
    from: From = straight
      ? 'wallet'
      : !partner
        ? 'spending'
        : (chosen ?? (own.shut || (ownNo === null && !split) || !has || short ? 'wallet' : 'spending')),
    isOwn = from === 'wallet',
    both = isOwn ? split : null,
    // The bank has the money already, and the list of what is there is read a moment later: until then it isn't called short.
    still = !!preview && !short && !!costs && !!has && cmp(has, costs) < 0,
    // Nobody moves money for a bill that can't be paid afterwards either.
    lacks = notNow || frozen || own.halted ? null : isOwn ? (costs ? own.lacks(costs) : null) : over ? null : missing,
    began = useRef(false),
    {
      coming,
      settling,
      move,
      more: fifty,
      less,
    } = useTopUp(isOwn ? own.brings(lacks) : lacks, isOwn ? own.at : (asked.is?.at ?? null), from, () => {
      if (began.current) bring(null);
      began.current = false;
      void asked.again();
    }),
    brings = move && typeof move === 'object' && 'leaves' in move ? move : null,
    why = move && typeof move === 'object' && 'why' in move ? move.why : null,
    goBring = (page: Page): void => {
      began.current = true;
      bring(page);
    },
    ready =
      !!price &&
      !!preview &&
      !busy &&
      frozen === false &&
      asked.lost === null &&
      !notNow &&
      !own.halted &&
      (isOwn ? ownNo === null : !short && !over);
  const pay = (): void =>
    void run('pay', async () => {
      if (!ready || !price) return;
      // Then it isn't sent at all, and nobody has to wait for what became of it.
      if (navigator.onLine === false) throw new Error('No connection. Nothing was sent. Try again once you’re back online.');
      const { payee, debit, currency, fee } = price;
      const plan: BankPlan = {
        ...{ payee, debit, currency, fee, minor: price.minor, id },
        ...{ source: 'new', cadence: 'once', times: '1', firstMs: 'now', shopCode: code },
        ...(shop.usual ? { warned: shop.usual } : {}),
        ...(first ? { back: first.cents } : {}),
      };
      // Written down first: the page can go at any moment from here on.
      leftOpen.pressed(id);
      try {
        if (isOwn && (partner || straight))
          await bank.fromWallet(plan, { shop: shop.name, ours: preview.ours ?? '0', partner, savings: both?.savings, straight });
        else await bank.schedule(plan);
      } catch (error) {
        // Only a clear no leaves this bill open here. After any other answer it may have been paid, so the payment itself is looked up.
        if (error instanceof Error && error.name === 'BankRefusal') {
          leftOpen.told(id);
          // Their wallet never signs that one any more. The next hold is another payment, from wherever they choose then.
          // Where nobody answered, the bank may have written it down all the same: from the wallet it is the same one again.
          if (isOwn && !('unheard' in error)) renew(crypto.randomUUID());
          void asked.again();
          throw error;
        }
      }
      to(`shop/${id}`);
    });
  if (shop.usual && !sure)
    return (
      <>
        <Top title={shop.name} city={shop.city} press={back} words="Cancel" />
        <p className="rk-warn" role="alert">
          This code may not be the shop’s. {shop.name} is known here by the number ending in {shop.usual}. This code pays the one ending in{' '}
          {shop.tail}.
        </p>
        <p className="rk-note">Ask at the till for the shop’s own code. Nothing has left your account.</p>
        <button type="button" className="press" onClick={back}>
          Scan another code
        </button>
        <button type="button" className="m-copy" onClick={() => be(true)}>
          The shop says {shop.tail} is right
        </button>
      </>
    );
  return (
    <>
      <Top title={shop.name} city={shop.city} press={back} words="Cancel" />
      {shop.minor ? (
        <Sum>{rupiah(shop.minor)}</Sum>
      ) : (
        <label className="py-much">
          <span>Rp</span>
          <input
            aria-label="Amount in rupiah"
            inputMode="numeric"
            placeholder="0"
            autoComplete="off"
            maxLength={16}
            disabled={!!busy}
            value={typed}
            onChange={(e) => {
              hush();
              type(e.target.value);
            }}
          />
        </label>
      )}
      {shop.charge ? (
        <p className="rk-note">{`${rupiah(String(BigInt(shop.minor!) - BigInt(shop.charge)))}, and the shop adds ${rupiah(shop.charge)}.`}</p>
      ) : null}
      {shop.asksTip ? (
        <label className="py-tip">
          <span>Tip, if you like</span>
          <span>Rp</span>
          <input
            aria-label="Tip in rupiah"
            inputMode="numeric"
            placeholder="0"
            autoComplete="off"
            maxLength={12}
            disabled={!!busy}
            value={more}
            onChange={(e) => {
              hush();
              tip(e.target.value);
            }}
          />
        </label>
      ) : null}
      {(typed && !bill) || !extra ? <p className="rk-note">Enter whole rupiah.</p> : null}
      {minor ? (
        <dl className="py-sums">
          {extra !== '0' ? (
            <div>
              <dt>The shop gets</dt>
              <dd>{rupiah(minor)}</dd>
            </div>
          ) : null}
          <div>
            <dt>You pay</dt>
            <dd>
              <b>{costs ? cash(costs) : '…'}</b>
            </dd>
          </div>
          <div>
            <dt>Rate</dt>
            <dd>{preview ? `$1 = ${rupiah(preview.perDollar)}` : '…'}</dd>
          </div>
          {price && preview ? <AtRate debit={price.debit} ours={preview.ours} theirs={preview.theirs} /> : null}
          <div>
            <dt>Rounding</dt>
            <dd>Up to the next cent</dd>
          </div>
          <div>
            <dt>Our part</dt>
            <dd>{preview ? (taken(preview.ours) ? `${cash(fromMinor(preview.ours!))} of it, at most 2%` : 'None') : '…'}</dd>
          </div>
          {both ? (
            <FromBoth of={both} />
          ) : (
            <div>
              <dt>{isOwn ? fromSays(own) : 'From Spending'}</dt>
              <dd>
                {isOwn
                  ? costs && !ownNo
                    ? afterSays(own.has, costs).words
                    : canUse(own.has)
                  : missing && costs
                    ? canUse(sub(costs, missing))
                    : costs
                      ? afterSays(still ? undefined : has, costs).words
                      : canUse(has)}
              </dd>
            </div>
          )}
          {first ? (
            <div>
              <dt>Back to you</dt>
              <dd>
                {cash(fromMinor(first.cents))} on {dayDate(Number(first.atMs))}
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      {partner && !onlyOwn && !straight ? (
        <PayFrom
          is={from}
          set={(next) => {
            choose(next);
            renew(crypto.randomUUID());
          }}
          off={!!busy}
          has={[own.has, has]}
          brought={own.brought}
        />
      ) : null}
      {first ? <p className="rk-note">Your first bill at this shop. It is yours after seven days, if the bill isn’t given back.</p> : null}
      {preview ? <Terms {...preview} /> : null}
      {both && own.after(both) ? <p className="rk-note">{own.after(both)}</p> : null}
      {both ? <p className="rk-note">{BACK_TO_WALLET}</p> : null}
      {straight && !notNow ? <p className="rk-note">{taken(preview?.theirs) ? STRAIGHT_FEE : STRAIGHT}</p> : null}
      {/* One thing went wrong, so one sentence says it: what came of the hold, or else that nothing can be read. */}
      {asked.lost !== null && !bad ? <p className="rk-warn">The price can’t be read right now. Nothing was paid.</p> : null}
      {frozen || own.halted ? <p className="rk-warn">{frozen ? FROZEN : HALTED}</p> : null}
      {notNow && !own.halted && !(isOwn && costs && own.tooMuch(costs)) ? (
        <p className="rk-warn">{preview.why ? WHY_NOT[preview.why] : NOT_NOW}</p>
      ) : null}
      {lacks && !settling ? (
        <p className={coming ? 'rk-note' : 'rk-warn'} role="status">
          {coming ? comingSays(coming) : isOwn ? ownNo : `Spending is ${cash(lacks)} short.`}
        </p>
      ) : null}
      {isOwn && ownNo && !own.shut && !lacks && !own.halted && asked.lost === null ? (
        <p className="rk-warn" role="status">
          {ownNo}
        </p>
      ) : null}
      {isOwn && !frozen && !busy && asked.lost === null && costs && !own.tooMuch(costs) ? <RaiseLimit costs={costs} /> : null}
      {over && !isOwn ? (
        <p className="rk-warn">
          {preview.leavesMs
            ? 'That’s more than can go to a new shop today.'
            : `Only ${cash(preview.nowLeft)} more can leave Spending right now.`}
        </p>
      ) : null}
      {bad ? (
        <p className="rk-warn" role="alert">
          {bad}
        </p>
      ) : null}
      {lacks && !coming && why ? (
        <p className="rk-warn">{why}</p>
      ) : lacks ? (
        <>
          <button
            type="button"
            className="press"
            disabled={!coming && (move === null || asked.lost !== null)}
            onClick={() =>
              coming
                ? goBring({ k: 'move', id: coming.id })
                : brings
                  ? goBring(topUpPage(brings.leaves, from))
                  : leave?.({ room: 'money', part: 'add' })
            }
          >
            {coming
              ? 'View transfer'
              : settling
                ? 'Checking the bill…'
                : brings
                  ? `Move ${cash(brings.leaves)} from Trading`
                  : move
                    ? 'Add money'
                    : 'Checking Trading…'}
          </button>
          {brings && fifty ? (
            <button
              type="button"
              className="press quiet"
              disabled={asked.lost !== null}
              onClick={() => goBring(topUpPage(fifty.leaves, from))}
            >
              {isOwn ? `Bring ${brief(fifty.arrives)} to your wallet` : `Bring ${brief(fifty.arrives)} to Spending`}
            </button>
          ) : null}
          {brings ? <MoveCosts fee={brings.fee} more={fifty} isOwn={isOwn} /> : null}
          {isOwn && less && !own.savingsFirst ? <LoanFor lacks={less} /> : null}
        </>
      ) : isOwn && own.shut ? (
        <WalletCut words={own.shut} />
      ) : (
        <>
          <WalletAsking />
          {hold({ off: !ready, go: pay, words: busy ? (asks ? ASKED : 'Paying…') : costs ? `Hold to pay ${cash(costs)}` : 'Hold to pay' })}
        </>
      )}
    </>
  );
}

const OVER = ['cancelled', 'stopped', 'returned', 'kept'];
// Once paid, the shop can still give some or all of it back while the receipt is open.
function checkAgain(order: BankOrder | null): number | null {
  if (order?.stage === 'arrived') return order.backCents === order.debit ? null : 5_000;
  // Dollars on their way back take hours, and nobody stands at a till for them.
  if (order?.stage === 'returning') return 15_000;
  return order && OVER.includes(order.stage) ? null : order?.fromWallet ? 1_000 : 2_000;
}
/** The shop has its rupiah. From their wallet that is so before the network has written the last step down, and nobody has to stand there for that. */
const hasIt = (order: BankOrder): boolean =>
  order.stage === 'arrived' || (order.stage === 'on_way' && !!order.fromWallet && !order.elsewhere);
/** Dollars that the shop gave back and that aren't there yet, in the words that the shop reads too. */
const onWayBack = (cents: string, sinceMs: string, into: string): string =>
  isLateBack(sinceMs)
    ? `${cash(fromMinor(cents))} is on its way to ${into} and takes longer than usual. It arrives by itself.`
    : `${cash(fromMinor(cents))} is on its way to ${into}. Usually there within a minute.`;
/** Of a payment that was reversed: what isn't with them yet. What the shop gave back before, or for their first bill, they have already. */
function stillComing({ debit, backCents, newGuest }: BankOrder): string | null {
  const there = BigInt(backCents ?? '0') + (newGuest?.state === 'came' ? BigInt(newGuest.cents) : 0n),
    left = BigInt(debit) - there;
  return left > 0n ? cash(fromMinor(String(left))) : null;
}
/**
 * The same where the dollars went straight to the partner and it hasn't paid the shop, or took that back. Only its word ends it and nobody here holds the
 * dollars, so none of this promises them. Null: the words of every other payment fit.
 */
function straightSays(order: BankOrder): { readonly state: string; readonly means: string } | null {
  const costs = cash(fromMinor(order.debit)),
    coming = order.arrivedMs ? (stillComing(order) ?? costs) : costs,
    by = order.backByMs ? wholeMinute(Number(order.backByMs)) : null,
    why = order.arrivedMs ? 'It was paid, and then reversed.' : 'The shop couldn’t be paid.';
  switch (order.stage) {
    case 'waiting':
      return order.inDoubt
        ? { state: 'Checking', means: `It isn’t clear yet whether ${costs} left your wallet. Don’t pay this again.` }
        : null;
    case 'submitting':
    case 'review':
      return order.inDoubt || order.stage === 'review'
        ? {
            state: 'Checking',
            means: `The partner hasn’t said yet whether the shop was paid. ${costs} left your wallet. Don’t pay this again.`,
          }
        : { state: 'Paying', means: `${costs} is with the partner that pays the shop. Don’t pay this again.` };
    case 'returning':
      return {
        state: order.arrivedMs ? 'On its way back' : 'Not paid',
        means:
          by === null
            ? `${why} ${coming} is on its way back to your wallet.`
            : by > Date.now()
              ? `${why} ${coming} is on its way back to your wallet, by ${billTime(by)} at the latest.`
              : `${why} ${coming} should have been back by ${billTime(by)}. We’re asking the partner.`,
      };
    case 'kept':
      return {
        state: 'Not paid',
        means: `${why} ${rupiah(order.minor)} is with the partner in your name. Write to us with the receipt number to get it. Pay the shop another way.`,
      };
    case 'returned':
      if (taken(order.theirs))
        return order.arrivedMs
          ? { state: 'Money back', means: `${why} ${costs} is back in your wallet, the partner’s fee included. Check with the shop.` }
          : { state: 'Not paid', means: `${why} ${costs} is back in your wallet, the partner’s fee included.` };
      return order.arrivedMs ? { state: 'Money back', means: `${why} ${costs} is back in your wallet. Check with the shop.` } : null;
    default:
      return null;
  }
}
/** What of it went to whom. "No fee" only where that is known. */
function feesSay({ ours, theirs }: BankOrder, costs: string, from: string): string {
  const us = taken(ours) ? cash(fromMinor(ours!)) : null,
    fee = taken(theirs) ? cash(fromMinor(theirs!)) : null;
  if (fee !== null)
    return us === null
      ? `${costs} left ${from}, ${fee} of it the partner’s fee.`
      : `${costs} left ${from}, ${fee} of it the partner’s fee and ${us} for us.`;
  if (us !== null) return `${costs} left ${from}, ${us} of it for us.`;
  return theirs === undefined ? `${costs} left ${from}.` : `${costs} left ${from}. No fee.`;
}
/** What became of it, for whoever paid. While nobody knows, it says so and offers no second payment. */
function says(order: BankOrder): { readonly state: string; readonly means: string } {
  const costs = cash(fromMinor(order.debit)),
    back = order.backCents ? cash(fromMinor(order.backCents)) : null,
    fee = taken(order.theirs) ? cash(fromMinor(order.theirs!)) : null,
    from = order.fromWallet ? 'your wallet' : 'Spending',
    into = order.fromWallet ? 'your wallet' : 'your Spending',
    other = order.straight ? straightSays(order) : null;
  if (other) return other;
  const coming = order.reversed && order.stage !== 'returned' ? stillComing(order) : null;
  if (order.reversed)
    return coming === null
      ? { state: 'Money back', means: `It was paid, and then reversed. ${costs} is back in ${into}. Check with the shop.` }
      : { state: 'On its way back', means: `It was paid, and then reversed. ${coming} is on its way back to your wallet.` };
  if (hasIt(order)) {
    if (order.elsewhere && back === null)
      return { state: 'Money back', means: `This reached the shop after you paid another way. ${costs} is on its way to ${into}.` };
    const going = order.backOnWay ? onWayBack(order.backOnWay.cents, order.backOnWay.sinceMs, into) : null;
    if (going !== null)
      return {
        state: 'Paid',
        means: `${costs} left ${from}. ${back === null ? '' : `The shop gave back ${back}, and it is in ${into}. `}${going}`,
      };
    if (back === null)
      return {
        state: 'Paid',
        means: order.inDoubt ? `${costs} left ${from}. Paid another way too? Then you get it back.` : feesSay(order, costs, from),
      };
    // What the shop gives back is a share of everything that left, whoever had it.
    if (fee !== null && !order.elsewhere)
      return {
        state: 'Paid',
        means:
          order.backCents === order.debit
            ? `${costs} left ${from}. The shop gave back ${back}, the partner’s fee included, and it is in ${into}.`
            : `${costs} left ${from}, ${fee} of it the partner’s fee. The shop gave back ${back}, its share of the fee included, and it is in ${into}.`,
      };
    return order.elsewhere
      ? { state: 'Money back', means: `This reached the shop after you paid another way. ${back} is back in ${into}.` }
      : { state: 'Paid', means: `${costs} left ${from}. The shop gave back ${back}, and it is in ${into}.` };
  }
  if (order.stage === 'cancelled')
    return {
      state: 'Not paid',
      means: order.fromWallet ? 'Nothing left your wallet.' : `This payment was stopped. ${costs} is in your Spending.`,
    };
  // The network never took the shop's yes, so the dollars went back after the shop had its rupiah. It was paid all the same.
  if (order.stage === 'returned' && order.fromWallet && order.arrivedMs)
    return { state: 'Money back', means: `The shop was paid. ${costs} is back in ${into} all the same.` };
  if (order.stage === 'stopped' || order.stage === 'returned')
    return { state: 'Not paid', means: `The shop couldn’t be paid. ${costs} is back in ${into}.` };
  if (order.elsewhere) return { state: 'Checking', means: `If this went through too, you get ${costs} back. You don’t have to stay here.` };
  if (order.inDoubt) return { state: 'Checking', means: 'Pay another way. If this went through, you get it back.' };
  if (order.fromWallet)
    return {
      state: 'Paying',
      means:
        order.stage === 'cancelling'
          ? `The shop wasn’t paid. ${costs} is on its way back to your wallet.`
          : order.stage === 'waiting'
            ? 'Your wallet hasn’t sent it yet. Don’t pay this again.'
            : `${costs} is set aside for the shop. Don’t pay this again.`,
    };
  return { state: 'Checking', means: 'Don’t pay this again. The result shows here by itself.' };
}
/** What the shop gives them for their first bill there. */
function backSays({ cents, state, atMs }: NonNullable<BankOrder['newGuest']>, into: string): string {
  if (state === 'none') return 'Nothing comes back for your first bill, because the shop gave this one back.';
  if (state === 'owed') return `Your first bill here: the shop still owes you ${cash(fromMinor(cents))}. It isn’t in ${into} yet.`;
  const day = atMs ? ` on ${dayDate(Number(atMs))}` : '';
  return state === 'came'
    ? `Your first bill here: ${cash(fromMinor(cents))} came back to ${into}${day}.`
    : `Your first bill here: ${cash(fromMinor(cents))} comes back to ${into}${day}.`;
}
interface PaidProps {
  readonly bank: Bank;
  readonly id: string;
  /** When it was pressed. Left out: just now. */ readonly since?: number | undefined;
  /** Its end stands there to be read. */ readonly told?: () => void;
  readonly done: () => void;
}
function Paid({ bank, id, since: pressed, told, done }: PaidProps): JSX.Element {
  const [opened] = useState(Date.now),
    since = pressed ?? opened,
    [every, set] = useState<number | null>(2_000),
    asked = useAsked(
      useCallback(async () => {
        const order = (await bank.orders()).find((one) => one.plan === id) ?? null;
        set(checkAgain(order));
        return { order, at: Date.now() };
      }, [bank, id]),
      every,
    ),
    order = asked.is?.order,
    never = !!asked.is && !order && asked.is.at - since > WAITS_MS,
    isEnd = never || (!!order && (hasIt(order) || OVER.includes(order.stage))),
    isPaid = !!order && hasIt(order) && !order.elsewhere && !order.reversed,
    isOwn = isPaid && !!order.fromWallet,
    savings = useAsked(
      useCallback(async () => (isOwn ? bank.savedPart(id) : null), [bank, id, isOwn]),
      null,
    ).is,
    { busy, bad, run } = useOne();
  useEffect(() => {
    if (isEnd) told?.();
  }, [isEnd, told]);
  if (!order)
    return (
      <>
        <Top title="Pay a shop" press={done} words="Done" />
        <p role="status">
          {never
            ? 'This payment never reached us, so nothing was paid. Scan the code again if the shop still waits.'
            : 'Checking this payment. Don’t pay again.'}
        </p>
      </>
    );
  const { state, means } = says(order),
    amount = bankAmount(order.currency, order.minor),
    at = Number(order.arrivedMs ?? order.dueMs),
    here = isPaid;
  return (
    <>
      <Top title={order.shop ?? 'Shop'} press={done} words="Done" />
      <Sum>{amount}</Sum>
      <p className="py-state" role="status">
        {here ? (
          <svg viewBox="0 0 16 16" aria-hidden>
            <path d="M3.400 8.400l3 3 6.200-6.800" />
          </svg>
        ) : null}
        {state}
        {here ? <span>{`${dayDate(at)}, ${clockTime(at)}`}</span> : null}
      </p>
      <p className="rk-note">{means}</p>
      {savings ? <p className="rk-note">{`${cash(savings)} of it came from savings.`}</p> : null}
      {order.newGuest && here ? (
        <p className="rk-note">{backSays(order.newGuest, order.fromWallet ? 'your wallet' : 'your Spending')}</p>
      ) : null}
      {order.inDoubt && !order.straight ? (
        <button
          type="button"
          className="press"
          disabled={!!busy}
          onClick={() =>
            void run('elsewhere', async () => {
              await bank.shopElsewhere(id);
              await asked.again();
            })
          }
        >
          I paid another way
        </button>
      ) : null}
      {bad ? (
        <p className="rk-warn" role="alert">
          {bad}
        </p>
      ) : null}
      <ReceiptNo of={order.id} />
    </>
  );
}
