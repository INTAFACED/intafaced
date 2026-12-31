/** Your AI on the phone: what its idea did comes first, what it asks for right under it, and the rest below. */
import { useState, type JSX, type ReactNode } from 'react';
import type { Connector } from '../../../plug/rooms/ai.ts';
import { Hold } from '../../glass/hold.tsx';
import { Limits } from '../../lab/alone/parts.tsx';
import { Pane } from '../../phone/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { AsksToPay, AsksToRun, CantStart, type HoldTo } from './ask.tsx';
import { Connect, Unwanted, type Refused } from './connect.tsx';
import { Example } from './first.tsx';
import { Idea, useTests } from './idea.tsx';
import {
  Accounts,
  May,
  NEW,
  Others,
  Outside,
  Runs,
  Stops,
  Tell,
  Why,
  othersOf,
  said,
  useRoom,
  useSignedIn,
  whatOf,
  type Room,
} from './room.tsx';
import { isOn } from './state.ts';
import '../../lab/lab.css';
import '../../lab/alone/alone.css';
import './your-ai.css';

const hold: HoldTo = ({ off, go, words }) => (
  <Hold off={off} go={go} thumb>
    {words}
  </Hold>
);
const Part = ({ name, children }: { name: string; children: ReactNode }): JSX.Element => (
  <Pane label={name}>
    <div className="ttl">
      <h2>{name}</h2>
    </div>
    <div className="ai-pad">{children}</div>
  </Pane>
);
export function YourAIPhone(props: ScreenProps<Connector>): JSX.Element {
  const signedIn = useSignedIn(props.plug);
  return signedIn === false ? (
    <div className="aip">
      <Pane className="ai-main" label="Your AI">
        <Outside door={props.door} phone />
      </Pane>
      <Part name="What you could ask it">
        <Example phone />
      </Part>
      <Part name="How it works">
        <Why />
      </Part>
    </div>
  ) : (
    <Yours {...props} />
  );
}
function Yours({ plug, engine, at, to }: ScreenProps<Connector>): JSX.Element {
  const room = useRoom(plug, at),
    [refused, refuse] = useState<Refused | null>(null),
    { inbox, job } = room,
    words = said(room);
  if (words || !inbox || !job)
    return (
      <div className="aip">
        <Pane className="ai-main" label="Your AI">
          <Accounts room={room} />
          <h2 className="ai-says">{at === NEW ? 'Connect another one' : 'Let your AI find the idea. You decide if it trades.'}</h2>
          {words || !inbox ? (
            <p className="rk-note" role="status">
              {words}
            </p>
          ) : (
            <Connect inbox={inbox} engine={engine} phone refuse={refuse} done={() => to('')} />
          )}
        </Pane>
        {!words && othersOf(room).length ? (
          <Part name="Before">
            <Others room={room} to={to} />
          </Part>
        ) : null}
        <Part name="What you could ask it">
          <Example phone />
        </Part>
        {at === NEW ? null : (
          <Part name="How it works">
            <Why />
          </Part>
        )}
      </div>
    );
  return <Job key={job.id} plug={plug} engine={engine} to={to} room={room} inbox={inbox} job={job} refused={refused} />;
}
function Job({
  plug,
  engine,
  to,
  room,
  inbox,
  job,
  refused,
}: Pick<ScreenProps<Connector>, 'plug' | 'engine' | 'to'> & {
  room: Room;
  inbox: NonNullable<Room['inbox']>;
  job: NonNullable<Room['job']>;
  refused: Refused | null;
}): JSX.Element {
  const { lab, alone } = plug,
    tests = useTests(job),
    { idea, limits, payment, asks, shut, again, refused: turnedDown } = whatOf(room, job, tests.first);
  return (
    <div className="aip">
      <Pane className="ai-main" label="Its idea">
        <Unwanted job={job} refused={refused} now={room.now} />
        <Accounts room={room} />
        {lab ? <Runs room={room} job={job} lab={lab} phone /> : null}
        <Stops alone={room.alone} entry={room.entry} />
        {idea && lab ? (
          <Idea engine={engine} inbox={inbox} job={job} lab={lab} run={room.run} phone idea={idea} tests={tests} />
        ) : idea ? (
          <p className="rk-note">The Lab can’t be reached right now, so its idea can’t be tested.</p>
        ) : (
          <Tell paying={!!payment} on={isOn(job, room.now)} runs={!!room.entry} />
        )}
      </Pane>
      {room.entry ? (
        <Part name={room.entry.state === 'over' ? 'What it was allowed to lose' : 'What it may lose'}>
          <Limits run={room.entry} />
        </Part>
      ) : null}
      {idea && limits && asks && lab && alone ? (
        <Part name="It asks to trade by itself">
          <AsksToRun
            {...{ job, inbox, lab, alone, idea, limits, again, hold }}
            refused={turnedDown}
            stands={!!room.entry}
            testId={tests.first}
            key={`${tests.first} ${tests.last}`}
          />
        </Part>
      ) : null}
      {idea && limits && shut ? (
        <Part name="It asks to trade by itself">
          <CantStart idea={idea} limits={limits} unread={room.canStart} />
        </Part>
      ) : null}
      {payment ? (
        <Part name="It asks you to pay">
          <AsksToPay job={job} engine={engine} inbox={inbox} of={payment} />
        </Part>
      ) : null}
      <Part name="What it may do">
        <May inbox={inbox} job={job} room={room} />
      </Part>
      <Part name={othersOf(room).length ? 'Your others' : 'Another one'}>
        <Others room={room} to={to} />
        <button type="button" className="press quiet" onClick={() => to(NEW)}>
          Connect another one
        </button>
      </Part>
    </div>
  );
}
