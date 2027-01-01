/** The account on the phone: one tall sheet from the name, with a sheet above it for every change. */
import type { JSX } from 'react';
import { chosenName } from '../../base/named.ts';
import { InShop } from '../../speech/in-shop.tsx';
import { useSpeech } from '../../speech/speech.ts';
import { useKnown, usePlug } from '../columns/kit.tsx';
import type { Act } from '../columns/trail.ts';
import { useOpens } from '../phone/opens.ts';
import { Begin } from './begin.tsx';
import { Press } from './bits.tsx';
import { Closing } from './closing.tsx';
import { AccountForm } from './form.tsx';
import { isKept, KeptSheet, State } from './kept/index.tsx';
import { Letter, Letters } from './letters.tsx';
import { WhatIsLeft } from './left.tsx';
import { News } from './news.tsx';
import { In, Keys, Log, Others, Outside, Safe, Stranger, Trouble, useOutside, Way, Ways, You } from './parts.tsx';
import { Telling } from './telling.tsx';
import { fromTill, midway, titleOfAct } from './words.ts';
import './mark.css';
import './you.css';

/** What the shop is called, in the language of its till. */
function NameShop({ act, go, back }: { act: Act; go(act: Act): void; back(): void }): JSX.Element {
  return (
    <>
      <h2 className="y-head">{titleOfAct(act, null, useSpeech())}</h2>
      <AccountForm act={act} phone back={back} go={go} />
    </>
  );
}
export function AccountSheet({ act, at }: { act: Act | undefined; at: number }): JSX.Element {
  const open = useOpens(),
    person = usePlug().person,
    kept = !!useKnown(usePlug().protected?.accounts)?.length,
    me = useKnown(person?.me),
    security = useKnown(act?.do === 'remove way in' ? person?.security : undefined),
    standing = useKnown(person?.standing),
    /** Somebody got in: then the steps stand right under how it is. */ broken = midway(standing),
    frozen = standing?.is === 'frozen',
    { outside, left } = useOutside(),
    back = (): void => open(null, at - 1),
    go = (to: Act): void => open({ k: 'account', act: to }, at),
    /** One change after another: the next takes the place of the one that is done. */ on = (to: Act): void =>
      open({ k: 'account', act: to }, at - 1);
  // What a change ended with stays, also when it signed this device out: that is where they read it.
  if (act && fromTill(act) && (left || !outside))
    return (
      <div className="sh-body you phone">
        <InShop is>
          <NameShop act={act} go={on} back={back} />
        </InShop>
        <div className="sh-end" />
      </div>
    );
  if (act && (left || !outside))
    return (
      <div className="sh-body you phone">
        <h2 className="y-head">{titleOfAct(act.do === 'protect' && kept ? { do: 'kept money' } : act, security)}</h2>
        {act.do === 'news' ? (
          <News open={(page) => open(page, at)} />
        ) : act.do === 'way' ? (
          <Way id={act.id ?? ''} go={on} back={back} />
        ) : act.do === 'keys' ? (
          <Keys go={go} />
        ) : act.do === 'telling' ? (
          <Telling />
        ) : act.do === 'letters' ? (
          <Letters phone go={go} />
        ) : act.do === 'letter' ? (
          <Letter phone id={act.id ?? ''} go={on} />
        ) : act.do === 'dollars' ? (
          <Begin />
        ) : isKept(act) || act.do === 'help friend' || act.do === 'helped' || act.do === 'hand over' ? (
          <KeptSheet act={act} go={go} />
        ) : act.do === 'close account' ? (
          <Closing phone back={back} go={on} />
        ) : (
          <AccountForm act={act} phone back={back} go={on} />
        )}
        <div className="sh-end" />
      </div>
    );
  if (outside)
    return (
      <div className="sh-body you phone">
        <h2 className="y-name">Your account</h2>
        <Outside />
        <div className="sh-end" />
      </div>
    );
  const trouble = (
    <section>
      <header>
        <h2>{broken ? 'One thing after another' : 'If something is wrong'}</h2>
      </header>
      <Trouble go={go} />
    </section>
  );
  return (
    <div className="sh-body you phone">
      <h2 className="y-name">{chosenName(me?.handle) ?? 'Your account'}</h2>
      <Safe go={go}>
        <State go={go} />
      </Safe>
      <WhatIsLeft frozen={frozen} phone />
      {broken ? trouble : null}
      <Stranger />
      <section>
        <header>
          <h2>What happened</h2>
          <Press quiet small press={() => go({ do: 'news' })}>
            All of it
          </Press>
        </header>
        <News most={3} open={(page) => open(page, at)} />
      </section>
      <section>
        <header>
          <h2>How you get in</h2>
        </header>
        <Ways go={go} />
      </section>
      <section>
        <header>
          <h2>Signed in now</h2>
          <Others go={go} />
        </header>
        <In go={go} />
      </section>
      {broken ? null : trouble}
      <section>
        <header>
          <h2>You</h2>
        </header>
        <You go={go} />
      </section>
      <section>
        <header>
          <h2>Sign-ins and changes</h2>
        </header>
        <Log most={6} />
      </section>
      <div className="sh-end" />
    </div>
  );
}
