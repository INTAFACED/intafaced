/** A cashier can’t give money back. They ask for it from the sale, while the guest stands there, and the answer is a yes or no to exactly that amount. */
import { useId, useState, type JSX } from 'react';
import type { RefundAsk, ShopPart, ShopSale } from '../../../plug/rooms/shop.ts';
import { Hold } from '../../glass/hold.tsx';
import { useOne } from '../family.tsx';
import { GiveBack, leftOf } from './back.tsx';
import { MoneyIn, Typed, useShopMoney } from './money.tsx';
import { named, WHO } from './who.tsx';

type Of = { readonly engine: ShopPart; readonly sale: ShopSale; again(): Promise<unknown> };

/** For whoever stands at the till. `ask`: the newest one for this sale that nothing went back after. */
export function AskOwner({ engine, sale, ask, again }: Of & { ask: RefundAsk | undefined }): JSX.Element | null {
  const m = useShopMoney(),
    { say, heard, show } = m,
    left = leftOf(sale),
    [open, shows] = useState(false),
    [typed, type] = useState(() => m.typed(left)),
    // One number for one amount, so a second press after a lost answer asks once.
    [numbers] = useState(() => new Map<string, string>()),
    minor = m.read(typed),
    over = !!minor && BigInt(minor) > BigInt(left),
    { busy, bad, run, hush } = useOne(),
    write = (to: string): void => {
      hush();
      type(to);
    };
  // Dollars are there before the sale is final. A refund can be signed by then, and leaves only after it.
  const waits = !sale.arrivedMs && !sale.cash;
  // What the owner has signed stands with the sale (`WentBack`), with the sum they really signed. The same dollars aren't asked for twice.
  if (sale.backAgreed) return null;
  // They signed one, and right now nobody can say how much.
  if (ask?.agreed) return <p role="status">{say('The owner is giving money of this sale back already.')}</p>;
  const after = waits ? <p>{say('If the owner says yes, the refund leaves in a few minutes, once the payment is confirmed.')}</p> : null;
  if (ask && !ask.no)
    return (
      <>
        <p role="status">{say('Refund of {amount} asked for. Nothing has gone back yet.', { amount: show(ask.minor) })}</p>
        {after}
      </>
    );
  const no = ask ? <p role="status">{say('Refund of {amount} declined.', { amount: show(ask.minor) })}</p> : null;
  if (left === '0') return no;
  if (!open)
    return (
      <>
        {no}
        <button type="button" className="till-back" onClick={() => shows(true)}>
          {say('Ask for a refund')}
        </button>
      </>
    );
  return (
    <form
      className="till-form till-giveback"
      onSubmit={(e) => {
        e.preventDefault();
        if (!minor || over || busy) return;
        void run('ask', async () => {
          const key = `${ask?.id ?? ''} ${minor}`,
            id = numbers.get(key) ?? crypto.randomUUID();
          numbers.set(key, id);
          await engine.askBack({ id, sale: sale.id, minor });
          await again();
          shows(false);
        });
      }}
    >
      <label>
        {say('Give back')}
        <MoneyIn label="Give back" value={typed} busy={!!busy} set={write} />
      </label>
      <Typed value={typed} set={write} busy={!!busy} />
      {over ? <p role="alert">{say('Only {amount} of this sale can still go back.', { amount: show(left) })}</p> : null}
      {after}
      {bad ? <p role="alert">{heard(bad, 'The refund wasn’t asked for. Nothing has moved.')}</p> : null}
      <button className="press" disabled={!minor || over || !!busy}>
        {busy ? say('Asking…') : minor && !over ? say('Ask for {amount} back', { amount: show(minor) }) : say('Ask for a refund')}
      </button>
      <button type="button" className="till-back" disabled={!!busy} onClick={() => shows(false)}>
        {say('Keep it')}
      </button>
    </form>
  );
}

/**
 * For the owner, and the one way to give back while it stands there. The sum is the one that was asked for until they write another. Held, it goes out under
 * the number of the ask whatever the sum is, so a yes on two devices goes out once. `signs`: dollars, which leave from their own wallet.
 * `no`: a manager, who only declines.
 */
export function Asked({ engine, sale, ask, again, signs }: Of & { ask: RefundAsk; signs: (() => void) | 'no' | null }): JSX.Element {
  const m = useShopMoney(),
    { say, heard, show } = m,
    { busy, bad, run, hush } = useOne(),
    title = useId(),
    amount = show(ask.minor),
    left = leftOf(sale),
    [typed, type] = useState(() => m.typed(ask.minor)),
    minor = m.read(typed),
    over = !!minor && BigInt(minor) > BigInt(left),
    ready = !!minor && !over,
    write = (to: string): void => {
      hush();
      type(to);
    },
    used = sale.refunds.find((one) => one.id === ask.id);
  return (
    <section className="till-form till-giveback" aria-labelledby={title}>
      <p role="status">
        <b id={title}>{named(say('{who} asks to give {amount} back.', { who: WHO, amount }), [ask.by])}</b>
      </p>
      {signs || used ? null : (
        <>
          <label>
            {say('Give back')}
            <MoneyIn label="Give back" value={typed} busy={!!busy} set={write} />
          </label>
          <Typed value={typed} set={write} busy={!!busy} />
          {over ? <p role="alert">{say('Only {amount} of this sale can still go back.', { amount: show(left) })}</p> : null}
        </>
      )}
      {bad ? <p role="alert">{heard(bad, 'This wasn’t given back. Nothing has moved.')}</p> : null}
      {signs === 'no' ? (
        <p>{say('Only the owner can give it back.')}</p>
      ) : signs ? (
        <button type="button" className="press" onClick={signs}>
          {say('Give money back')}
        </button>
      ) : used ? (
        // The partner said no to this number for good, so the next try gets one of its own.
        used.state === 'refused' ? (
          <GiveBack engine={engine} sale={sale} again={again} asked={ask.minor} />
        ) : null
      ) : (
        <div className="till-return">
          <Hold
            off={!ready || !!busy}
            go={() =>
              void run('back', async () => {
                if (!minor || over) return;
                const state = await engine.giveBack({ id: ask.id, sale: sale.id, minor });
                await again();
                if (state === 'refused') throw new Error('This wasn’t given back. Nothing has moved.');
              })
            }
          >
            {busy === 'back'
              ? say('Giving back…')
              : ready
                ? say('Hold to give back {amount}', { amount: show(minor) })
                : say('Hold to give back')}
          </Hold>
        </div>
      )}
      <button
        type="button"
        className="till-back"
        disabled={!!busy}
        onClick={() =>
          void run('no', async () => {
            await engine.sayNo(ask.id);
            await again();
          })
        }
      >
        {say('Don’t give it back')}
      </button>
    </section>
  );
}
