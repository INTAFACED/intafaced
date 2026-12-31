/** For whoever pays from an exchange: the address to send to, what has come, and what is left there. */
import type { OwnAddress, Page as Sold, Purchase } from '@intafaced/get-paid-contract';
import { compare, formatAmount, parseAmount, sub } from '@intafaced/money-math';
import { Fragment, useMemo, useState, type JSX } from 'react';
import { toPixel } from '../base/dec';
import { paymentSays, sum, total, when } from '../get-paid/words';
import { squareCode } from '../ui/you/qr';
import type { PayPage } from './use-page';

const isSome = (amount: string): boolean => compare(parseAmount(amount), parseAmount('0')) > 0;
/** What lies there already pays for it once more. */
export const isEnough = ({ rest }: OwnAddress, { amount }: Pick<Sold, 'amount'>): boolean =>
  compare(parseAmount(rest), parseAmount(amount)) >= 0;
const less = (a: string, b: string): string => formatAmount(sub(parseAmount(a), parseAmount(b)));
const short = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`;

/** What was copied says so for a moment. */
function Copy({ of, words, className }: { of: string; words: string; className: string }): JSX.Element {
  const [said, say] = useState<string | null>(null);
  return (
    <button
      type="button"
      className={className}
      onClick={() =>
        void navigator.clipboard.writeText(of).then(
          () => {
            say('Copied');
            setTimeout(() => say(null), 1_800);
          },
          () => say('Copy it by hand'),
        )
      }
    >
      {said ?? words}
    </button>
  );
}
/** What an exchange asks for, in one place: the address as a code for another device and as text for this one, how much, which coin, and where. */
function Address({ wallet, amount, page }: { wallet: string; amount: string; page: Sold }): JSX.Element {
  const rows = useMemo(() => squareCode(wallet), [wallet]),
    size = (rows?.length ?? 0) + 4,
    // In fours, as somebody compares it with what stands in their exchange. Copied by hand it is still one word.
    fours = [wallet.slice(0, 6), ...(wallet.slice(6).match(/.{1,4}/g) ?? [])];
  return (
    <div className="gp-address">
      <div>
        {rows ? (
          <svg role="img" aria-label="The address, to scan with a phone" shapeRendering="crispEdges" viewBox={`-2 -2 ${size} ${size}`}>
            <path d={rows.map((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : '')).join('')).join('')} />
          </svg>
        ) : null}
        <div>
          <code>
            {fours.map((four, i) => (
              <Fragment key={i}>
                <span>{four}</span>
                <wbr />
              </Fragment>
            ))}
          </code>
          <Copy of={wallet} words="Copy the address" className="press" />
        </div>
      </div>
      <dl>
        <div>
          <dt>Amount</dt>
          <dd>
            {sum(amount).slice(1)} {page.network.coin}
            <Copy of={amount} words="Copy" className="gp-copy" />
          </dd>
        </div>
        <div>
          <dt>Network</dt>
          <dd>{page.network.name}</dd>
        </div>
      </dl>
    </div>
  );
}

/** Where the money is made up there is no exchange to send it from, so one is played. */
function Pretend({ p, amount }: { p: PayPage; amount: string }): JSX.Element {
  const { doing } = p.now,
    fee = '1',
    after = compare(parseAmount(amount), parseAmount(fee)) > 0 ? less(amount, fee) : null;
  return (
    <div className="gp-ask">
      <p>No exchange at hand? A made-up one sends it.</p>
      <button type="button" className="press" disabled={doing !== null} onClick={() => void p.pretend(amount)}>
        Send {sum(amount)}
      </button>
      {after === null ? null : (
        <button type="button" className="press" disabled={doing !== null} onClick={() => void p.pretend(after)}>
          Send {sum(after)}, its fee taken off
        </button>
      )}
    </div>
  );
}

/** Signed. Now the money has to come. */
export function Fund({ p, page, bought, address }: { p: PayPage; page: Sold; bought: Purchase; address: OwnAddress }): JSX.Element {
  const { signer, doing, no } = p.now,
    // Whoever made a link with a key in it could take out again what somebody else sends there.
    isMine = signer?.made?.here === true,
    signed = bought.payments.filter((x) => ['held', 'planned'].includes(x.state)).map((x) => x.amount),
    all = total(signed),
    has = address.has ?? '0',
    came = isSome(has),
    first = signed[0] ?? bought.amount,
    more = compare(parseAmount(all), parseAmount(first)) > 0;
  return (
    <>
      <h2>{came ? `${sum(address.misses)} is missing` : `Send ${sum(all)}`}</h2>
      {isMine ? (
        <>
          <p>
            {came
              ? `${sum(has)} has arrived, and it takes ${sum(first)}. Send the rest to the same address.`
              : 'From any exchange or wallet, to an address made for you.'}
          </p>
          {came ? (
            <div className="gp-came" aria-hidden>
              <i style={{ scale: `${Math.min(1, toPixel(has) / toPixel(first))} 1` }} />
            </div>
          ) : null}
          <Address wallet={address.wallet} amount={came ? address.misses : all} page={page} />
          <p className="note">
            <b>
              Only {page.network.coin}, and only on {page.network.name}. Anything else is lost.
            </b>{' '}
            If your exchange takes its fee out of what you send, add the fee.
          </p>
          {more ? (
            <p className="note">
              {sum(first)} is enough to begin. The rest waits here for its {bought.every === 'week' ? 'weeks' : 'months'}, and is yours
              again if you stop.
            </p>
          ) : null}
          {address.until === null ? null : (
            <p className="note">
              You can close this page. It goes by itself when the money comes, until {when(address.until, bought.every)}.
            </p>
          )}
          {page.practice ? <Pretend p={p} amount={came ? address.misses : all} /> : null}
        </>
      ) : (
        <p>This was begun in another browser. Send the money from there: only the browser that made the address shows it.</p>
      )}
      <button type="button" className="press quiet" disabled={doing !== null} onClick={() => void p.stop()}>
        {doing ?? (came ? 'Don’t buy it, and get the money back' : 'Don’t buy it')}
      </button>
      {no === null ? null : (
        <p className="warn" role="alert">
          {no}
        </p>
      )}
    </>
  );
}

/** They are a member, and the next payment comes out of the address too. */
export function TopUp({ p, page, bought, address }: { p: PayPage; page: Sold; bought: Purchase; address: OwnAddress }): JSX.Element | null {
  const [shows, show] = useState(false);
  if (bought.state === 'over' || bought.state === 'ends' || !isSome(address.misses)) return null;
  const isHere = p.now.signer?.made?.here === true,
    { next } = bought,
    // Once something has been paid, the next one is asked for when it is near.
    calm = next !== null && !next.soon && bought.payments.some((x) => ['arrived', 'paid'].includes(x.state)) && !shows;
  if (calm)
    return (
      <div className="gp-top calm">
        <p>
          For the next payment, <b>{sum(address.misses)}</b> has to be at your address by {when(next.at, bought.every)}.
        </p>
        {isHere ? (
          <button type="button" className="press quiet" onClick={() => show(true)}>
            Show the address
          </button>
        ) : null}
      </div>
    );
  return (
    <div className="gp-top">
      <p>
        <b>{next === null ? `${sum(address.misses)} is missing.` : `Send ${sum(address.misses)} by ${when(next.at, bought.every)}.`}</b>{' '}
        {isHere
          ? `Only ${page.network.coin}, and only on ${page.network.name}. Anything else is lost.`
          : `${page.network.coin} on ${page.network.name}, from the browser where you began.`}
      </p>
      {isHere ? <Address wallet={address.wallet} amount={address.misses} page={page} /> : null}
      {page.practice && isHere ? <Pretend p={p} amount={address.misses} /> : null}
    </div>
  );
}

/** What is there and is for nothing that they signed. */
export function Left({ p, page, bought, address }: { p: PayPage; page: Sold; bought: Purchase; address: OwnAddress }): JSX.Element | null {
  const [to, type] = useState(''),
    { doing, signer } = p.now,
    can = signer?.made !== undefined,
    over = bought.state === 'over',
    where = to.trim();
  if (!isSome(address.rest) && address.sent.length === 0) return null;
  return (
    <div className="gp-left" data-first={over || undefined}>
      {isSome(address.rest) ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void p.sendOn({ to: where, amount: address.rest });
          }}
        >
          {over ? <h2>{sum(address.rest)} is yours</h2> : null}
          <p>
            {over ? (
              'Nothing was bought with it.'
            ) : (
              <>
                <b>{sum(address.rest)} is yours</b> and for nothing that you signed.
              </>
            )}{' '}
            {can ? 'Send it wherever you like.' : 'The browser that made the address can send it on.'}
          </p>
          {can ? (
            <>
              <input
                aria-label="Where it goes"
                placeholder={`Your address for ${page.network.coin} on ${page.network.name}`}
                value={to}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => type(e.target.value)}
              />
              {/^0x[\da-f]{40}$/i.test(where) ? (
                <p className="note">
                  It goes to <b>{short(where)}</b>, and nobody can bring it back from there.
                </p>
              ) : null}
              <button type="submit" className={where === '' ? 'press quiet' : 'press'} disabled={doing !== null || where === ''}>
                {doing ?? `Send me ${sum(address.rest)}`}
              </button>
            </>
          ) : null}
        </form>
      ) : null}
      {address.sent.length === 0 ? null : (
        <ul className="gp-pays">
          {address.sent.slice(0, 3).map((x) => (
            <li key={x.id}>
              <span>To {short(x.to)}</span>
              <small>{paymentSays(x)}</small>
              <b>{x.transaction?.url ? <a href={x.transaction.url}>{sum(x.amount)}</a> : sum(x.amount)}</b>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
