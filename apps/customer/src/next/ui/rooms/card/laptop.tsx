import { WalletChoice, WalletRoom } from './wallet.tsx';
import { PassRow } from './shop-pass.tsx';
/** Card on the laptop: the card with what it can spend, what was bought, and what it may do, beside each other. */
import { useContext, useSyncExternalStore, type JSX } from 'react';
import type { CardPart } from '../../../plug/rooms/card.ts';
import { HouseIs } from '../../columns/kit.tsx';
import { Title } from '../../glass/parts.tsx';
import { Pane } from '../../glass/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { Plate } from './metal.tsx';
import { More } from './more.tsx';
import {
  Bad,
  Can,
  Face,
  Freeze,
  Lately,
  Make,
  May,
  NoneYet,
  Others,
  Pile,
  Places,
  Purchases,
  Purposes,
  Refused,
  Shut,
  Tells,
  Unread,
  Weeks,
  useDraft,
} from './parts.tsx';
import { counts, lostOf, nameOf, opensOnWallet, useCards } from './state.ts';
import './card.css';

export function Card(props: ScreenProps<CardPart>): JSX.Element {
  const { owner } = props.engine,
    user = useSyncExternalStore(owner.watch, owner.read, owner.read);
  // A shared card pays from the wallet, so that part stands beside the wallet's own card.
  if (user && (props.at === 'wallet' || props.at === 'share') && props.engine.walletCard)
    return <OwnWallet key={`${user}/${props.at}`} {...props} />;
  return user ? <Yours key={user} {...props} /> : <First engine={props.engine} press={props.door} words="Sign in" makes />;
}
/** The card from their own wallet. The way to their other cards is there only for somebody who has one. */
function OwnWallet({ engine, at, to }: ScreenProps<CardPart>): JSX.Element {
  const now = useCards(engine, at, to);
  return (
    <WalletRoom
      engine={engine}
      Pane={Pane}
      others={now.card ? <Others now={now} engine={engine} to={to} /> : undefined}
      back={engine.walletCard?.first ? undefined : () => to('')}
      shares={at === 'share'}
    />
  );
}
function Yours({ engine, at, to }: ScreenProps<CardPart>): JSX.Element {
  const now = useCards(engine, at, to),
    { open } = useContext(HouseIs),
    lost = lostOf(at, now),
    making = now.makes !== false && (at === 'new' || at.startsWith('new/') || !!lost),
    form = useDraft(at, lost),
    bought = now.bought ?? [],
    shops = [...new Set(bought.filter(counts).map((x) => x.shop))];
  const onWallet = opensOnWallet(engine, at, now);
  if (!now.all || onWallet === null) return <Waits engine={engine} lost={now.lost} />;
  if (onWallet)
    return <WalletRoom engine={engine} Pane={Pane} others={now.card ? <Others now={now} engine={engine} to={to} /> : undefined} />;
  if (!now.card)
    return (
      <First
        engine={engine}
        wallet={engine.walletCard ? () => to('wallet') : undefined}
        press={() => void now.first()}
        busy={now.busy === 'first'}
        bad={now.bad}
        makes={now.makes}
        words="Get card"
      />
    );
  /** One card and nothing bought: the card lies where it lay at the welcome, and beside it what comes next. */
  const fresh = !making && now.open.length < 2 && !!now.bought && !bought.length;
  return (
    <div className={`cd${fresh ? ' fresh' : ''}`}>
      <Pane className="cd-card" label={making ? 'New card' : 'Your card'}>
        <Face now={now} engine={engine} draft={making ? form.draft : null} />
        {making ? (
          <>
            <div className="cd-under">
              <div className="cd-can">
                <h2>{lost ? `Replace ${nameOf(lost)} •• ${lost.panTail}` : 'New card'}</h2>
                <p className="rk-note">
                  {lost
                    ? 'New card number. Update it wherever your old card is charged automatically.'
                    : 'Pays from Spending, like your other cards.'}
                </p>
              </div>
              {now.open.length ? (
                <button type="button" className="m-copy" onClick={() => to(now.open[0]!.id)}>
                  Cancel
                </button>
              ) : null}
            </div>
            <Make now={now} engine={engine} old={lost} shops={shops} {...form} />
            <Bad now={now} />
          </>
        ) : (
          <>
            <div className="cd-under">
              <Can now={now} wallet={!!engine.walletCard?.first} />
              <Freeze now={now} />
            </div>
            <WalletChoice open={engine.walletCard ? () => to('wallet') : undefined} />
            <Bad now={now} />
            {bought.length ? (
              <div className="cd-out">
                <Lately now={now} />
                <Weeks now={now} many={30} />
              </div>
            ) : null}
            <May key={now.card.id} now={now} engine={engine} to={to} />
          </>
        )}
      </Pane>
      {fresh ? null : (
        <Pane className="cd-bought" label="Purchases">
          <Title>Purchases</Title>
          <Refused now={now} goes={(page) => open('home', 0, page.k, page)} />
          {bought.length ? <Purchases key={now.card.id} now={now} to={to} /> : <NoneYet now={now} engine={engine} />}
          <PassRow now={now} engine={engine} />
        </Pane>
      )}
      <div className="cd-side">
        {fresh ? (
          <Pane label="Purchases">
            <Title>Purchases</Title>
            <NoneYet now={now} engine={engine} />
            <PassRow now={now} engine={engine} />
          </Pane>
        ) : (
          <Pane label="Your cards">
            <Title>Your cards</Title>
            <Pile now={now} engine={engine} to={to} making={making} />
          </Pane>
        )}
        {making ? null : <More engine={engine} Pane={Pane} />}
        {now.makes === false ? null : (
          <Pane label="Card types">
            <Title>Card types</Title>
            <Purposes to={to} at={at} />
          </Pane>
        )}
        {shops.length > 1 ? (
          <Pane label="Spending by merchant">
            <Title>Spending by merchant</Title>
            <Places now={now} />
          </Pane>
        ) : null}
      </div>
    </div>
  );
}
/** Not read yet: the panes stand where they will stand, so nothing jumps when the answer is there. Not to be read: the card, and what that means. */
function Waits({ engine, lost }: { engine: CardPart; lost: boolean }): JSX.Element {
  return (
    <div className={`cd${lost ? ' first' : ''}`}>
      <Pane className="cd-card" label="Your card">
        <Plate engine={engine} />
        {lost ? null : <Unread lost={false} />}
      </Pane>
      {lost ? (
        <Pane className="cd-tells" label="Your cards">
          <Unread lost />
        </Pane>
      ) : (
        <>
          <Pane className="cd-bought" label="Purchases">
            <Title>Purchases</Title>
          </Pane>
          <div className="cd-side">
            <Pane className="cd-rest" label="Your cards">
              <Title>Your cards</Title>
            </Pane>
          </div>
        </>
      )}
    </div>
  );
}
/** Nobody's yet: the card lies there already, and one press makes it theirs. */
function First({
  engine,
  wallet,
  press,
  words,
  makes,
  busy = false,
  bad = null,
}: {
  engine: CardPart;
  press(): void;
  wallet?: (() => void) | undefined;
  words: string;
  /** Null: not known yet. */
  makes: boolean | null;
  busy?: boolean;
  bad?: string | null;
}): JSX.Element {
  return (
    <div className="cd first">
      <Pane className="cd-card" label="Your card">
        <Plate engine={engine} name="Everyday" />
      </Pane>
      <Pane className="cd-tells" label="How the card works">
        <h2>Pay from Spending</h2>
        <Tells />
        {makes === false ? (
          <Shut />
        ) : (
          <button type="button" className="press" disabled={busy || !makes} onClick={press}>
            {busy ? 'Creating card' : words}
          </button>
        )}
        <WalletChoice open={wallet} />
        {bad ? (
          <p className="rk-warn" role="alert">
            {bad}
          </p>
        ) : null}
      </Pane>
    </div>
  );
}
