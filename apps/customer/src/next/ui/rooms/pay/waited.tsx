/** A bill too large to go from their own wallet at once, once its day is over: its price now, and the one signature that pays it. */
import { useCallback, useState, type JSX } from 'react';
import { useFrozen } from '../../../base/frozen.ts';
import type { BankHome, BankOrder, BankPart } from '../../../plug/rooms/bank.ts';
import type { Page } from '../../columns/trail.ts';
import { usePlug } from '../../columns/kit.tsx';
import { Hold } from '../../glass/hold.tsx';
import { useBring } from '../../pay/acts.ts';
import { useAsking, WalletAsking, WalletCut } from '../../pay/wallet-asks.tsx';
import { FROZEN } from '../../pay/words.ts';
import { fromMinor, useAsked, useOne } from '../family.tsx';
import { FromBoth, RaiseLimit, useOwnWallet } from './pay-from.tsx';
import { nameOf } from './received-invoice.ts';

export function PayWaited({
  bank,
  order,
  home,
  paid,
  bring,
}: {
  bank: BankPart;
  order: BankOrder;
  home: BankHome;
  /** The wallet has answered, or may have: this is read anew. */ paid: () => Promise<void>;
  bring?: ((page: Page) => void) | undefined;
}): JSX.Element | null {
  useAsking();
  const own = useOwnWallet('bill'),
    frozen = useFrozen(usePlug()),
    act = useOne(),
    // Pressed again after no answer it is the same payment. Only after a clear no is it a new one.
    [id, renew] = useState(() => crypto.randomUUID()),
    { payee, minor } = order,
    price = useAsked(
      useCallback(() => bank.quote(payee, minor), [bank, payee, minor]),
      60_000,
    ),
    to = home.payees.find((one) => one.id === payee),
    partner = price.is?.preview?.wallet,
    costs = price.is ? fromMinor(price.is.debit) : null,
    no = frozen ? FROZEN : costs ? own.no(costs) : null,
    both = costs && no === null ? own.parts(costs) : null,
    step = useBring(own.brings(costs && !frozen ? own.lacks(costs) : null), (page) => bring?.(page));
  if (!to) return null;
  if (!price.is || !partner || !costs)
    return (
      <p className="rk-note">{price.lost || (price.is && !partner) ? 'The bank can’t say the price right now.' : 'Reading the price'}</p>
    );
  const { debit, currency } = price.is,
    pay = (): void =>
      void act.run('send', async () => {
        const before = home.invoices?.find((i) => home.payees.some((p) => p.id === i.payee && nameOf(p.name) === nameOf(to.name)));
        try {
          await bank.fromWallet(
            {
              ...{ id, payee, minor, currency, debit, fee: '0', waited: order.id },
              ...{ source: 'new', cadence: 'once', times: '1', firstMs: 'now' },
              ...(order.reference && { reference: order.reference, previousInvoice: before?.plan ?? 'first' }),
              ...(order.invoiceDueDay && { invoiceDueDay: order.invoiceDueDay }),
            },
            { shop: to.name, ours: '0', partner, bill: { country: to.country, tail: to.tail }, savings: both?.savings },
          );
        } catch (error) {
          if (error instanceof Error && error.name === 'BankRefusal') renew(crypto.randomUUID());
          throw error;
        } finally {
          await paid();
        }
      });
  return (
    <>
      {debit === order.debit ? null : <p className="rk-note">${costs} at the rate now.</p>}
      {both ? (
        <dl className="py-sums">
          <FromBoth of={both} />
        </dl>
      ) : null}
      {own.shut && !own.halted && !frozen ? (
        <WalletCut words={own.shut} />
      ) : (
        <>
          {no ? (
            <p className="rk-warn" role="status">
              {no}
            </p>
          ) : null}
          {frozen ? null : <RaiseLimit costs={costs} />}
          {step && bring ? (
            <button type="button" className="press" disabled={!!act.busy} onClick={() => void step.start()}>
              {step.words}
            </button>
          ) : null}
          <WalletAsking />
          <Hold thumb off={!!act.busy || no !== null} go={pay}>
            Hold to pay
          </Hold>
        </>
      )}
      {act.bad ? (
        <p className="rk-warn" role="alert">
          {act.bad}
        </p>
      ) : null}
    </>
  );
}
