/** The shop they stand in takes nothing of ours: its owner scans this with their own phone, opens an account and takes the payment. */
import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import { shopJoinsLink } from '../../../base/shop-joins.ts';
import { readDollars } from '../../../speech/amount.ts';
import { useSpeech } from '../../../speech/speech.ts';
import type { PayPart } from '../../../plug/rooms/pay.ts';
import { Square } from '../../pay/my-code.tsx';
import { Copy } from '../../you/kept/copy.tsx';
import { Camera } from './camera.tsx';
import { useSale } from './parts.tsx';
import { meantBy } from './state.ts';
import './shop-joins.css';

export function ShopJoins({ engine, back }: { engine: PayPart; back(): void }): JSX.Element {
  const [typed, type] = useState(''),
    { lang } = useSpeech(),
    price = readDollars(typed, lang),
    amount = price.is === 'one' ? price.amount : null,
    link = shopJoinsLink(amount, location.origin),
    sale = useSale(),
    [looks, look] = useState(false),
    [other, isOther] = useState(false),
    hear = useRef<(text: string) => void>(() => undefined),
    // The camera goes on looking while the page is drawn anew.
    read = useCallback((text: string) => hear.current(text), []);
  useEffect(() => {
    hear.current = (text) => {
      const meant = meantBy(text, engine);
      look(false);
      isOther(meant.is !== 'sale');
      if (meant.is === 'sale') sale(meant.code);
    };
  });
  // The shop's own code comes next, and it leads to the price and the shop's name before anything is paid.
  if (looks)
    return (
      <div className="joins">
        <h2>Scan the shop’s code</h2>
        <Camera read={read} />
        <button type="button" className="joins-back" onClick={() => look(false)}>
          Back
        </button>
      </div>
    );
  return (
    <div className="joins">
      <h2>A shop that isn’t here yet</h2>
      <p>Its owner scans this and opens an account. Then the shop shows you a code, and you pay.</p>
      <label>
        <span>Price in dollars</span>
        <input inputMode="decimal" placeholder="0" value={typed} onChange={(e) => type(e.target.value)} />
      </label>
      {typed.trim() && !amount ? <p role="status">Type one price, such as 24.50. The shop can type it too.</p> : null}
      <Square of={link} label="A code that opens the shop’s own till" />
      <Copy key={link} of={link}>
        Copy link
      </Copy>
      {other ? <p role="alert">That isn’t a code from a shop here.</p> : null}
      <button type="button" className="press" onClick={() => look(true)}>
        Scan the shop’s code
      </button>
      <button type="button" className="joins-back" onClick={back}>
        Back
      </button>
    </div>
  );
}
