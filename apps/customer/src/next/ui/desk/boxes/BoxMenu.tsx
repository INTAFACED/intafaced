import type { ComponentProps } from 'react';
import { later } from '../../columns/later.tsx';
import { base, Icon, useShell } from '../core';
import { marketOf, useDesk, useName } from './Boxes';
import type { Link } from './desks';
import { boxOf } from './store';
import type { Id } from './layout';
import { Pop } from './Pop';
import { sends } from './kinds';

export const Inside = later<ComponentProps<typeof import('./BoxMenuInside').Inside>>(() => import('./BoxMenuInside').then((m) => m.Inside));
export const LINKS = [1, 2, 3, 4, 5, 6] as const;
/** Its number and its colour: boxes with the same one change market together. The number stands before a coin's name and is no amount of it. */
export const Ring = ({ link }: { link: Link }) => (
  <i className="ring" data-link={link} data-open>
    {link || ''}
  </i>
);

/** What this box is linked to, and its market; on a list, where a press on a name goes. `marks` in `kinds.ts` says when it is shown. */
export function Mark({ id, outside }: { id: Id; outside: boolean }) {
  const now = useDesk(),
    { market } = useShell(),
    b = boxOf(now, id);
  if (!b) return null;
  const name = base(marketOf(b, now, market)),
    list = sends(b.kind),
    goes = !b.link ? 'Sends a market nowhere' : `Sends a market to ${b.link === 1 ? 'the order' : 'group ' + b.link}, ${name}`;
  return (
    <Pop
      kind="pick"
      label={list ? goes + '. Change market or group' : name + ', change market or group'}
      data-pick={id}
      className={list ? 'boxMark sends' : 'boxMark'}
      face={
        <>
          {list && b.link > 0 && <Icon name="arrow" size={10} />}
          <Ring link={b.link} />
          <b>{list && !b.link ? 'Alone' : list && outside && b.link === 1 ? 'Order · ' + name : name}</b>
        </>
      }
      onPointerEnter={(e) => {
        const l = String(b.link);
        if (b.link)
          for (const el of e.currentTarget.ownerDocument.querySelectorAll<HTMLElement>('.ring[data-link="' + l + '"]'))
            el.closest<HTMLElement>('.box')?.setAttribute('data-kin', l);
      }}
      onPointerLeave={(e) => {
        for (const el of e.currentTarget.ownerDocument.querySelectorAll('[data-kin]')) el.removeAttribute('data-kin');
      }}
    >
      {(close) => <Inside id={id} list={list} close={close} />}
    </Pop>
  );
}
export function BoxMenu({ id }: { id: Id }) {
  const name = useName(id);
  return (
    <Pop
      kind="boxMenu"
      label={name + ' box'}
      data-menu={id}
      className="tool boxMore"
      onPointerEnter={Inside.near}
      onFocus={Inside.near}
      face={
        <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          <circle cx="5" cy="12" r="1.9" />
          <circle cx="12" cy="12" r="1.9" />
          <circle cx="19" cy="12" r="1.9" />
        </svg>
      }
    >
      {(close) => <Inside id={id} name={name} close={close} />}
    </Pop>
  );
}
