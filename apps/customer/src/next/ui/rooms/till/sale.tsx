import { noBetter } from '../../../base/cents.ts';
import { clockTime as clock } from '../../../../shared/time.ts';
import { useCallback, useEffect, useState, type JSX, type ReactNode } from 'react';
import { cmp, isZero, plain, sub } from '../../../base/dec.ts';
import { NOT_YET } from '../../../base/known.ts';
import { useLive, useNow } from '../../../base/use-live.ts';
import type { Came, Page, Payment } from '../../../plug/rooms/get-paid.ts';
import type { OwnerSays, TillChoice, TillPart } from '../../../plug/rooms/till.ts';
import type { Plug } from '../../../plug.ts';
import { readDollars, typedAs } from '../../../speech/amount.ts';
import { Meant } from '../../../speech/meant.tsx';
import { useSpeech } from '../../../speech/speech.ts';
import { Sign, useKnown } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { Hold } from '../../glass/hold.tsx';
import {
  agreedSays,
  BACK_THERE,
  isAgain,
  mayAskSays,
  MAY_BE_UNDONE,
  REFUSED,
  refundIs,
  shutSays,
  undoneSays,
  waitsSays,
} from '../../../get-paid/words.ts';
import { thereSays } from '../../../get-paid/there.ts';
import { SplitIt } from '../split-it.tsx';
import { TestMoney } from '../test-money.tsx';
import { asksSix, isLarge, isTheirs, isSwapped, scannedWith } from '../../../get-paid/whose.ts';
import { BackByHand, CameLoose, InAnotherCoin, useCameElse } from '../loose.tsx';
import { PaysTo, Six } from '../pays-to.tsx';
import { ReceiptFile } from '../receipt-file.tsx';
import { Letter, ReceiptNo, afterSays, useOne, useAsked } from '../family.tsx';
import type { Page as Trail } from '../../columns/trail.ts';
import { Fill } from './fill.tsx';
import { HeldOut } from './tap.tsx';
import { Ticket } from './ticket.tsx';

type SaleProps = Pick<TillPart, 'sales'> & { code: string };
const cents = (amount: string) => /^(0|[1-9]\d{0,11})(\.\d{1,2})?$/.test(plain(amount)) && cmp(amount, '0') > 0;
function asCardError(error: unknown, speech: ReturnType<typeof useSpeech>): Error {
  const code = typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : undefined;
  const words = error instanceof Error ? error.message : String(error);
  return new Error(code ? speech.no(code, words) : speech.heard(words));
}
function Checking({ loading }: { loading: boolean }): JSX.Element {
  const { say } = useSpeech();
  return (
    <p role="status">{say(loading ? 'Checking the sale…' : 'Can’t check this sale right now. Keep this page open to check again.')}</p>
  );
}
/** The newest read failed: what stands on the page was true then, and what has happened since nobody here can tell. */
function Unread({ at, children }: { at: number; children?: ReactNode }): JSX.Element {
  const { say } = useSpeech();
  return (
    <p role="status">
      {say('Can’t check this sale right now. Last checked at {time}.', { time: clock(at) })}
      {children}
    </p>
  );
}
type Line = Pick<Payment, 'id' | 'amount' | 'back' | 'backComing' | 'backAt' | 'final' | 'backAgreed' | 'finalAt'>;
function Receipt({
  line,
  at,
  buyer = false,
  extra = false,
  children,
}: {
  line: Line;
  at: string | null;
  buyer?: boolean;
  extra?: boolean;
  children?: ReactNode;
}): JSX.Element {
  const byCard = 'how' in line && line.how === 'card',
    speech = useSpeech(),
    { say, money } = speech,
    agreed = buyer ? agreedSays(line, speech) : null;
  const refund = refundIs(line),
    going = refund === 'going',
    arrived = refund === 'arrived',
    returned = refund === 'there' && cmp(line.back, line.amount) >= 0;
  return (
    <section className="till-receipt" role="status">
      <h2 className={!buyer && !going && !arrived && !returned ? 'till-paid' : undefined}>
        {returned
          ? say('Refunded')
          : going
            ? say('Refund on the way')
            : arrived
              ? say('Refund arrived')
              : extra
                ? say('{amount} more came', { amount: money(cash(line.amount)) })
                : say(thereSays(line.final || byCard))}
      </h2>
      {(at && !returned && !going && !arrived) || byCard ? (
        <p>{[at && !returned && !going && !arrived ? clock(at) : null, byCard ? say('by card') : null].filter(Boolean).join(' · ')}</p>
      ) : null}
      {line.final ? null : <p>{say(MAY_BE_UNDONE)}</p>}
      {line.final || byCard || buyer || extra ? null : (
        <p>{say('Something small you can hand over now. For something valuable, wait until this says Paid.')}</p>
      )}
      {children}
      {extra && !returned && !going && !arrived ? <p>{say('It didn’t pay for this sale. Give it back.')}</p> : null}
      {line.backAt && cmp(line.back, '0') > 0 ? (
        <p>
          {say(
            !buyer
              ? '{amount} returned at {time}'
              : byCard
                ? '{amount} back in Spending at {time}'
                : '{amount} back in your wallet at {time}',
            { amount: money(cash(line.back)), time: clock(line.backAt) },
          )}
        </p>
      ) : null}
      {arrived ? (
        <p>
          {say(buyer ? '{amount} is in your wallet. For a few more minutes the network could still undo it.' : BACK_THERE, {
            amount: money(cash(line.back)),
          })}
        </p>
      ) : null}
      {agreed ? <p>{agreed}</p> : null}
      {cmp(line.backComing, '0') > 0 ? <p>{say('{amount} going back', { amount: money(cash(line.backComing)) })}</p> : null}
      <p>
        <ReceiptNo of={line.id} />
      </p>
    </section>
  );
}
/** What they gave back and hasn't left. While the network could still undo the sale they can take it back. */
function Waiting({ sales, line }: { sales: TillPart['sales']; line: Came }): JSX.Element | null {
  const { busy, bad, run } = useOne(),
    speech = useSpeech(),
    { say, money, no } = speech,
    byItself = sales.leavesByItself?.(line) === true;
  if (!line.waiting?.length) return null;
  return (
    <>
      {line.waiting.map((one) => (
        <div key={one.back}>
          <p role="status">{waitsSays(one, { came: line, byItself }, speech)}</p>
          {line.final ? null : (
            <button
              type="button"
              className="till-back"
              disabled={!!busy}
              onClick={() =>
                void run('cancel', async () => {
                  const done = await sales.cancelBack(line, one.back);
                  if ('refused' in done) throw new Error(no(done.refused, done.words));
                })
              }
            >
              {busy ? say('Cancelling…') : say('Cancel the refund of {amount}', { amount: money(cash(one.amount)) })}
            </button>
          )}
        </div>
      ))}
      {bad ? <p role="alert">{bad}</p> : null}
    </>
  );
}
function Return({
  sales,
  line,
  code,
  asking,
  asked,
}: {
  sales: TillPart['sales'];
  line: Came;
  code: string;
  asking: boolean;
  /** What a cashier asked for. It stands there, so that nobody gives the whole sale back instead. */
  asked?: string | undefined;
}): JSX.Element | null {
  const { busy, bad, run } = useOne(),
    doing = useKnown(sales.doing),
    leaving = useKnown(sales.leaving ?? NOT_YET),
    allAsked = useKnown(sales.inWallet ?? NOT_YET),
    speech = useSpeech(),
    { say, lang, money, no, heard } = speech,
    byCard = 'how' in line && line.how === 'card',
    /** What could still go back when one was sent. As soon as that is another sum, the next part can go. */ [sent, send] = useState<
      string | null
    >(null),
    /** Null: all of it goes back. */ [typed, type] = useState<string | null>(() =>
      asked && !byCard && cmp(asked, line.left) !== 0 ? typedAs(asked, lang) : null,
    ),
    read = typed === null ? null : readDollars(typed, lang),
    fits = (amount: string): boolean => cmp(amount, line.left) <= 0,
    part = read?.is === 'one' && fits(read.amount) ? read.amount : null,
    amount = read === null ? line.left : part;
  useEffect(() => {
    if (sent !== null && sent !== line.left) {
      send(null);
      type(null);
    }
  }, [sent, line.left]);
  // They said yes to it and it hasn't left: nobody but their wallet can send it, so it stands here until it has gone or its time is over.
  if (line.toSend) {
    const { amount: waiting, until, over, back } = line.toSend,
      mayAsk = allAsked?.find((one) => one.back === back),
      much = money(cash(waiting));
    // It goes out from this very page. Should it fail, the button stands here again.
    if (!over && leaving?.includes(back)) return <p role="status">{say('Sending your refund of {amount}…', { amount: much })}</p>;
    return (
      <>
        <p role="status">
          {over
            ? say('Your refund of {amount} wasn’t sent. You can start it again in a few minutes.', { amount: much })
            : say('Your refund of {amount} isn’t sent yet. You can send it until {time}.', { amount: much, time: clock(until) })}
        </p>
        {!over && mayAsk ? <p role="alert">{mayAskSays(mayAsk.name, { say })}</p> : null}
        {over ? null : (
          <div className="till-return">
            <Hold
              off={!!busy || asking}
              go={() =>
                void run('send', async () => {
                  const result = await sales.sendBack(line);
                  if ('refused' in result) throw new Error(no(result.refused, result.words));
                })
              }
            >
              {busy ? (doing ? heard(doing, 'One moment…') : say('Checking…')) : say('Hold to send {amount}', { amount: much })}
            </Hold>
          </div>
        )}
        {bad ? <p role="alert">{bad}</p> : null}
      </>
    );
  }
  const waits = <Waiting sales={sales} line={line} />;
  if (cmp(line.backComing, '0') > 0 || cmp(line.left, '0') <= 0) return waits;
  if (sent === line.left)
    return (
      <>
        {waits}
        <p role="status">{say('Checking the refund…')}</p>
      </>
    );
  return (
    <>
      {waits}
      {typed === null ? null : (
        <div className="till-part">
          <label>
            {say('Amount to refund in dollars')}
            <span className="till-amount">
              <span>{money('$')}</span>
              <input
                aria-label={say('Amount to refund in dollars')}
                inputMode="decimal"
                placeholder="0"
                disabled={!!busy}
                value={typed}
                onChange={(e) => type(e.target.value)}
              />
            </span>
          </label>
          <Meant
            of={read ?? { is: 'empty' }}
            pick={type}
            off={!!busy}
            among={fits}
            wrong={say('At most {amount} can go back.', { amount: money(cash(line.left)) })}
          />
          {part ? <p>{say('{amount} stays with you.', { amount: money(cash(sub(line.left, part))) })}</p> : null}
        </div>
      )}
      {line.byHand ? <BackByHand /> : null}
      <div className="till-return">
        <Hold
          off={!!busy || asking || amount === null}
          why={amount === null ? say('Say how much to refund.') : undefined}
          go={() =>
            void run('back', async () => {
              if (amount === null) return;
              if (byCard) {
                if (!sales.cards || !('ref' in line) || typeof line.ref !== 'string')
                  throw new Error(say('Card returns aren’t available.'));
                if (
                  (await sales.cards.send(line.ref, code, line.left, 'back').catch((e: unknown) => {
                    throw asCardError(e, speech);
                  })) !== 'taken'
                )
                  throw new Error(say('No response yet. Hold again to check: it goes back only once.'));
                send(line.left);
                return;
              }
              const result = await sales.giveBack(line, amount);
              if ('refused' in result) throw new Error(no(result.refused, result.words));
              send(line.left);
            })
          }
        >
          {busy
            ? doing
              ? heard(doing, 'One moment…')
              : say('Checking…')
            : amount === null
              ? say('Say how much to refund.')
              : say('Hold to refund {amount}', { amount: money(cash(amount)) })}
        </Hold>
      </div>
      {/* A card gets back what it paid, in one piece. */}
      {byCard ? null : (
        <button type="button" className="till-back" disabled={!!busy} onClick={() => type(typed === null ? '' : null)}>
          {say(typed === null ? 'Refund a part' : 'Refund all of it')}
        </button>
      )}
      {bad ? <p role="alert">{bad}</p> : null}
    </>
  );
}
const goneSays = (again: boolean) =>
  again
    ? 'The network took this payment back. It’s being sent again: wait until this says Paid.'
    : 'The network took this payment back, and it won’t come any more. Don’t count it.';
const HEARD_MS = 3_600_000;
/** Whoever has gone on to the next customer hears it too, wherever in the till they are. `but`: the sale that says so itself. */
export function TakenBack({ sales, but }: { sales: TillPart['sales']; but?: string | undefined }): JSX.Element {
  const morning = useLive(sales.morning),
    now = useNow(),
    { say, money } = useSpeech(),
    gone = ('value' in morning ? (morning.value.undone ?? []) : []).filter(
      (one) => one.kind === 'sale' && one.code !== but && now - Date.parse(one.at) < HEARD_MS,
    );
  return (
    <>
      {gone.map((one) => (
        <p key={one.id} role="alert">
          <b>{say('{title}, {amount}: not paid.', { title: one.for, amount: money(cash(one.amount)) })}</b> {say(goneSays(one.again))}
        </p>
      ))}
    </>
  );
}
export function Seller({ sales, code, to, asked }: SaleProps & { to(where: string): void; asked?: string | undefined }): JSX.Element {
  const status = useLive(sales.sale(code)),
    morning = useLive(sales.morning),
    { say, money, no } = useSpeech(),
    now = useNow(),
    { busy, bad, run } = useOne(),
    elseCame = useCameElse('value' in status ? status.value.offer : undefined, sales.wallet);
  // What was read last stays on the page when a read fails, and says that it is old. What may have changed since isn't said as if it were so now.
  if (!('value' in status)) return <Checking loading={status.is === 'loading'} />;
  const { offer, came, undone, refusedUntil } = status.value,
    // The one that paid for it stands first. Whatever else came for the same sale stands under it, and can go back as well.
    line = came.find((c) => !c.stray),
    others = came.filter((c) => c !== line),
    // They were told that it is paid. Until it is again, or never will be, no code stands here that somebody could pay a second time.
    gone = line || offer.paid ? undefined : undone?.[0],
    unread = status.is === 'old',
    practice = !('value' in morning) || morning.value.practice !== false;
  if (offer.kind !== 'sale' || offer.code !== code || !offer.dueAt || !cents(offer.amount)) return <p>{say('This isn’t a till sale.')}</p>;
  const expired = Date.parse(offer.dueAt) <= now;
  return (
    <>
      {practice ? <TestMoney /> : null}
      <Ticket title={offer.title} amount={offer.amount} />
      {line ? (
        <>
          <Receipt line={line} at={line.at}>
            {line.final ? <ReceiptFile className="till-back" get={() => sales.receipt({ sold: line.id })} /> : null}
          </Receipt>
          <button className="press" onClick={() => to('')}>
            {say('Take another payment')}
          </button>
          {/* While the network could still take it back, their wallet only signs what goes back. It leaves once the payment is final. */}
          {!line.final && line.how === 'card' ? null : 'value' in morning ? (
            <Return sales={sales} line={line} code={code} asking={morning.is !== 'known' || status.is !== 'known'} asked={asked} />
          ) : (
            <Checking loading={morning.is === 'loading'} />
          )}
        </>
      ) : gone ? (
        <>
          <h2 role="status">{say('Not paid')}</h2>
          <p role="alert">{say(goneSays(gone.again))}</p>
          <button className="press" onClick={() => to('')}>
            {say('Take another payment')}
          </button>
        </>
      ) : unread ? (
        <>
          <Unread at={status.at}> {say('It may have been paid since: don’t take it a second time.')}</Unread>
          {!line && !offer.paid && !expired && offer.state === 'open' ? <HeldOut url={sales.urlOf(offer)} /> : null}
        </>
      ) : offer.paid ? (
        <p role="status">{say('Confirming payment…')}</p>
      ) : expired || offer.state !== 'open' ? (
        <h2 role="status">{say(expired ? 'Expired' : 'Closed')}</h2>
      ) : (
        <>
          {refusedUntil ? (
            <p role="status">{say(REFUSED, { time: clock(refusedUntil) })}</p>
          ) : (
            <h2 role="status">{say('Waiting for payment')}</h2>
          )}
          <p>USDC · {say('Expires at {time}', { time: clock(offer.dueAt) })}</p>
          <HeldOut url={sales.urlOf(offer)} />
          <PaysTo of={offer} wallet={sales.wallet} />
          {bad ? <p role="alert">{bad}</p> : null}
          {refusedUntil ? (
            <button
              type="button"
              className="till-back"
              disabled={!!busy}
              onClick={() =>
                void run('cancel', async () => {
                  const ended = await sales.change(offer.id, { state: 'ended' });
                  if ('refused' in ended) throw new Error(no(ended.refused, ended.words));
                })
              }
            >
              {say(busy ? 'Cancelling…' : 'Cancel this code')}
            </button>
          ) : null}
        </>
      )}
      {!unread && !gone && !line && !offer.paid && (expired || offer.state !== 'open') ? (
        <button className="press" onClick={() => to('')}>
          {say('Take another payment')}
        </button>
      ) : null}
      {unread && (line || gone) ? <Unread at={status.at} /> : null}
      <CameLoose of={status.value} take={sales.byHand} />
      <InAnotherCoin all={elseCame} />
      {others.map((c) => (
        <div key={c.id}>
          {c.final ? (
            <Receipt line={c} at={c.at} extra />
          ) : (
            <p role="status">{say('{amount} more is coming in for this sale.', { amount: money(cash(c.amount)) })}</p>
          )}
          {c.final && 'value' in morning ? (
            <Return sales={sales} line={c} code={code} asking={morning.is !== 'known' || status.is !== 'known'} />
          ) : null}
        </div>
      ))}
    </>
  );
}

/** What a single-use card may cost is its own. What lies there before and after is the wallet's, and the card keeps nothing. */
export function OnceSays({ card, wallet }: { card: TillChoice; wallet: string }): JSX.Element {
  const { say, money } = useSpeech();
  return (
    <>
      {card.upTo ? <small>{say('Limit {limit} · Closes after this payment', { limit: money(cash(card.upTo)) })}</small> : null}
      <small>{say('Your wallet: {balance}', { balance: wallet })}</small>
    </>
  );
}
/** Of somebody else's card only what it pays itself. Its owner's wallet is nothing to them. */
function SharedSays({ card, asks }: { card: TillChoice; asks: boolean }): JSX.Element | null {
  const { say, money } = useSpeech();
  if (!card.shared) return null;
  const left = money(cash(noBetter(card.shared.left)));
  return (
    <small>
      {asks ? say('More than the {left} left. @{owner} is asked first.', { left, owner: card.shared.by }) : say('{left} left', { left })}
    </small>
  );
}
/**
 * Handed in, and nobody has seen it at the shop yet. With somebody else's card above its limit that can be a question to them, and it is the same one after a
 * reload: the payment itself says so.
 */
function Going({
  sales,
  code,
  until,
  payment,
  by,
}: {
  sales: TillPart['sales'];
  code: string;
  /** When the code runs out. */ until: number;
  payment?: Payment;
  /** Whom they have just asked. */ by?: string | undefined;
}): JSX.Element {
  const { say } = useSpeech(),
    { cards } = sales,
    [heard, hear] = useState<OwnerSays>(by === undefined ? { is: 'none' } : { is: 'waits', by }),
    id = payment?.id;
  useEffect(() => {
    if (!cards?.heardOwner) return;
    let gone = false,
      next: ReturnType<typeof setTimeout> | undefined;
    const look = async (): Promise<void> => {
      // What can't be read is no answer.
      const now = await cards.heardOwner!(code, id).catch(() => null);
      if (gone) return;
      if (now) hear(now);
      // Nobody is asked before it is signed, and this can be on the page before that. So only a no is the last word.
      if (now?.is !== 'declined') next = setTimeout(() => void look(), 2500);
    };
    void look();
    return () => {
      gone = true;
      clearTimeout(next);
    };
  }, [cards, code, id]);
  if (heard.is === 'waits')
    return (
      <div className="till-waits" role="status">
        <p>{say('Waiting for @{owner}', { owner: heard.by })}</p>
        <p className="rk-note">{say('Nothing is paid before they say yes. No answer within 5 minutes is a no.')}</p>
      </div>
    );
  if (heard.is === 'declined')
    return (
      <div role="status">
        <p>{say('@{owner} didn’t say yes. Nothing was paid.', { owner: heard.by })}</p>
        {payment ? <p className="rk-note">{say('You can pay another way from {time}.', { time: clock(payment.payBefore) })}</p> : null}
      </div>
    );
  // Not of a payment that only hasn't been seen: the service has said that it never sends this one.
  if (payment?.refused)
    return (
      <div role="status">
        <p>{say('This card can’t be used right now. Nothing was paid.')}</p>
        {Date.parse(payment.payBefore) < until ? (
          <p className="rk-note">{say('You can pay another way from {time}.', { time: clock(payment.payBefore) })}</p>
        ) : null}
        <p className="rk-note">{say('To pay now, ask the shop for a new code.')}</p>
      </div>
    );
  return <p role="status">{say('Checking payment… Don’t pay again.')}</p>;
}
/** Two ways to pay, each with what it leaves them, and one yes for the one they chose. */
function Pay({
  sales,
  page,
  until,
  plug,
  asking: again,
  bring,
}: {
  sales: TillPart['sales'];
  page: Page;
  until: number;
  plug: Plug;
  /** The sale can't be read right now: it stays here, and nothing is sent until it can. */ asking: boolean;
  bring: BuyerProps['bring'];
}): JSX.Element {
  const { busy, bad, run } = useOne(),
    speech = useSpeech(),
    { say, money, no } = speech,
    doing = useKnown(sales.doing),
    [sent, send] = useState<{ readonly by?: string } | null>(null),
    [six, type] = useState('');
  const offered = useAsked(
    useCallback(async () => {
      if (!sales.cards) return [];
      const [wallets, spending] = await Promise.all([
        sales.cards.walletOffer?.(page.amount),
        sales.cards.offer(page.amount, page.shop ?? 'Shop'),
      ]);
      return [...(wallets ?? []), ...(spending ? [spending] : [])];
    }, [sales.cards, page.shop, page.amount]),
    15000,
  );
  const read = useLive(plug.spend?.now ?? NOT_YET),
    // What can't be read says so, and holds nobody up who can still choose. Only while it is being read is there something to wait for.
    reading = !!plug.spend && read.is === 'loading',
    spend = 'value' in read ? read.value : null,
    /** A sale is paid from the wallet we made, whichever one is open. So another one is named, with the way to ours, before anybody holds. */
    brought = spend?.brought,
    openOurs = plug.spend?.openOurs,
    // A pocket that isn't told is empty. One that is told as null couldn't be read, and is never a zero.
    lies = (pocket: 'spending' | 'wallet'): string | null | undefined => {
      if (!spend) return reading ? undefined : null;
      if (pocket === 'wallet' && brought) return brought.ours ?? null;
      const one = spend.parts.find((part) => part.pocket === pocket);
      return one ? one.amount : '0';
    },
    [selected, pick] = useState<string | null>(null),
    picked = selected === null ? null : selected === 'wallet' ? 'wallet' : 'card',
    [confirmed, confirm] = useState<string | null>(null),
    /** The card may have paid, and nobody has said so yet: until somebody does, the wallet can't pay it as well. */ [unsure, wonder] =
      useState(false),
    // A card that draws on Spending is no choice for whoever has none.
    options = (offered.is ?? []).filter((one) => one.wallet || !spend || spend.parts.some((part) => part.pocket === 'spending')),
    card = options.find((one) => one.id === selected),
    // A single-use card is over after one sale, and somebody else's card is their money, so only the person themselves picks one of those. One that is frozen
    // or over its limit pays nothing.
    preferred = options.find((one) => !one.once && !one.shared && !one.limit && !one.frozen),
    after = (one?: TillChoice) => afterSays(lies(one?.wallet ? 'wallet' : 'spending'), page.amount, speech),
    asking = !!sales.cards && offered.is === undefined && offered.lost === null,
    confirmation = card?.wallet && !card.limit && card.confirm ? [page.code, card.id, card.version, page.amount].join('/') : null,
    of = {
      card: card?.shared ? { words: '', short: false } : after(card),
      wallet: afterSays(lies('wallet'), page.amount, speech),
    };
  // Settled once, so that no other way slips under a finger that already holds: a card that goes away is said, never swapped.
  if (!picked && !asking && !reading) pick(preferred && (!after(preferred).short || of.wallet.short) ? preferred.id : 'wallet');
  const compares = asksSix(page, scannedWith(page.code)),
    isAbove = (one?: TillChoice): boolean => !!one?.shared && cmp(one.shared.left, page.amount) < 0,
    off =
      !!busy ||
      again ||
      !picked ||
      of[picked].short ||
      (picked === 'card' && (!card || !!card.limit)) ||
      (compares && six.trim().length < 6);
  if (sent) return <Going sales={sales} code={page.code} until={until} by={sent.by} />;
  return (
    <>
      <div className="rk-pick" role="radiogroup" aria-label={say('Pay with')}>
        {options.map((one) => (
          <button
            key={one.id}
            type="button"
            role="radio"
            aria-checked={selected === one.id}
            disabled={!!busy || (unsure && selected !== one.id)}
            onClick={() => pick(one.id)}
          >
            <i className="rk-dot" aria-hidden>
              <Sign of="card" />
            </i>
            <span>
              <b>{one.name ? <bdi translate="no">{one.name}</bdi> : say('Card •• {tail}', { tail: one.tail })}</b>
              <small>
                {one.frozen
                  ? say('Wallet card frozen')
                  : one.limit
                    ? say(one.limit)
                    : one.shared
                      ? `${say('@{owner}’s card', { owner: one.shared.by })} •• ${one.tail}`
                      : one.once
                        ? `${say('Single-use card')} •• ${one.tail}`
                        : `${one.wallet ? say('Your wallet') : 'Spending'} · ${after(one).words}`}
              </small>
              <SharedSays card={one} asks={isAbove(one)} />
              {one.once && !one.limit && !one.frozen ? <OnceSays card={one} wallet={after(one).words} /> : null}
            </span>
          </button>
        ))}
        {sales.cards && (asking || (picked === 'card' && !card)) ? (
          <button type="button" role="radio" aria-checked={picked === 'card'} disabled>
            <i className="rk-dot" aria-hidden>
              <Sign of="card" />
            </i>
            <span>
              <b>{say('Card')}</b>
              <small>{say(asking ? 'Reading your card' : 'This card can’t pay this right now')}</small>
            </span>
          </button>
        ) : null}
        <button type="button" role="radio" aria-checked={picked === 'wallet'} disabled={!!busy || unsure} onClick={() => pick('wallet')}>
          <i className="rk-dot" aria-hidden>
            <Sign of="wallet" />
          </i>
          <span>
            <b>{say(brought ? 'Your INTAFACED wallet' : 'Your wallet')}</b>
            <small>{of.wallet.words}</small>
          </span>
        </button>
      </div>
      {picked === 'card' && confirmation && !card?.frozen ? (
        <p className="rk-note">
          {say(
            confirmed === confirmation
              ? 'Confirmed. Hold again to pay.'
              : card?.shared
                ? 'This card needs a second confirmation.'
                : 'Your wallet card needs a second confirmation.',
          )}
        </p>
      ) : null}
      {bring && !brought && picked === 'wallet' && of.wallet.short && !unsure ? <Fill amount={page.amount} bring={bring} /> : null}
      {compares && !(brought && picked === 'wallet') ? <Six large={isLarge(page)} value={six} type={type} /> : null}
      {brought && picked === 'wallet' ? (
        <>
          <p className="rk-note">{say('{wallet} is open. This is paid from your INTAFACED wallet.', { wallet: brought.name })}</p>
          <button type="button" className="press" disabled={!!busy || !openOurs} onClick={() => void run('open', async () => openOurs?.())}>
            {say('Open your INTAFACED wallet')}
          </button>
        </>
      ) : (
        <Hold
          off={off}
          go={() =>
            void run('pay', async () => {
              if (Date.now() >= until) throw new Error(say('This code has expired.'));
              if (picked === 'card') {
                if (!card || !sales.cards) throw new Error(say('This card can’t pay this right now'));
                if (await isSwapped(page, scannedWith(page.code)))
                  throw new Error(
                    no(
                      'next.swapped',
                      'This page names another address than the seller gave. Nothing was signed. Ask the seller for a new code.',
                    ),
                  );
                if (compares && !isTheirs(page.leader.wallet, six))
                  throw new Error(
                    no(
                      'next.six',
                      'Those aren’t the last 6 characters of the address this pays. Don’t pay before the seller has read them to you.',
                    ),
                  );
                if (confirmation && confirmed !== confirmation && !card.frozen) {
                  confirm(confirmation);
                  return;
                }
                if (card.wallet && !sales.cards.payWalletCard) throw new Error(say('This card can’t pay this right now'));
                const came = await (
                  card.wallet
                    ? sales.cards.payWalletCard!(page, card, !!confirmation && confirmation === confirmed)
                    : sales.cards.send(card.id, page.code, page.amount, 'pay')
                ).catch((e: unknown) => {
                  throw asCardError(e, speech);
                });
                if (came === 'unanswered') {
                  wonder(true);
                  throw new Error(say('No response yet. Don’t pay another way. Hold again to check: your card pays only once.'));
                }
                wonder(false);
                if (came === 'asked' && card.shared) {
                  send({ by: card.shared.by });
                  return;
                }
                if (came === 'declined') throw new Error(say('The card was declined. Check the sale before trying another way.'));
              } else {
                // One immutable sale. Use the same intent after a reload, a second phone or a lost answer.
                const result = await sales.buy(page, { months: 1, opened: until, ...(compares ? { six } : {}) });
                if ('refused' in result) throw new Error(no(result.refused, result.words));
              }
              send({});
            })
          }
        >
          {busy
            ? picked !== 'card' && doing
              ? speech.heard(doing, 'One moment…')
              : say('Checking…')
            : picked === 'card' && confirmation && !card?.frozen && confirmed !== confirmation
              ? say('Hold to confirm {amount}', { amount: money(cash(page.amount)) })
              : say(picked === 'card' && isAbove(card) ? 'Hold to ask for {amount}' : 'Hold to pay {amount}', {
                  amount: money(cash(page.amount)),
                })}
        </Hold>
      )}
      {bad ? <p role="alert">{bad}</p> : null}
    </>
  );
}
/** Once it is paid: what they have now, read afterwards and never worked out from before. */
function Left({ plug, byCard }: { plug: Plug; byCard: boolean }): JSX.Element | null {
  const { say, money } = useSpeech(),
    pocket = useKnown(plug.spend?.now)?.parts.find((one) => one.pocket === (byCard ? 'spending' : 'wallet'));
  return pocket?.amount ? (
    <p>{say(byCard ? 'Spending has {amount} now' : 'Your wallet has {amount} now', { amount: money(cash(noBetter(pocket.amount))) })}</p>
  ) : null;
}
export type BuyerProps = SaleProps & {
  plug: Plug;
  /** Left out: this page can't open a move. */ bring?: ((page: Trail | null) => void) | undefined;
};
export function Buyer({ sales, code, plug, bring }: BuyerProps): JSX.Element {
  const read = useLive(sales.page(code)),
    mine = useLive(sales.morning),
    speech = useSpeech(),
    { say, money } = speech,
    now = useNow();
  if (!('value' in read)) return <Checking loading={read.is === 'loading'} />;
  const page = read.value;
  if (page.code !== code || page.kind !== 'sale' || !page.dueAt || !cents(page.amount))
    return (
      <a className="press" href={sales.urlOf({ code }) + scannedWith(code)}>
        {say('Review this link in Get paid')}
      </a>
    );
  const shop = page.shop ?? (page.leader.handle ? '@' + page.leader.handle : say('Shop')),
    until = Date.parse(page.dueAt),
    paid = 'value' in mine ? mine.value.buys.filter((b) => b.code === code).flatMap((b) => b.payments) : [],
    line = paid.find((p) => ((p.final && p.state === 'paid') || p.state === 'arrived') && p.why !== 'stray'),
    theirs = 'value' in mine ? mine.value.buys.find((b) => b.code === code && b.payments.some((p) => p === line)) : undefined,
    gone = paid.find((p) => p.undone),
    short = paid.find((p) => p.why === 'money'),
    held = paid.some((p) => p.why === 'paused'),
    going = paid.find((p) => !p.final && p.state !== 'to_sign'),
    // The older of the two answers this page stands on, once the newest read of either has failed.
    unread = read.is === 'old' || mine.is === 'old' ? Math.min(read.at, 'value' in mine ? mine.at : read.at) : null,
    payable = !short && !held && !going && !page.shut && until > now;
  return (
    <>
      {page.practice !== false ? <TestMoney /> : null}
      <header>
        <h2>
          <Letter of={shop} />
          <bdi>{shop}</bdi>
        </h2>
      </header>
      <Ticket title={page.title} amount={page.amount} />
      {!('value' in mine) ? (
        <Checking loading={mine.is === 'loading'} />
      ) : line ? (
        <Receipt line={line} at={line.paidAt} buyer>
          {line.final ? <Left plug={plug} byCard={'how' in line && line.how === 'card'} /> : null}
          {line.final && theirs ? <ReceiptFile className="till-back" get={() => sales.receipt({ bought: theirs.id })} /> : null}
          {isZero(line.back) && isZero(line.backComing) ? <SplitIt of={{ amount: line.amount, name: shop }} className="till-back" /> : null}
        </Receipt>
      ) : unread !== null && !payable ? null : short ? (
        <p role="status">
          {say('Not paid yet. Your wallet hasn’t got {amount} any more. Top it up, and it goes out automatically until {time}.', {
            amount: money(cash(short.amount)),
            time: clock(short.payBefore),
          })}
        </p>
      ) : held ? (
        <p role="status">{say('Not paid. Nothing leaves your wallet while your account is frozen or can’t be checked.')}</p>
      ) : gone && (going || !payable) ? (
        <p role="alert">{say(undoneSays(isAgain(gone)))}</p>
      ) : going ? (
        <Going sales={sales} code={code} until={until} payment={going} />
      ) : page.shut === 'paid' ? (
        <p>{say('This sale has been paid.')}</p>
      ) : page.shut === 'busy' ? (
        <p role="status">
          {page.freeAt
            ? say('Nobody paid this. You can pay it here from {time}.', { time: clock(page.freeAt) })
            : page.opensAt
              ? shutSays({ ...page, shut: page.shut }, speech)[1]
              : say('Somebody is paying this right now.')}
        </p>
      ) : page.shut === 'overdue' || until <= now ? (
        <h2>{say('Expired')}</h2>
      ) : page.shut ? (
        <p>{say('This payment isn’t available.')}</p>
      ) : (
        <Pay sales={sales} page={page} until={until} plug={plug} asking={unread !== null} bring={bring} />
      )}
      {unread !== null ? <Unread at={unread} /> : null}
      <details>
        <summary>{say('Details')}</summary>
        <p>
          {page.shop && page.leader.handle ? '@' + page.leader.handle + ' · ' : ''}
          {/* Where the seller reads its end to them, it doesn't stand here. */}
          {asksSix(page, scannedWith(page.code)) && !line ? `${page.leader.wallet.slice(0, -6)}……` : page.leader.wallet}
        </p>
        <p>{say('{coin} on {network}', { coin: page.network.coin, network: page.network.name })}</p>
        {line ? null : (
          <p>
            {say('Pay on this page. If you sent dollars to this address yourself, show the seller: they can match it. Don’t pay twice.')}
          </p>
        )}
      </details>
    </>
  );
}
