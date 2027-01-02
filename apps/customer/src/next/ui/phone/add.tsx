/** Money that comes in: the address to send to, in groups of four so that it can be compared, what is lost if it is used wrongly, and what came before. */
import { useState, type JSX } from 'react';
import { gets } from '../columns/cents.ts';
import { Left, Sign, useKnown, usePlug, when, useSomeRead } from '../columns/kit.tsx';
import { Fact, Go, Head, Part, Row, Words } from '../columns/pieces.tsx';
import type { Event, Plug } from '../../plug.ts';
import { NO_WAY_IN } from '../columns/money.tsx';
import { Why } from '../columns/state.tsx';
import { MOVES_BEHIND, useNoMoves } from '../columns/state-move.tsx';
import { outcomeOf, whenEnded } from '../columns/outcome.ts';
import { known } from '../columns/trail.ts';
import { BEGIN, useBegin } from '../you/begin-way.ts';

/** Money that came or went without a move of its own, such as the first dollars of an account. Asked only when there is no move, so that no list says "none" beside a line that says "added". */
export const came = (plug: Plug): readonly Event[] =>
  (known(plug.events.read()) ?? []).filter((e) => e.what === 'deposit' || e.what === 'withdrawal').slice(0, 6);
export const saidOf = (words: string): string => words.replace(/^USDC (?=arrived|left)/, 'Dollars ');
/** Copied by hand it is one word: the gaps are drawn, they aren't there. */
const Grouped = ({ of }: { of: string }): JSX.Element => (
  <p className="address">
    {(of.match(/.{1,4}/g) ?? []).map((x, i) => (
      <span key={i}>
        {x}
        <wbr />
      </span>
    ))}
  </p>
);

export function AddMoney(): JSX.Element {
  const plug = usePlug(),
    ways = (useKnown(plug.money?.ways) ?? []).filter((w) => w.from === 'outside' && w.network),
    own = useSomeRead(plug.money?.ways).find((w) => w.from === 'wallet' && w.to === 'trading'),
    moves = useKnown(plug.money?.moves) ?? [],
    none = useNoMoves(),
    begin = useBegin(),
    again = begin ? <Row id="begin" to={BEGIN} face={<Sign of="go" />} name={begin.name} more={begin.more} /> : null,
    [said, tell] = useState('');
  useKnown(plug.events);
  return (
    <>
      <Head face={<Sign of="in" />} name="Add money" sub={ways.length ? 'From outside, or from your own wallet' : 'From your own wallet'} />
      <div className="body">
        {begin?.first ? again : null}
        {ways.length ? null : <Why what="The ways to add money" of={[plug.money?.ways]} none={NO_WAY_IN} />}
        {ways.map((w) => (
          <div key={w.id}>
            <Part name={`Send ${w.asset} on ${w.network} to`} />
            <Grouped of={w.address ?? ''} />
            <Go
              kind="quiet"
              press={() => {
                void navigator.clipboard?.writeText(w.address ?? '').then(
                  () => tell('Copied'),
                  () => tell('Your phone didn’t allow it. Mark the address and copy it.'),
                );
              }}
            >
              {said || 'Copy the address'}
            </Go>
            {w.dangers.map((d) => (
              <Words key={d} warn>
                {d}
              </Words>
            ))}
            <Fact name="Fee">{w.feeWords}</Fact>
            {w.takes ? <Fact name="Takes about">{w.takes} seconds</Fact> : null}
          </div>
        ))}
        {begin?.first ? null : again}
        <Part name="Already hold dollars?" />
        <Row
          id="wallet"
          to={{ k: 'shift', from: 'wallet', to: 'trading' }}
          face={<Sign of="between" />}
          name="From your wallet to trading"
          b={own?.most ? gets(own.most) : ''}
        />
        {plug.mode === 'practice' && plug.money?.pretend ? (
          <Row id="play" press={() => void plug.money!.pretend!('deposit')} face={<Sign of="go" />} name="Let some dollars arrive" />
        ) : null}
        <Part name="Transfers" />
        {moves.slice(0, 10).map((m) => (
          <Row
            key={m.id}
            id={`move:${m.id}`}
            to={{ k: 'move', id: m.id }}
            warn={!!m.needs && !m.endedAt}
            face={<Sign of={m.kind === 'send' ? 'person' : m.kind === 'deposit' || m.kind === 'receive' ? 'in' : 'between'} />}
            name={outcomeOf(m).line}
            more={outcomeOf(m).from}
            c={m.endedAt ? whenEnded(m) : m.expected ? <Left to={m.expected} /> : ''}
          />
        ))}
        {moves.length
          ? null
          : came(plug).map((e) => (
              <Row
                key={e.id}
                id={`line:${e.id}`}
                to={{ k: 'line', id: e.id }}
                face={<Sign of={e.what === 'deposit' ? 'in' : 'out'} />}
                name={saidOf(e.words)}
                c={when(e.at)}
              />
            ))}
        {(moves.length || came(plug).length) && none !== MOVES_BEHIND ? null : <p className="empty">{none}</p>}
      </div>
    </>
  );
}
