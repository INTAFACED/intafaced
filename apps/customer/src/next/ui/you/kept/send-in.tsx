/** Dollars from the wallet that is open here into the protected account. They go the way every payment to an address goes, through the same review. */
import { useEffect, useRef, useState, type JSX } from 'react';
import { cmp } from '../../../base/dec.ts';
import { closedWords } from '../../../base/protected-said.ts';
import type { Dec, Refused } from '../../../plug.ts';
import type { MoneyDraft, MoneyReviewed } from '../../../plug/money.ts';
import type { Account, Offer } from '../../../plug/protected.ts';
import { useKnown, usePlug, useSomeRead } from '../../columns/kit.tsx';
import { many } from '../../columns/figure.ts';
import { useAmount } from '../../columns/which-number.tsx';
import { useMust } from '../../columns/must.ts';
import { Hold } from '../../glass/hold.tsx';
import { useAsking, WalletAsking } from '../../pay/wallet-asks.tsx';
import { Press } from '../bits.tsx';
import { atMost } from './ends.ts';
import { NotYet } from './protect.tsx';
import { short } from './said.ts';
import { alarmed } from './which.tsx';

/** Said only about money that is known to be there, with friends in place and nobody else on the way to it. */
const isSafe = (account: Account): boolean =>
  account.inside !== null && account.guardians.length > 0 && !alarmed(account) && closedWords(account) === null;
const cameWords = (account: Account): string =>
  isSafe(account)
    ? 'Deposited and protected.'
    : closedWords(account) !== null || alarmed(account)
      ? 'Deposited, but a request is pending on this account. Review it now.'
      : account.guardians.length === 0
        ? 'Deposited. No friends named yet, so nobody can recover the account. Name them next.'
        : 'Deposited.';
const wrong = (words: string): Refused => ({ refused: 'next.send_in', words });
/** Nobody can buy dollars where the money isn't real, so whoever wants to see how this works gets some. That it isn't real is said right there. */
function Fill({ upTo }: { upTo: Dec }): JSX.Element | null {
  const part = usePlug().protected,
    [busy, setBusy] = useState(false),
    [said, say] = useState<Refused | 'done' | null>(null);
  if (!part) return null;
  const fill = async (): Promise<void> => {
    setBusy(true);
    say(null);
    const out = await part.fill();
    setBusy(false);
    say(out === true ? 'done' : out);
  };
  return (
    <>
      <p className="y-say">Adds dollars to your wallet, up to ${many(upTo)}. This money isn’t real.</p>
      {said === 'done' ? (
        <p className="y-say" role="status">
          Received in your wallet. It shows here in a moment.
        </p>
      ) : said ? (
        <p className="y-wrong" role="alert">
          {said.words}
        </p>
      ) : null}
      <Press quiet off={busy} press={() => void fill()}>
        {busy ? 'One moment…' : 'Add dollars'}
      </Press>
    </>
  );
}
export function SendIn({ account, offer, phone }: { account: Account; offer: Offer; phone: boolean }): JSX.Element | null {
  const { money, protected: part } = usePlug(),
    ways = useSomeRead(money?.ways),
    asset = offer.dollar ?? '',
    way = ways.find((one) => one.from === 'wallet' && one.to === 'somebody' && one.asset === asset && one.network === account.network),
    [amount, setAmount] = useState<Dec>(''),
    [seen, see] = useState<{ draft: MoneyDraft; is: MoneyReviewed } | null>(null),
    [said, say] = useState<Refused | null>(null),
    [busy, setBusy] = useState(false),
    [move, follow] = useState<string | null>(null),
    here = useRef(true),
    { field, which } = useAmount(amount, setAmount, { unit: asset }),
    draft: MoneyDraft = {
      do: 'send',
      asset,
      amount,
      from: 'wallet',
      to: account.address,
      ...(account.network ? { network: account.network } : {}),
    },
    review = seen && JSON.stringify(seen.draft) === JSON.stringify(draft) ? seen.is : null,
    must = useMust(draft, review),
    // Whose address it is and what stands there is known here: the network itself said so. Everything else is asked as always.
    asks = must.risks.filter((one) => one.id !== 'contract'),
    ready = asks.every(must.agreed),
    gone = useKnown(move === null ? undefined : money?.move(move)) ?? null;
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  useAsking();
  const closed = closedWords(account),
    came =
      move === null ? null : (
        <p className={gone?.state === 'arrived' && isSafe(account) ? 'y-done' : 'y-say'} role="status">
          {gone?.state === 'arrived' ? cameWords(account) : (gone?.problem ?? gone?.now.words ?? 'Sent. Not yet confirmed.')}
        </p>
      );
  // Whoever takes the account over would get it.
  if (closed !== null)
    return (
      <>
        {came}
        <p className="y-say">{closed}</p>
      </>
    );
  if (offer.notYet)
    return (
      <>
        {came}
        <NotYet why={offer.notYet} />
      </>
    );
  const fill = offer.walletFill && (!way?.most || cmp(way.most, offer.walletFill) < 0) ? <Fill upTo={offer.walletFill} /> : null;
  if (!money || !part || !way?.most || way.off)
    return (
      <>
        {came}
        {fill}
      </>
    );
  const typed = /^\d{1,18}(\.\d{1,18})?$/.test(amount) && !/^0+(\.0+)?$/.test(amount),
    much = typed && cmp(amount, way.most) > 0;
  const look = async (): Promise<void> => {
      setBusy(true);
      say(null);
      follow(null);
      const out = await money.review(draft);
      if (!here.current) return;
      setBusy(false);
      if ('refused' in out) say(out);
      else if (out.preview.way?.network !== account.network)
        say(wrong(`Your dollars are on another network. This account accepts them only on ${account.network}.`));
      else see({ draft, is: out });
    },
    send = async (it: MoneyReviewed): Promise<void> => {
      setBusy(true);
      say(null);
      const open = await part.takesIn(account.address);
      if (!here.current) return;
      if (open !== true) {
        setBusy(false);
        see(null);
        return say(open);
      }
      const out = await money.send(it, {
        lastFour: account.address.slice(-4),
        accept: it.must.flatMap((one) => (one.must === 'accept' && (one.id === 'contract' || must.agreed(one)) ? [one.id] : [])),
      });
      if (!here.current) return;
      setBusy(false);
      see(null);
      if (out.result === 'refused') return say({ refused: out.code, words: out.words });
      setAmount('');
      follow(out.move);
    };
  return (
    <div className="k-order">
      <input className="k-field" {...field} placeholder={`Amount, ${many(way.most)} in your wallet`} aria-label="Amount to deposit" />
      {which}
      {much ? <p className="y-wrong">More than your wallet balance. Move dollars from trading to your wallet first, in Money.</p> : null}
      {review ? (
        <>
          <dl className="k-what">
            <dt>Deposit</dt>
            <dd>
              {review.preview.arrives ? many(review.preview.arrives) : 'Your'} {asset}
            </dd>
            <dt>To</dt>
            <dd>
              {account.name ?? 'Your account'}, {short(account.address)}
            </dd>
            <dt>Network</dt>
            <dd>{account.network}</dd>
            {review.preview.gas ? (
              <>
                <dt>Network fee</dt>
                <dd>
                  {review.preview.gas.most ? 'At most' : 'About'} {atMost((review.preview.gas.most ?? review.preview.gas).amount)}{' '}
                  {review.preview.gas.asset}
                </dd>
              </>
            ) : null}
          </dl>
          {asks.map((one) => (
            <label key={one.id} className="k-check">
              <input type="checkbox" checked={must.agreed(one)} onChange={(e) => must.agree(one, e.target.checked)} />
              <span>{one.words}</span>
            </label>
          ))}
        </>
      ) : null}
      {said ? (
        <p className="y-wrong" role="alert">
          {said.words}
        </p>
      ) : null}
      {came}
      <WalletAsking />
      {review ? (
        <Hold off={busy || !ready} thumb={phone} go={() => void send(review)}>
          Hold to deposit
        </Hold>
      ) : (
        <Press off={busy || !typed || much} press={() => void look()}>
          {busy ? 'One moment…' : 'Review'}
        </Press>
      )}
      {review || move ? null : fill}
    </div>
  );
}
