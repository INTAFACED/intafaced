import { WalletChoice, WalletRoom } from './wallet.tsx';
import { PassRow } from './shop-pass.tsx';
/** Card on the phone: one page, the card first and what it can spend right under it. */
import { useState, useSyncExternalStore, type JSX, type ReactNode } from 'react';
import type { CardPart } from '../../../plug/rooms/card.ts';
import { useOpens } from '../../phone/opens.ts';
import { Pane } from '../../phone/pool.tsx';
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
import { counts, lostOf, opensOnWallet, useCards } from './state.ts';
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
  // A shared card pays from the wallet, so that part stands beside the wallet's own card.
  if (user && (props.at === 'wallet' || props.at === 'share') && props.engine.walletCard)
    return <OwnWallet key={`${user}/${props.at}`} {...props} />;
  return user ? <Yours key={user} {...props} /> : <First engine={props.engine} press={props.door} words="Sign in" makes />;
}
const FEW = 6;
/** The card from their own wallet. The way to their other cards is there only for somebody who has one. */
function OwnWallet({ engine, at, to }: ScreenProps<CardPart>): JSX.Element {
  const now = useCards(engine, at, to);
  return (
    <WalletRoom
      engine={engine}
      Pane={Pane}
      phone
      others={now.card ? <Others now={now} engine={engine} to={to} /> : undefined}
      back={engine.walletCard?.first ? undefined : () => to('')}
      shares={at === 'share'}
    />
  );
}
function Yours({ engine, at, to }: ScreenProps<CardPart>): JSX.Element {
  const now = useCards(engine, at, to),
    open = useOpens(),
    [all, show] = useState(false),
    lost = lostOf(at, now),
    making = now.makes !== false && (at === 'new' || at.startsWith('new/') || !!lost),
    form = useDraft(at, lost),
    bought = now.bought ?? [],
    shops = [...new Set(bought.filter(counts).map((x) => x.shop))];
  const onWallet = opensOnWallet(engine, at, now);
  if (!now.all || onWallet === null)
    return (
      <div className="cdp">
        <Pane className="cd-card" label="Your card">
          <Plate engine={engine} />
          <Unread lost={now.lost} />
        </Pane>
      </div>
    );
  if (onWallet)
    return <WalletRoom engine={engine} Pane={Pane} phone others={now.card ? <Others now={now} engine={engine} to={to} /> : undefined} />;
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
  return (
    <div className="cdp">
      <Pane className="cd-card" label="Your card">
        <Face now={now} engine={engine} draft={making ? form.draft : null} />
        {making ? null : (
          <div className="cd-under">
            <Can now={now} wallet={!!engine.walletCard?.first} />
            <Freeze now={now} />
          </div>
        )}
        {making ? null : <Lately now={now} />}
        {making ? null : <WalletChoice open={engine.walletCard ? () => to('wallet') : undefined} />}
        <Bad now={now} />
      </Pane>
      {making ? (
        <Pane label={lost ? 'Replacement card' : 'New card'}>
          <Head>{lost ? 'Replacement card' : 'New card'}</Head>
          <Make now={now} engine={engine} old={lost} shops={shops} {...form} />
        </Pane>
      ) : (
        <>
          <Pane label="Purchases">
            <Head>Purchases</Head>
            <Refused now={now} goes={(page) => open(page, -1)} />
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
            <PassRow now={now} engine={engine} />
          </Pane>
          <Pane label="Limits">
            <Head>Limits</Head>
            <May key={now.card.id} now={now} engine={engine} to={to} />
          </Pane>
          <Pane label="Your cards">
            <Head>Your cards</Head>
            <Pile now={now} engine={engine} to={to} making={making} />
          </Pane>
          <More engine={engine} Pane={Pane} />
          {now.makes === false ? null : (
            <Pane label="Card types">
              <Head>Card types</Head>
              <Purposes to={to} at={at} />
            </Pane>
          )}
          {shops.length > 1 ? (
            <Pane label="Spending by merchant">
              <Head>Spending by merchant</Head>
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
    <div className="cdp">
      <Pane className="cd-card" label="Your card">
        <Plate engine={engine} name="Everyday" />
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
      <Pane className="cd-tells" label="How the card works">
        <h2>Pay from Spending</h2>
        <Tells />
      </Pane>
    </div>
  );
}
