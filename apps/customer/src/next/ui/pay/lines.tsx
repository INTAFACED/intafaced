/** What is between people, in the other rooms on the phone. The form and its pages are in phone.tsx. */
import type { JSX } from 'react';
import { toPixel } from '../../base/dec.ts';
import type { Payee, PayItem } from '../../plug/pay.ts';
import { Sign } from '../columns/kit.tsx';
import { Line, Title } from '../phone/home.tsx';
import { Pane } from '../phone/pool.tsx';
import { useAsksMe, usePay } from './here.ts';
import { hasPaid, letterOf, moneyOf, needsMe, needsWords, saysOf, STATE } from './words.ts';
import './lines.css';

export const Face = ({ of, state }: { of: Pick<Payee, 'handle'> | null; state?: 'good' | undefined }): JSX.Element => (
  <span className={`pay-face${state ? ` ${state}` : ''}`} aria-hidden>
    {of ? letterOf(of) : <Sign of="person" />}
  </span>
);
export const BillBar = ({ x }: { x: PayItem }): JSX.Element => (
  <div className="pay-bar" aria-hidden>
    {(x.parts ?? []).map((p) => (
      <i key={p.id} className={hasPaid(p) ? 'good' : STATE[p.state][1]} style={{ flexGrow: toPixel(p.amount) }} />
    ))}
  </div>
);
/** On Home only what waits for an answer, and what was never sent although they pressed. Neither: nothing stands there. */
export function PhoneAsks(): JSX.Element | null {
  const all = useAsksMe(),
    pay = usePay();
  if (!pay || !all.length) return null;
  return (
    <Pane className="people" needs label={needsWords(all)}>
      <Title {...(all.length > 3 ? { to: { k: 'money' } as const } : {})}>{needsWords(all)}</Title>
      {all.slice(0, 3).map((x) => (
        <PayLine key={x.id} x={x} />
      ))}
    </Pane>
  );
}
export function PayLine({ x }: { x: PayItem }): JSX.Element {
  const says = saysOf(x),
    ask = needsMe(x);
  return (
    <Line
      className={`pay-line${x.kind === 'bill' ? ' bill' : ''}${ask ? ' need' : ''}`}
      to={{ k: 'paid', id: x.id }}
      face={x.kind === 'link' && !x.who ? <Sign of="link" /> : x.kind === 'bill' ? <Sign of="people" /> : <Face of={x.who} />}
      name={says.title}
      sub={<span className={says.tone}>{says.under}</span>}
      mid={ask ? <em className="press">Answer</em> : x.kind === 'bill' ? <BillBar x={x} /> : undefined}
      b={moneyOf(x)}
    />
  );
}
