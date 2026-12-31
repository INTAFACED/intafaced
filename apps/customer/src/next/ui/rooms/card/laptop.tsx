/** Card on the laptop: the card with what it can spend, what was bought, and what it may do, beside each other. */
import { useSyncExternalStore, type JSX } from 'react';
import type { CardPart } from '../../../plug/rooms/card.ts';
import { Sign } from '../../columns/kit.tsx';
import { Title } from '../../glass/parts.tsx';
import { Pane } from '../../glass/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { Plate } from './metal.tsx';
import { Bad, Can, Face, Freeze, Make, May, NoneYet, Pile, Purchases, Purposes, Refused, TELLS, Weeks, total, useDraft } from './parts.tsx';
import { counts, useCards } from './state.ts';
import './card.css';

export function Card(props: ScreenProps<CardPart>): JSX.Element {
  const { owner } = props.engine,
    user = useSyncExternalStore(owner.watch, owner.read, owner.read);
  return user ? <Yours key={user} {...props} /> : <First engine={props.engine} press={props.door} words="Sign in to get yours" />;
}
function Yours({ engine, at, to }: ScreenProps<CardPart>): JSX.Element {
  const now = useCards(engine, at, to),
    lost = at.startsWith('again/') ? (now.all?.find((one) => one.id === at.slice(6)) ?? null) : null,
    making = at === 'new' || at.startsWith('new/') || !!lost,
    form = useDraft(at, lost),
    bought = now.bought ?? [],
    shops = [...new Set(bought.filter(counts).map((x) => x.shop))];
  if (!now.all)
    return (
      <Pane className="cd-wait">
        <p className="rk-note">
          {now.lost ? 'Your cards can’t be read right now. We keep asking, and nothing about them has changed.' : 'Reading your cards…'}
        </p>
      </Pane>
    );
  if (!now.card)
    return <First engine={engine} press={() => void now.first()} busy={now.busy === 'first'} bad={now.bad} words="Get this card" />;
  return (
    <div className="cd">
      <Pane className="cd-card" label="Your card">
        <Face now={now} engine={engine} draft={making ? form.draft : null} />
        {making ? (
          <p className="rk-note cd-new">
            {lost
              ? 'The new one has another number. Shops that charge the old one by themselves need this one.'
              : 'It pays from the same Spending as your others.'}
          </p>
        ) : (
          <div className="cd-under">
            <Can now={now} />
            <Freeze now={now} />
          </div>
        )}
        <Bad now={now} />
        <Pile now={now} engine={engine} to={to} making={making} />
      </Pane>
      <Pane className="cd-bought" label="What was bought">
        <Title more={bought.length ? `${total(bought)} with this card` : undefined}>What was bought</Title>
        <Refused now={now} />
        {bought.length ? (
          <>
            <Weeks all={bought} />
            <Purchases now={now} />
          </>
        ) : (
          <NoneYet now={now} engine={engine} />
        )}
      </Pane>
      <div className="cd-side">
        {making ? (
          <Pane className="cd-making" label={lost ? 'A new one for it' : 'One more card'}>
            <Title
              more={
                <button type="button" className="m-copy" onClick={() => to(now.card!.id)}>
                  Leave it
                </button>
              }
            >
              {lost ? 'A new one for it' : 'One more card'}
            </Title>
            <Make now={now} engine={engine} old={lost} shops={shops} {...form} />
          </Pane>
        ) : (
          <>
            <Pane label="What it may do">
              <Title>What it may do</Title>
              <May key={now.card.id} now={now} engine={engine} />
            </Pane>
            <Pane label="A card for one thing">
              <Title>A card for one thing</Title>
              <Purposes to={to} />
            </Pane>
          </>
        )}
      </div>
    </div>
  );
}
/** Nobody's yet: the card lies there already, and one press makes it theirs. */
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
    <div className="cd first">
      <Pane className="cd-card" label="Your card">
        <Plate engine={engine} metal="dragon" name="Everyday" />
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
        <button type="button" className="press" disabled={busy} onClick={press}>
          {busy ? 'Making it yours' : words}
        </button>
        {bad ? (
          <p className="rk-warn" role="alert">
            {bad}
          </p>
        ) : null}
      </Pane>
    </div>
  );
}
