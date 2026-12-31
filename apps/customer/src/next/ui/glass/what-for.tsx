/** What a payment out of their wallet was for, and what came back of it. Only svc-money knows it. Where it doesn't answer, the line says so and stays. */
import { useEffect, useState, type ComponentType, type JSX, type ReactNode } from 'react';
import { isZero } from '../../base/dec.ts';
import { NOT_YET } from '../../base/known.ts';
import { useLive } from '../../base/use-live.ts';
import type { LimitsPart } from '../../plug/rooms/limits.ts';
import { cash, usePlug } from '../columns/kit.tsx';

/** What the network shows, by its transaction and its number there. Nothing else can have been paid out of their wallet. */
const SHOWN = /^\d+:0x[0-9a-f]{64}\/\d+$/i;
const NAMES = {
  person: '',
  link: '',
  purchase: 'A purchase',
  membership: 'A membership',
  refund: 'Money given back',
  saving: 'Into savings',
};
type Row = ComponentType<{ name: ReactNode; more?: ReactNode; children: ReactNode }>;

export const WhatFor = ({ line, as }: { line: string; as: Row }): JSX.Element | null =>
  SHOWN.test(line) ? <Asks line={line} as={as} /> : null;

function Asks({ line, as: Is }: { line: string; as: Row }): JSX.Element | null {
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
  const now = useLive(part && part !== 'failed' ? part.whatFor(line) : NOT_YET);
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
