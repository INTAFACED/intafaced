import { useCallback, useContext, useState, useSyncExternalStore } from 'react';
import type { PayPart } from '../../../plug/rooms/pay.ts';
import type { ScreenProps } from '../screen.ts';
import { HouseIs } from '../../columns/kit.tsx';
import { Camera } from './camera.tsx';
import { OpenTill, Receipt } from './bill.tsx';
import './pay.css';

const billId = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/;
function ownCode(text: string) {
  const prefix = window.location.origin + '/my/pay/bill/';
  return text.startsWith(prefix) && billId.test(text.slice(prefix.length)) ? text.slice(prefix.length) : null;
}
function Scan({ engine, to }: ScreenProps<PayPart>) {
  const [code, set] = useState(''),
    [picked, read] = useState(''),
    [on, show] = useState(false);
  const take = useCallback(
    (raw: string) => {
      show(false);
      const id = ownCode(raw.trim());
      if (id) to('bill/' + id);
      else read(raw.trim());
    },
    [to],
  );
  const shop = engine.scan(picked);
  return (
    <div className="py-column">
      <h2>Scan a shop code</h2>
      {on ? <Camera read={take} /> : null}
      <button type="button" onClick={() => show(!on)}>
        {on ? 'Close camera' : 'Use camera'}
      </button>
      <label>
        Or paste a code
        <input value={code} maxLength={2048} onChange={(e) => set(e.target.value)} />
      </label>
      <button type="button" disabled={!code.trim()} onClick={() => take(code)}>
        Check where I can pay
      </button>
      {picked ? (
        shop ? (
          <section>
            <h3>
              {shop.scheme} · {shop.currency}
            </h3>
            <p>
              {shop.name ?? 'No shop name on the code'} · {shop.amount ?? 'No amount on the code'}
            </p>
            <p>This is what the code says. We can’t verify the shop or quote the full cost. Use an app that supports {shop.scheme}.</p>
          </section>
        ) : (
          <p role="alert">Couldn’t read this code. Ask the shop for a fresh one.</p>
        )
      ) : null}
    </div>
  );
}
export function Checkout(props: ScreenProps<PayPart>) {
  const { engine, at, to, door } = props,
    { leave } = useContext(HouseIs);
  const { owner } = engine.card;
  const user = useSyncExternalStore(owner.watch, owner.read, owner.read);
  const [kind, id] = at.split('/');
  if (!user)
    return (
      <div className="py-column">
        <h2>Pay</h2>
        <button type="button" onClick={door}>
          Sign in to pay
        </button>
      </div>
    );
  return (
    <div key={user} className="py-inner">
      {at ? (
        <button type="button" onClick={() => to('')}>
          All ways to pay
        </button>
      ) : null}
      {at === 'scan' ? (
        <Scan {...props} />
      ) : at === 'till' ? (
        <OpenTill {...props} />
      ) : id && billId.test(id) && (kind === 'till' || kind === 'bill') ? (
        <Receipt key={at} engine={engine} id={id} till={kind === 'till'} to={to} />
      ) : at === 'bank' ? (
        <div className="py-column">
          <h2>Bank transfer</h2>
          <p>External bank transfers have no connected provider here. We can’t quote a fee or a delivery time.</p>
          <button type="button" onClick={() => leave?.({ room: 'money', part: 'send' })}>
            Send to a person instead
          </button>
        </div>
      ) : (
        <div className="py-column">
          <h2>Pay</h2>
          <p>Who’s getting paid?</p>
          <button type="button" onClick={() => to('scan')}>
            Scan a code<small>Check the shop and amount</small>
          </button>
          <button type="button" onClick={() => leave?.({ room: 'money', part: 'send' })}>
            Person<small>Send by name or address</small>
          </button>
          <button type="button" onClick={() => to('bank')}>
            Bank<small>Transfers unavailable</small>
          </button>
          <button type="button" onClick={() => leave?.({ room: 'more', part: 'card' })}>
            Card<small>Limits, receipts and freezing</small>
          </button>
          <button type="button" onClick={() => to('till')}>
            Open a till<small>Collect a test bill by QR</small>
          </button>
        </div>
      )}
    </div>
  );
}
