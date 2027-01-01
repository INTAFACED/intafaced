/** Giving rupiah of one sale back, all or a part. The customer gets what they paid with, and the shop reads nothing of that. */
import { useState, type JSX } from 'react';
import { clockTime } from '../../../../shared/time.ts';
import { add, sub } from '../../../base/dec.ts';
import { rupiah, wholeRupiah } from '../../../base/rupiah.ts';
import type { ShopPart, ShopSale } from '../../../plug/rooms/shop.ts';
import { Hold } from '../../glass/hold.tsx';
import { useOne } from '../family.tsx';

/** What can still go back. What nobody has answered for yet counts as gone. */
export const leftOf = ({ minor, refunds }: Pick<ShopSale, 'minor' | 'refunds'>): string =>
  sub(minor, add('0', ...refunds.filter((one) => one.state !== 'refused').map((one) => one.minor)));

/** What has gone back of a sale, and what is on its way. */
export function WentBack({ sale }: { sale: ShopSale }): JSX.Element | null {
  const some = sale.refunds.filter((one) => one.state !== 'refused');
  return some.length ? (
    <>
      {some.map((one) => (
        <p key={one.id} role="status">
          {one.state === 'done'
            ? `${rupiah(one.minor)} given back${one.atMs ? ' · ' + clockTime(Number(one.atMs)) : ''}`
            : `${rupiah(one.minor)} on its way back. No answer yet, so don’t give it back another way.`}
        </p>
      ))}
    </>
  ) : null;
}

export function GiveBack({ engine, sale, again }: { engine: ShopPart; sale: ShopSale; again(): Promise<unknown> }): JSX.Element | null {
  const left = leftOf(sale),
    [open, show] = useState(false),
    [typed, type] = useState(left),
    minor = wholeRupiah(typed),
    over = !!minor && BigInt(minor) > BigInt(left),
    ready = !!minor && !over,
    { busy, bad, run, hush } = useOne(),
    // One number for one refund, so a second press after a lost answer asks for the same one. What is left tells two equal ones apart.
    [drafts] = useState(() => new Map<string, string>());
  if (left === '0') return null;
  if (!open)
    return (
      <button
        type="button"
        className="till-back"
        onClick={() => {
          type(left);
          show(true);
        }}
      >
        Give money back
      </button>
    );
  return (
    <div className="till-form till-giveback">
      <label>
        Give back
        <span className="till-amount">
          <span aria-hidden>Rp</span>
          <input
            aria-label="Give back in rupiah"
            inputMode="numeric"
            autoComplete="off"
            maxLength={16}
            disabled={!!busy}
            value={typed}
            onChange={(e) => {
              hush();
              type(e.target.value);
            }}
          />
        </span>
      </label>
      {typed && !minor ? <p role="alert">Use whole rupiah, without cents.</p> : null}
      {over ? <p role="alert">Only {rupiah(left)} of this sale can still go back.</p> : null}
      {bad ? <p role="alert">{bad}</p> : null}
      <div className="till-return">
        <Hold
          off={!ready || !!busy}
          go={() => {
            if (!minor || over) return;
            void run('back', async () => {
              const key = JSON.stringify([minor, left]),
                id = drafts.get(key) ?? crypto.randomUUID();
              drafts.set(key, id);
              const state = await engine.giveBack({ id, sale: sale.id, minor });
              await again();
              if (state === 'refused') throw new Error('This wasn’t given back. Nothing has moved.');
              show(false);
            });
          }}
        >
          {busy ? 'Giving back…' : ready ? 'Hold to give back ' + rupiah(minor) : 'Hold to give back'}
        </Hold>
      </div>
      <button type="button" className="till-back" disabled={!!busy} onClick={() => show(false)}>
        Keep it
      </button>
    </div>
  );
}
