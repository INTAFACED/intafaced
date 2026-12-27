/** What an order of the account in this browser became, in the same two lines. It leaves by itself: the desk behind it shows all of it. */
import { useEffect, useRef, useState } from 'react';
import { receiptOf } from '../../../base/brief';
import type { Outcome, Reviewed } from '../../../plug';
import { base, cash, Icon, makes, price, units } from '../core';
import { Return } from './Return';

/** Long enough to read two lines. */
const STAYS_MS = 2600;
/** The second click of a double click on "Place order" lands here and does nothing. */
const BLIND_MS = 600;
export function GlassReceipt({
  out,
  sealed,
  close,
}: {
  out: Extract<Outcome, { result: 'accepted' }>;
  sealed: Reviewed;
  close: () => void;
}) {
  const { draft: d, preview: v } = sealed,
    [born] = useState(() => performance.now()),
    [held, hold] = useState(false),
    shut = useRef(close);
  shut.current = close;
  useEffect(() => {
    if (held) return;
    const t = setTimeout(() => shut.current(), STAYS_MS);
    return () => clearTimeout(t);
  }, [held]);
  const [title, says] = receiptOf(d, v, out, { base, cash, makes, price, units });
  return (
    <div className="glassReceipt" role="status" onPointerEnter={() => hold(true)} onPointerLeave={() => hold(false)}>
      <div className="glassSays">
        <Icon name="check" size={15} />
        <p>{title}</p>
      </div>
      <div className="glassDoes">
        <small>{says}</small>
        <button
          type="button"
          autoFocus
          onClick={() => {
            if (performance.now() - born > BLIND_MS) close();
          }}
        >
          Done <Return />
        </button>
      </div>
    </div>
  );
}
