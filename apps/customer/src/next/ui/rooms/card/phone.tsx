/** Card on the phone: one page, the card first and what it can spend right under it. */
import { useState, useSyncExternalStore, type JSX, type ReactNode } from 'react';
import type { CardPart } from '../../../plug/rooms/card.ts';
import { Sign } from '../../columns/kit.tsx';
import { Pane } from '../../phone/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { Plate } from './metal.tsx';
import {
  Bad,
  Can,
  Face,
  Freeze,
  Lately,
  Make,
  May,
  NoneYet,
  Pile,
  Places,
  Purchases,
  Purposes,
  Refused,
  TELLS,
  Weeks,
  useDraft,
} from './parts.tsx';
import { counts, useCards } from './state.ts';
import './card.css';

const Head = ({ children, more }: { children: ReactNode; more?: ReactNode }): JSX.Element => (
  <div className="ttl">
    <h2>{children}</h2>
    {more}
  </div>
);
export function CardPhone(props: ScreenProps<CardPart>): JSX.Element {
  const { owner } = props.engine,
    user = useSyncExternalStore(owner.watch, owner.read, owner.read);
  return user ? <Yours key={user} {...props} /> : <First engine={props.engine} press={props.door} words="Sign in to get yours" />;
}
const FEW = 6;
function Yours({ engine, at, to }: ScreenProps<CardPart>): JSX.Element {
  const now = useCards(engine, at, to),
    [all, show] = useState(false),
    lost = at.startsWith('again/') ? (now.all?.find((one) => one.id === at.slice(6)) ?? null) : null,
    making = at === 'new' || at.startsWith('new/') || !!lost,
    form = useDraft(at, lost),
    bought = now.bought ?? [],
    shops = [...new Set(bought.filter(counts).map((x) => x.shop))];
  if (!now.all)
    return (
      <Pane className="cd-pad">
        <p className="rk-note">
          {now.lost ? 'Your cards can’t be read right now. We keep asking, and nothing about them has changed.' : 'Reading your cards…'}
        </p>
      </Pane>
    );
  if (!now.card)
    return <First engine={engine} press={() => void now.first()} busy={now.busy === 'first'} bad={now.bad} words="Get this card" />;
  return (
    <div className="cdp">
      <Pane className="cd-card" label="Your card">
        <Face now={now} engine={engine} draft={making ? form.draft : null} />
        {making ? null : (
          <div className="cd-under">
            <Can now={now} />
            <Freeze now={now} />
          </div>
        )}
        {making ? null : <Lately now={now} />}
        <Bad now={now} />
      </Pane>
      {making ? (
        <Pane label={lost ? 'A new one for it' : 'One more card'}>
          <Head>{lost ? 'A new one for it' : 'One more card'}</Head>
          <Make now={now} engine={engine} old={lost} shops={shops} {...form} />
        </Pane>
      ) : (
        <>
          <Pane label="Purchases">
            <Head>Purchases</Head>
            <Refused now={now} />
            {bought.length ? (
              <>
                <Weeks now={now} />
                <Purchases key={now.card.id} now={now} to={to} {...(all ? {} : { most: FEW })} />
                {bought.length > FEW && !all ? (
                  <button type="button" className="m-copy cd-all" onClick={() => show(true)}>
                    All {bought.length}
                  </button>
                ) : null}
              </>
            ) : (
              <NoneYet now={now} engine={engine} />
            )}
          </Pane>
          <Pane label="Limits">
            <Head>Limits</Head>
            <May key={now.card.id} now={now} engine={engine} />
          </Pane>
          <Pane label="Your cards">
            <Head>Your cards</Head>
            <Pile now={now} engine={engine} to={to} making={making} />
          </Pane>
          <Pane label="A card for one thing">
            <Head>A card for one thing</Head>
            <Purposes to={to} />
          </Pane>
          {shops.length > 1 ? (
            <Pane label="Where it goes">
              <Head>Where it goes</Head>
              <Places now={now} />
            </Pane>
          ) : null}
        </>
      )}
    </div>
  );
}
function First({
  engine,
  press,
  words,
  busy = false,
  bad = null,
}: {
  engine: CardPart;
  press(): void;
  words: string;
  busy?: boolean;
  bad?: string | null;
}): JSX.Element {
  return (
    <div className="cdp">
      <Pane className="cd-card" label="Your card">
        <Plate engine={engine} metal="dragon" name="Everyday" />
        <button type="button" className="press" disabled={busy} onClick={press}>
          {busy ? 'Making it yours' : words}
        </button>
        {bad ? (
          <p className="rk-warn" role="alert">
            {bad}
          </p>
        ) : null}
      </Pane>
      <Pane className="cd-tells" label="What it does">
        <h2>Spend what you made. Your trades don’t notice.</h2>
        {TELLS.map(([sign, title, says]) => (
          <div key={title}>
            <Sign of={sign} />
            <span>
              <b>{title}</b>
              <small>{says}</small>
            </span>
          </div>
        ))}
      </Pane>
    </div>
  );
}
