import { noBetter } from '../../../base/cents.ts';
import { clockTime as clock } from '../../../../shared/time.ts';
import { useCallback, useState, type JSX, type ReactNode } from 'react';
import { cmp, plain } from '../../../base/dec.ts';
import { NOT_YET } from '../../../base/known.ts';
import { useLive, useNow } from '../../../base/use-live.ts';
import type { Came, Page, Payment } from '../../../plug/rooms/get-paid.ts';
import type { TillPart } from '../../../plug/rooms/till.ts';
import type { Plug } from '../../../plug.ts';
import { Sign, cash, useKnown } from '../../columns/kit.tsx';
import { Hold } from '../../glass/hold.tsx';
import { isAgain, MAY_BE_UNDONE, undoneSays } from '../../../get-paid/words.ts';
import { TestMoney } from '../test-money.tsx';
import { Letter, ReceiptNo, afterSays, useOne, useAsked } from '../family.tsx';
import { Code, Ticket } from './ticket.tsx';

type SaleProps = Pick<TillPart, 'sales'> & { code: string };
const cents = (amount: string) => /^(0|[1-9]\d{0,11})(\.\d{1,2})?$/.test(plain(amount)) && cmp(amount, '0') > 0;
function Checking({ loading }: { loading: boolean }): JSX.Element {
  return <p role="status">{loading ? 'Checking the sale…' : 'Can’t check this sale right now. Keep this page open to check again.'}</p>;
}
/** The newest read failed: what stands on the page was true then, and what has happened since nobody here can tell. */
function Unread({ at, children }: { at: number; children?: ReactNode }): JSX.Element {
  return (
    <p role="status">
      Can’t check this sale right now. Last checked at {clock(at)}.{children}
    </p>
  );
}
type Line = Pick<Payment, 'id' | 'amount' | 'back' | 'backComing' | 'backAt' | 'final'>;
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
  const byCard = 'how' in line && line.how === 'card';
  const returned = !!line.backAt && cmp(line.back, line.amount) >= 0,
    going = cmp(line.backComing, '0') > 0 || (!line.backAt && cmp(line.back, '0') > 0);
  return (
    <section className="till-receipt" role="status">
      <h2 className={!buyer && !going && !returned ? 'till-paid' : undefined}>
        {returned ? 'Refunded' : going ? 'Refund on the way' : extra ? `${cash(line.amount)} more came` : 'Paid'}
      </h2>
      {(at && !returned && !going) || byCard ? (
        <p>{[at && !returned && !going ? clock(at) : null, byCard ? 'by card' : null].filter(Boolean).join(' · ')}</p>
      ) : null}
      {line.final ? null : <p>{MAY_BE_UNDONE}</p>}
      {children}
      {extra && !returned && !going ? <p>It didn’t pay for this sale. Give it back.</p> : null}
      {line.backAt && cmp(line.back, '0') > 0 ? (
        <p>
          {cash(line.back)} {buyer ? (byCard ? 'back in Spending' : 'back in your wallet') : 'returned'} at {clock(line.backAt)}
        </p>
      ) : null}
      {cmp(line.backComing, '0') > 0 ? <p>{cash(line.backComing)} going back</p> : null}
      <p>
        <ReceiptNo of={line.id} />
      </p>
    </section>
  );
}
function Return({
  sales,
  line,
  code,
  asking,
}: {
  sales: TillPart['sales'];
  line: Came;
  code: string;
  asking: boolean;
}): JSX.Element | null {
  const { busy, bad, run } = useOne(),
    doing = useKnown(sales.doing),
    [sent, send] = useState(false);
  if (cmp(line.backComing, '0') > 0 || cmp(line.left, '0') <= 0) return null;
  if (sent) return <p role="status">Checking the refund…</p>;
  return (
    <>
      <div className="till-return">
        <Hold
          off={!!busy || asking}
          go={() =>
            void run('back', async () => {
              if ('how' in line && line.how === 'card') {
                if (!sales.cards || !('ref' in line) || typeof line.ref !== 'string') throw new Error('Card returns aren’t available.');
                if ((await sales.cards.send(line.ref, code, line.left, 'back')) !== 'taken')
                  throw new Error('No answer yet. Hold again to check: it goes back only once.');
                send(true);
                return;
              }
              const result = await sales.giveBack(line, line.left);
              if ('refused' in result) throw new Error(result.words);
              send(true);
            })
          }
        >
          {busy ? (doing ?? 'Checking…') : 'Hold to refund ' + cash(line.left)}
        </Hold>
      </div>
      {bad ? <p role="alert">{bad}</p> : null}
    </>
  );
}
const goneSays = (again: boolean): string =>
  again
    ? 'The network took this payment back. It’s being sent again: wait until this says Paid.'
    : 'The network took this payment back, and it won’t come any more. Don’t count it.';
const HEARD_MS = 3_600_000;
/** Whoever has gone on to the next customer hears it too, wherever in the till they are. `but`: the sale that says so itself. */
export function TakenBack({ sales, but }: { sales: TillPart['sales']; but?: string | undefined }): JSX.Element {
  const morning = useLive(sales.morning),
    now = useNow(),
    gone = ('value' in morning ? (morning.value.undone ?? []) : []).filter(
      (one) => one.kind === 'sale' && one.code !== but && now - Date.parse(one.at) < HEARD_MS,
    );
  return (
    <>
      {gone.map((one) => (
        <p key={one.id} role="alert">
          <b>
            {one.for}, {cash(one.amount)}: not paid.
          </b>{' '}
          {goneSays(one.again)}
        </p>
      ))}
    </>
  );
}
export function Seller({ sales, code, to }: SaleProps & { to(where: string): void }): JSX.Element {
  const status = useLive(sales.sale(code)),
    morning = useLive(sales.morning),
    now = useNow();
  // What was read last stays on the page when a read fails, and says that it is old. What may have changed since isn't said as if it were so now.
  if (!('value' in status)) return <Checking loading={status.is === 'loading'} />;
  const { offer, came, undone } = status.value,
    // The one that paid for it stands first. Whatever else came for the same sale stands under it, and can go back as well.
    line = came.find((c) => !c.stray),
    others = came.filter((c) => c !== line),
    // They were told that it is paid. Until it is again, or never will be, no code stands here that somebody could pay a second time.
    gone = line || offer.paid ? undefined : undone?.[0],
    unread = status.is === 'old',
    practice = !('value' in morning) || morning.value.practice !== false;
  if (offer.kind !== 'sale' || offer.code !== code || !offer.dueAt || !cents(offer.amount)) return <p>This isn’t a till sale.</p>;
  const expired = Date.parse(offer.dueAt) <= now;
  return (
    <>
      {practice ? <TestMoney /> : null}
      <Ticket title={offer.title} amount={offer.amount} />
      {line ? (
        <>
          <Receipt line={line} at={line.at} />
          <button className="press" onClick={() => to('')}>
            Take another payment
          </button>
          {/* What the network could still take back isn't given back either. */}
          {!line.final ? null : 'value' in morning ? (
            <Return sales={sales} line={line} code={code} asking={morning.is !== 'known' || status.is !== 'known'} />
          ) : (
            <Checking loading={morning.is === 'loading'} />
          )}
        </>
      ) : gone ? (
        <>
          <h2 role="status">Not paid</h2>
          <p role="alert">{goneSays(gone.again)}</p>
          <button className="press" onClick={() => to('')}>
            Take another payment
          </button>
        </>
      ) : unread ? (
        <>
          <Unread at={status.at}> It may have been paid since: don’t take it a second time.</Unread>
          {!line && !offer.paid && !expired && offer.state === 'open' ? <Code url={sales.urlOf(code)} /> : null}
        </>
      ) : offer.paid ? (
        <p role="status">Confirming payment…</p>
      ) : expired || offer.state !== 'open' ? (
        <h2 role="status">{expired ? 'Expired' : 'Closed'}</h2>
      ) : (
        <>
          <h2 role="status">Waiting for payment</h2>
          <p>USDC · Expires at {clock(offer.dueAt)}</p>
          <Code url={sales.urlOf(code)} />
        </>
      )}
      {!unread && !gone && !line && !offer.paid && (expired || offer.state !== 'open') ? (
        <button className="press" onClick={() => to('')}>
          Take another payment
        </button>
      ) : null}
      {unread && (line || gone) ? <Unread at={status.at} /> : null}
      {others.map((c) => (
        <div key={c.id}>
          {c.final ? <Receipt line={c} at={c.at} extra /> : <p role="status">{cash(c.amount)} more is coming in for this sale.</p>}
          {c.final && 'value' in morning ? (
            <Return sales={sales} line={c} code={code} asking={morning.is !== 'known' || status.is !== 'known'} />
          ) : null}
        </div>
      ))}
    </>
  );
}

type How = 'card' | 'wallet';
/** Two ways to pay, each with what it leaves them, and one yes for the one they chose. */
function Pay({
  sales,
  page,
  until,
  plug,
  asking: again,
}: {
  sales: TillPart['sales'];
  page: Page;
  until: number;
  plug: Plug;
  /** The sale can't be read right now: it stays here, and nothing is sent until it can. */ asking: boolean;
}): JSX.Element {
  const { busy, bad, run } = useOne(),
    doing = useKnown(sales.doing),
    [sent, send] = useState(false);
  const offered = useAsked(
    useCallback(() => sales.cards?.offer(page.amount, page.shop ?? 'Shop') ?? Promise.resolve(null), [sales.cards, page.shop, page.amount]),
    15000,
  );
  const read = useLive(plug.spend?.now ?? NOT_YET),
    // What can't be read says so, and holds nobody up who can still choose. Only while it is being read is there something to wait for.
    reading = !!plug.spend && read.is === 'loading',
    spend = 'value' in read ? read.value : null,
    // A pocket that isn't told is empty. One that is told as null couldn't be read, and is never a zero.
    lies = (pocket: 'spending' | 'wallet'): string | null | undefined => {
      if (!spend) return reading ? undefined : null;
      const one = spend.parts.find((part) => part.pocket === pocket);
      return one ? one.amount : '0';
    },
    [picked, pick] = useState<How | null>(null),
    /** The card may have paid, and nobody has said so yet: until somebody does, the wallet can't pay it as well. */ [unsure, wonder] =
      useState(false),
    card = offered.is ?? null,
    asking = !!sales.cards && offered.is === undefined && offered.lost === null,
    of = { card: afterSays(lies('spending'), page.amount), wallet: afterSays(lies('wallet'), page.amount) };
  // Settled once, so that no other way slips under a finger that already holds: a card that goes away is said, never swapped.
  if (!picked && !asking && !reading) pick(card && (!of.card.short || of.wallet.short) ? 'card' : 'wallet');
  const off = !!busy || again || !picked || of[picked].short || (picked === 'card' && !card);
  if (sent) return <p role="status">Checking payment… Don’t pay again.</p>;
  return (
    <>
      <div className="rk-pick" role="radiogroup" aria-label="Pay with">
        {sales.cards && (card || asking || picked === 'card') ? (
          <button type="button" role="radio" aria-checked={picked === 'card'} disabled={!card || !!busy} onClick={() => pick('card')}>
            <i className="rk-dot" aria-hidden>
              <Sign of="card" />
            </i>
            <span>
              <b>{card ? `Card •• ${card.tail}` : 'Card'}</b>
              <small>{card ? `Spending · ${of.card.words}` : asking ? 'Reading your card' : 'This card can’t pay this right now'}</small>
            </span>
          </button>
        ) : null}
        <button type="button" role="radio" aria-checked={picked === 'wallet'} disabled={!!busy || unsure} onClick={() => pick('wallet')}>
          <i className="rk-dot" aria-hidden>
            <Sign of="wallet" />
          </i>
          <span>
            <b>Your wallet</b>
            <small>{of.wallet.words}</small>
          </span>
        </button>
      </div>
      <Hold
        off={off}
        go={() =>
          void run('pay', async () => {
            if (Date.now() >= until) throw new Error('This code has expired.');
            if (picked === 'card') {
              if (!card || !sales.cards) throw new Error('This card can’t pay this right now.');
              const came = await sales.cards.send(card.id, page.code, page.amount, 'pay');
              if (came === 'unanswered') {
                wonder(true);
                throw new Error('No answer yet. Don’t pay another way. Hold again to check: your card pays only once.');
              }
              wonder(false);
              if (came === 'declined') throw new Error('The card was declined. Check the sale before trying another way.');
            } else {
              // One immutable sale. Use the same intent after a reload, a second phone or a lost answer.
              const result = await sales.buy(page, { months: 1, opened: until });
              if ('refused' in result) throw new Error(result.words);
            }
            send(true);
          })
        }
      >
        {busy ? (picked === 'card' ? 'Checking…' : (doing ?? 'Checking…')) : 'Hold to pay ' + cash(page.amount)}
      </Hold>
      {bad ? <p role="alert">{bad}</p> : null}
    </>
  );
}
/** Once it is paid: what they have now, read afterwards and never worked out from before. */
function Left({ plug, byCard }: { plug: Plug; byCard: boolean }): JSX.Element | null {
  const pocket = useKnown(plug.spend?.now)?.parts.find((one) => one.pocket === (byCard ? 'spending' : 'wallet'));
  return pocket?.amount ? (
    <p>
      {byCard ? 'Spending has' : 'Your wallet has'} {cash(noBetter(pocket.amount))} now
    </p>
  ) : null;
}
export function Buyer({ sales, code, plug }: SaleProps & { plug: Plug }): JSX.Element {
  const read = useLive(sales.page(code)),
    mine = useLive(sales.morning),
    now = useNow();
  if (!('value' in read)) return <Checking loading={read.is === 'loading'} />;
  const page = read.value;
  if (page.code !== code || page.kind !== 'sale' || !page.dueAt || !cents(page.amount))
    return (
      <a className="press" href={sales.urlOf(code)}>
        Review this link in Get paid
      </a>
    );
  const shop = page.shop ?? (page.leader.handle ? '@' + page.leader.handle : 'Shop'),
    until = Date.parse(page.dueAt),
    paid = 'value' in mine ? mine.value.buys.filter((b) => b.code === code).flatMap((b) => b.payments) : [],
    line = paid.find((p) => ((p.final && p.state === 'paid') || p.state === 'arrived') && p.why !== 'stray'),
    gone = paid.find((p) => p.undone),
    short = paid.find((p) => p.why === 'money'),
    held = paid.some((p) => p.why === 'paused'),
    going = paid.some((p) => !p.final && p.state !== 'to_sign'),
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
        </Receipt>
      ) : unread !== null && !payable ? null : short ? (
        <p role="status">
          Not paid yet. Your wallet hasn’t got {cash(short.amount)} any more. Put it back, and it goes by itself until{' '}
          {clock(short.payBefore)}.
        </p>
      ) : held ? (
        <p role="status">Not paid. Nothing leaves your wallet while your account is frozen or can’t be checked.</p>
      ) : gone && (going || !payable) ? (
        <p role="alert">{undoneSays(isAgain(gone))}</p>
      ) : going ? (
        <p role="status">Checking payment… Don’t pay again.</p>
      ) : page.shut === 'paid' ? (
        <p>This sale has been paid.</p>
      ) : page.shut === 'busy' ? (
        <p role="status">Somebody is paying this right now.</p>
      ) : page.shut === 'overdue' || until <= now ? (
        <h2>Expired</h2>
      ) : page.shut ? (
        <p>This payment isn’t available.</p>
      ) : (
        <Pay sales={sales} page={page} until={until} plug={plug} asking={unread !== null} />
      )}
      {unread !== null ? <Unread at={unread} /> : null}
      <details>
        <summary>Details</summary>
        <p>
          {page.shop && page.leader.handle ? '@' + page.leader.handle + ' · ' : ''}
          {page.leader.wallet}
        </p>
        <p>
          {page.network.coin} on {page.network.name}
        </p>
      </details>
    </>
  );
}
