/** What is between people, in the other rooms on the Mac: whom they pay, what goes on, and what waits for their answer. The form and its pages are in glass.tsx. */
import type { JSX } from 'react';
import { toPixel } from '../../base/dec.ts';
import type { Payee, PayItem } from '../../plug/pay.ts';
import { Sign, useOpen, usePlug, useSomeRead } from '../columns/kit.tsx';
import { PAYS_OUT, usePaysOut } from '../columns/pays-out.ts';
import { Dot, Title } from '../glass/parts.tsx';
import { Pane } from '../glass/pool.tsx';
import { useBetween } from './all-between.ts';
import { usePay } from './here.ts';
import { MyName } from './my-name.tsx';
import { at as nameOf, hasPaid, moneyOf, needsMe, needsWords, saysOf, STATE } from './words.ts';
import { keyOf, lastOf } from './more-words.ts';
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
    all = useSomeRead(plug.pay?.people),
    desk = usePaysOut();
  return (
    <Pane className={`people${lit}`} label="Pay somebody">
      <Title press={() => open('', { k: 'pay' })}>Pay somebody</Title>
      <div className="p-in" data-end="somebody">
        {all.slice(0, desk ? 4 : 5).map((p) => (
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
        {desk ? (
          <button type="button" className="p-one" title={desk.says} onClick={desk.go}>
            <i className="m-dot new">
              <Sign of="out" />
            </i>
            <span>
              <b>{PAYS_OUT}</b>
              <small>{desk.waits ? 'Waits for you' : 'Pay a whole list'}</small>
            </span>
          </button>
        ) : null}
      </div>
    </Pane>
  );
}

/** `mine`: only what waits for their answer, and what was never sent although they pressed, for wherever paying isn't what they came for. */
export function BetweenYou({ most = 8, mine = false }: { most?: number; mine?: boolean }): JSX.Element | null {
  const pay = usePay(),
    open = useOpen(),
    all = useBetween(pay);
  if (!pay) return null;
  const said = pay.items.read(),
    shown = !all
      ? []
      : mine
        ? [...all.needs, ...all.unsure.filter((x) => x.cut || x.state === 'not paid')]
        : [...all.needs, ...all.unsure, ...all.on, ...all.done];
  if (mine && !shown.length) return null;
  return (
    <Pane className="pay-between" needs={mine} label={mine ? needsWords(shown) : 'Between you and others'}>
      <h2>{mine ? needsWords(shown) : 'Between you and others'}</h2>
      {mine ? null : <MyName className="m-note" go={(to) => open('', to)} />}
      {said.is === 'unknown' ? <p className="m-note">This can’t be read right now. Everything else works.</p> : null}
      {all && !shown.length ? <p className="m-note">Nobody owes anybody anything.</p> : null}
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
