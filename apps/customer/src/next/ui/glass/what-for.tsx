/** What a payment out of their wallet was for, and what came back of it. Only svc-money knows it. Where it doesn't answer, the line says so and stays. */
import { useContext, useEffect, useState, type ComponentType, type JSX, type ReactNode } from 'react';
import { isZero } from '../../base/dec.ts';
import { NOT_YET } from '../../base/known.ts';
import { useLive } from '../../base/use-live.ts';
import type { Dec } from '../../plug.ts';
import type { Line } from '../../plug/money.ts';
import type { LimitsPart } from '../../plug/rooms/limits.ts';
import { HouseIs, usePlug } from '../columns/kit.tsx';
import { cash } from '../columns/figure.ts';

/** What a network's list shows of their wallet. Nothing else can have been paid out of it. */
const SHOWN = /^wallet:(0x[0-9a-f]{64}):\d+$/i;
const NAMES = {
  person: '',
  link: '',
  purchase: 'A purchase',
  membership: 'A membership',
  refund: 'Money given back',
  saving: 'Into savings',
  payout: 'A payout',
  // Nobody can say what these were for.
  signed: '',
  sent: '',
};
type Row = ComponentType<{ name: ReactNode; more?: ReactNode; children: ReactNode }>;

/** The transaction that a line of Activity shows, or null. */
export const transactionOf = (id: string): string | null => SHOWN.exec(id)?.[1] ?? null;
export function WhatFor({ of: { id, amount, opens }, as: Is }: { of: Pick<Line, 'id' | 'amount' | 'opens'>; as: Row }): JSX.Element | null {
  const { leave } = useContext(HouseIs),
    tx = transactionOf(id);
  return (
    <>
      {tx && amount !== null ? <Asks tx={tx} amount={amount} as={Is} /> : null}
      {opens && leave ? (
        <Is name="Shop pass">
          <button type="button" className="m-copy" onClick={() => leave({ room: 'more', part: opens })}>
            Open the pass
          </button>
        </Is>
      ) : null}
    </>
  );
}

function Asks({ tx, amount, as: Is }: { tx: string; amount: Dec; as: Row }): JSX.Element | null {
  const { more } = usePlug(),
    [part, set] = useState<LimitsPart | 'failed' | null>(null);
  useEffect(() => {
    let gone = false;
    more?.part('limits').then(
      (is) => !gone && set(is as LimitsPart),
      () => !gone && set('failed'),
    );
    return () => void (gone = true);
  }, [more]);
  const now = useLive(part && part !== 'failed' ? part.whatFor(tx, amount) : NOT_YET);
  if (part === 'failed' || now.is === 'unknown') return <Is name="What it was for">Not known right now</Is>;
  if (!('value' in now) || !now.value) return null;
  const { is, of } = now.value,
    what = of.title || NAMES[of.kind];
  if (is === 'refund') return <Is name="Gives back">{what || 'Something you paid'}</Is>;
  return (
    <>
      {what ? (
        <Is name="For" more={of.payee && (of.kind === 'purchase' || of.kind === 'membership') ? `from ${of.payee}` : undefined}>
          {what}
        </Is>
      ) : null}
      {isZero(of.refunded) ? null : <Is name="Came back of it">{cash(of.refunded)}</Is>}
    </>
  );
}
