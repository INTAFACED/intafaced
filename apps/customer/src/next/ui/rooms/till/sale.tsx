import { clockTime as clock } from '../../../../shared/time.ts';
import { useCallback, useState, type JSX } from 'react';
import { cmp, plain } from '../../../base/dec.ts';
import { useLive, useNow } from '../../../base/use-live.ts';
import type { Came, Page, Payment } from '../../../plug/rooms/get-paid.ts';
import type { TillPart } from '../../../plug/rooms/till.ts';
import { cash, useKnown } from '../../columns/kit.tsx';
import { Hold } from '../../glass/hold.tsx';
import { Letter, useOne, useAsked } from '../family.tsx';
import { Code, Ticket } from './ticket.tsx';

type SaleProps = Pick<TillPart, 'sales'> & { code: string };
const cents = (amount: string) => /^(0|[1-9]\d{0,11})(\.\d{1,2})?$/.test(plain(amount)) && cmp(amount, '0') > 0;
function Checking({ loading }: { loading: boolean }): JSX.Element {
  return <p role="status">{loading ? 'Checking the sale…' : 'Can’t check this sale right now. Keep this page open to check again.'}</p>;
}
type Line = Pick<Payment, 'id' | 'amount' | 'back' | 'backComing' | 'backAt'>;
function Receipt({
  line,
  at,
  buyer = false,
  extra = false,
}: {
  line: Line;
  at: string | null;
  buyer?: boolean;
  extra?: boolean;
}): JSX.Element {
  const byCard = 'how' in line && line.how === 'card';
  const returned = !!line.backAt && cmp(line.back, line.amount) >= 0,
    going = cmp(line.backComing, '0') > 0 || (!line.backAt && cmp(line.back, '0') > 0);
  return (
    <section className="till-receipt" role="status">
      <h2 className={!buyer && !going && !returned ? 'till-paid' : undefined}>
        {returned ? 'Refunded' : going ? 'Refund on the way' : extra ? `${cash(line.amount)} more came` : 'Paid'}
      </h2>
      {at && !returned && !going ? <p>{clock(at)}</p> : null}
      {extra && !returned && !going ? <p>It didn’t pay for this sale. Give it back.</p> : null}
      {line.backAt && cmp(line.back, '0') > 0 ? (
        <p>
          {cash(line.back)} {buyer ? (byCard ? 'back in Spending' : 'back in your wallet') : 'returned'} at {clock(line.backAt)}
        </p>
      ) : null}
      {cmp(line.backComing, '0') > 0 ? <p>{cash(line.backComing)} going back</p> : null}
      {byCard ? <p>Paid by card</p> : null}
      <p>Receipt number</p>
      <code>{line.id}</code>
    </section>
  );
}
function Return({ sales, line, code }: { sales: TillPart['sales']; line: Came; code: string }): JSX.Element | null {
  const { busy, bad, run } = useOne(),
    doing = useKnown(sales.doing),
    [sent, send] = useState(false);
  if (cmp(line.backComing, '0') > 0 || cmp(line.left, '0') <= 0) return null;
  if (sent) return <p role="status">Checking the refund…</p>;
  return (
    <>
      <div className="till-return">
        <Hold
          off={!!busy}
          go={() =>
            void run('back', async () => {
              if ('how' in line && line.how === 'card') {
                if (!sales.cards || !('ref' in line) || typeof line.ref !== 'string') throw new Error('Card returns aren’t available.');
                await sales.cards.send(line.ref, code, line.left, 'back');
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
export function Seller({ sales, code, to }: SaleProps & { to(where: string): void }): JSX.Element {
  const status = useLive(sales.sale(code)),
    morning = useLive(sales.morning),
    now = useNow();
  if (status.is !== 'known') return <Checking loading={status.is === 'loading'} />;
  const { offer, came } = status.value,
    // The one that paid for it stands first. Whatever else came for the same sale stands under it, and can go back as well.
    line = came.find((c) => !c.stray),
    others = came.filter((c) => c !== line);
  if (offer.kind !== 'sale' || offer.code !== code || !offer.dueAt || !cents(offer.amount)) return <p>This isn’t a till sale.</p>;
  const expired = Date.parse(offer.dueAt) <= now;
  return (
    <>
      <Ticket title={offer.title} amount={offer.amount} />
      {line?.final ? (
        <>
          <Receipt line={line} at={line.at} />
          <button className="press" onClick={() => to('')}>
            Take another payment
          </button>
          {morning.is === 'known' ? <Return sales={sales} line={line} code={code} /> : <Checking loading={morning.is === 'loading'} />}
        </>
      ) : line || offer.paid ? (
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
      {!line && !offer.paid && (expired || offer.state !== 'open') ? (
        <button className="press" onClick={() => to('')}>
          Take another payment
        </button>
      ) : null}
      {others.map((c) => (
        <div key={c.id}>
          {c.final ? <Receipt line={c} at={c.at} extra /> : <p role="status">{cash(c.amount)} more is coming in for this sale.</p>}
          {c.final && morning.is === 'known' ? <Return sales={sales} line={c} code={code} /> : null}
        </div>
      ))}
    </>
  );
}

function Pay({ sales, page, until }: { sales: TillPart['sales']; page: Page; until: number }): JSX.Element {
  const { busy, bad, run } = useOne(),
    doing = useKnown(sales.doing),
    [sent, send] = useState(false);
  const card = useAsked(
    useCallback(() => sales.cards?.offer(page.amount, page.shop ?? 'Shop') ?? Promise.resolve(null), [sales.cards, page.shop, page.amount]),
    15000,
  ).is;
  if (sent) return <p role="status">Checking payment…</p>;
  return (
    <>
      {card && sales.cards ? (
        <Hold
          off={!!busy}
          go={() =>
            void run('card', async () => {
              if (Date.now() >= until) throw new Error('This code has expired.');
              await sales.cards!.send(card.id, page.code, page.amount, 'pay');
              send(true);
            })
          }
        >
          {busy === 'card' ? 'Checking…' : `Hold to pay ${cash(page.amount)} by card · ${card.tail}`}
        </Hold>
      ) : null}
      <Hold
        off={!!busy}
        go={() =>
          void run('pay', async () => {
            if (Date.now() >= until) throw new Error('This code has expired.');
            // One immutable sale. Use the same intent after a reload, a second phone or a lost answer.
            const result = await sales.buy(page, { months: 1, opened: until });
            if ('refused' in result) throw new Error(result.words);
            send(true);
          })
        }
      >
        {busy ? (doing ?? 'Checking…') : 'Hold to pay ' + cash(page.amount) + ' from wallet'}
      </Hold>
      {bad ? <p role="alert">{bad}</p> : null}
    </>
  );
}
export function Buyer({ sales, code }: SaleProps): JSX.Element {
  const read = useLive(sales.page(code)),
    mine = useLive(sales.morning),
    now = useNow();
  if (read.is !== 'known') return <Checking loading={read.is === 'loading'} />;
  const page = read.value;
  if (page.code !== code || page.kind !== 'sale' || !page.dueAt || !cents(page.amount))
    return (
      <a className="press" href={sales.urlOf(code)}>
        Review this link in Get paid
      </a>
    );
  const shop = page.shop ?? (page.leader.handle ? '@' + page.leader.handle : 'Shop'),
    until = Date.parse(page.dueAt),
    paid = mine.is === 'known' ? mine.value.buys.filter((b) => b.code === code).flatMap((b) => b.payments) : [],
    line = paid.find((p) => p.final && p.state === 'paid' && p.why !== 'stray'),
    short = paid.find((p) => p.why === 'money');
  return (
    <>
      <header>
        <h2>
          <Letter of={shop} />
          <bdi>{shop}</bdi>
        </h2>
      </header>
      <Ticket title={page.title} amount={page.amount} />
      <p>USDC</p>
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
      {mine.is !== 'known' ? (
        <Checking loading={mine.is === 'loading'} />
      ) : line ? (
        <Receipt line={line} at={line.paidAt} buyer />
      ) : short ? (
        <p role="status">
          Not paid yet. Your wallet hasn’t got {cash(short.amount)} any more. Put it back, and it goes by itself until{' '}
          {clock(short.payBefore)}.
        </p>
      ) : paid.some((p) => p.why === 'paused') ? (
        <p role="status">Not paid. Nothing leaves your wallet while your account is frozen or can’t be checked.</p>
      ) : paid.some((p) => !p.final && p.state !== 'to_sign') ? (
        <p role="status">Checking payment…</p>
      ) : page.shut === 'paid' ? (
        <p>This sale has been paid.</p>
      ) : page.shut === 'busy' ? (
        <p role="status">Somebody is paying this right now.</p>
      ) : page.shut === 'overdue' || until <= now ? (
        <h2>Expired</h2>
      ) : page.shut ? (
        <p>This payment isn’t available.</p>
      ) : (
        <Pay sales={sales} page={page} until={until} />
      )}
    </>
  );
}
