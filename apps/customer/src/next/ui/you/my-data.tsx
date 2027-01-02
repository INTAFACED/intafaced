/** What we keep about somebody, as files for them: one about their account, one about their trades and money. Each is made at the press. */
import { useState, type JSX } from 'react';
import { usePlug } from '../columns/kit.tsx';
import { keep } from '../columns/paper.tsx';
import { Row } from './parts.tsx';

type Files = 'account' | 'money';
const SAVING = 'Saving…',
  SAVED = 'Saved';
export function MyData(): JSX.Element {
  const { person, money } = usePlug(),
    [said, tell] = useState<Partial<Record<Files, string>>>({}),
    save = (what: Files, file: () => Parameters<typeof keep>[0]): void => {
      if (said[what] === SAVING) return;
      const say = (words: string): void => tell((was) => ({ ...was, [what]: words }));
      say(SAVING);
      void keep(file(), say);
    },
    /** The row says how it went. Why it didn't has a line of its own. */
    end = (what: Files): string => (said[what] === SAVING || said[what] === SAVED ? said[what] : 'Save'),
    wrong = (['account', 'money'] as const).flatMap((what) => (end(what) === 'Save' && said[what] ? [said[what]] : []));
  if (!person?.data) return <p className="y-say">This can’t be done here.</p>;
  const mine = person.data;
  return (
    <div className="y-form">
      <div className="y-rows y-told">
        <Row
          className="two"
          face="person"
          name="Your account"
          more="sign-in methods, devices, recent sign-ins and changes, letters, price alerts"
          end={end('account')}
          press={() => save('account', () => mine())}
        />
        {money ? (
          <Row
            className="two"
            face="wallet"
            name="Trades and money"
            more="everything that stands in Activity"
            end={end('money')}
            press={() => save('money', () => money.file({ activity: { what: 'all' } }))}
          />
        ) : null}
      </div>
      {wrong.map((words) => (
        <p key={words} className="y-wrong" role="alert">
          {words}
        </p>
      ))}
      <p className="y-say">No password, code or key is in them. Documents you sent us and your saved desks aren’t either.</p>
    </div>
  );
}
