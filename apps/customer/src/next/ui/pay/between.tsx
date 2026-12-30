/** What is between people, in the other rooms on the Mac: whom they pay, what goes on, and what waits for their answer. The form and its pages are in glass.tsx. */
import type { JSX } from 'react';
import { toPixel } from '../../base/dec.ts';
import type { Payee, PayItem } from '../../plug/pay.ts';
import { Sign, useKnown, useOpen, usePlug } from '../columns/kit.tsx';
import { Dot, Title } from '../glass/parts.tsx';
import { Pane } from '../glass/pool.tsx';
import { usePay } from './here.ts';
import { MyName } from './my-name.tsx';
import { at as nameOf, goesOn, hasPaid, keyOf, lastOf, moneyOf, needsMe, saysOf, STATE } from './words.ts';
import './pay.css';

export const Face = ({ of }: { of: Payee | null }): JSX.Element =>
  of ? (
    <Dot name={of.handle} />
  ) : (
    <i className="m-dot new">
      <Sign of="person" />
    </i>
  );
const Mark = ({ x }: { x: PayItem }): JSX.Element =>
  x.kind === 'bill' || (x.kind === 'link' && !x.who) ? (
    <i className="m-dot new">
      <Sign of={x.kind === 'bill' ? 'people' : 'link'} />
    </i>
  ) : (
    <Face of={x.who} />
  );
export const Bar = ({ x }: { x: PayItem }): JSX.Element => (
  <div className="pay-bar" aria-hidden>
    {(x.parts ?? []).map((p) => (
      <i key={p.id} className={hasPaid(p) ? 'good' : STATE[p.state][1]} style={{ flexGrow: toPixel(p.amount) }} />
    ))}
  </div>
);

/** Whom they pay, in the picture of the Money room. */
export function PeopleByName({ lit }: { lit: string }): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    all = useKnown(plug.pay?.people) ?? [];
  return (
    <Pane className={`people${lit}`} label="Pay somebody">
      <Title press={() => open('', { k: 'pay' })}>Pay somebody</Title>
      <div className="p-in" data-end="somebody">
        {all.slice(0, 5).map((p) => (
          <button key={keyOf(p)} type="button" className="p-one" onClick={() => open('', { k: 'pay', who: [p] })}>
            <Face of={p} />
            <span>
              <b>{nameOf(p)}</b>
              <small className={p.other ? 'warn' : ''}>
                {p.other ? 'somebody else now' : p.was ? `was @${p.was}` : (lastOf(p) ?? 'not paid yet')}
              </small>
            </span>
          </button>
        ))}
        <button type="button" className="p-one" onClick={() => open('', { k: 'pay', way: 'split' })}>
          <i className="m-dot new">
            <Sign of="people" />
          </i>
          <span>
            <b>Split a bill</b>
            <small>Each their share</small>
          </span>
        </button>
      </div>
    </Pane>
  );
}

/** `mine`: only what waits for their answer, for wherever paying isn't what they came for. */
export function BetweenYou({ most = 8, mine = false }: { most?: number; mine?: boolean }): JSX.Element | null {
  const pay = usePay(),
    open = useOpen(),
    all = useKnown(pay?.items);
  if (!pay) return null;
  const said = pay.items.read(),
    items = (all ?? []).filter((x) => !mine || needsMe(x)),
    shown = [...items.filter(needsMe), ...items.filter((x) => goesOn(x) && !needsMe(x)), ...items.filter((x) => !goesOn(x) && !needsMe(x))];
  if (mine && !items.length) return null;
  return (
    <Pane className="pay-between" needs={mine} label={mine ? 'Somebody asks you' : 'Between you and others'}>
      <h2>{mine ? 'Somebody asks you' : 'Between you and others'}</h2>
      {mine ? null : <MyName className="m-note" go={(to) => open('', to)} />}
      {said.is === 'unknown' ? <p className="m-note">This can’t be read right now. Everything else works.</p> : null}
      {all && !items.length ? <p className="m-note">Nobody owes anybody anything.</p> : null}
      <div className="pay-list">
        {shown.slice(0, most).map((x) => {
          const says = saysOf(x);
          return (
            <button key={x.id} type="button" onClick={() => open(x.id, { k: 'paid', id: x.id })}>
              <Mark x={x} />
              <span>
                <b>{says.title}</b>
                <small className={says.tone}>{says.under}</small>
              </span>
              {x.kind === 'bill' ? <Bar x={x} /> : needsMe(x) ? <em className="m-copy">Answer</em> : null}
              <b>{moneyOf(x)}</b>
            </button>
          );
        })}
      </div>
    </Pane>
  );
}
