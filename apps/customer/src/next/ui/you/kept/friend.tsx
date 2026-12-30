/** A friend's side: somebody asks for their word. They read the letters to each other first, and only then sign. */
import { useState, type JSX } from 'react';
import type { ProtectedOutcome } from '../../../plug/protected.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import { Hold } from '../../glass/hold.tsx';
import { Press } from '../bits.tsx';
import { requestOf } from './ends.ts';
import { Heard } from './order.tsx';
import { short } from './protect.tsx';
import { at, Letters } from './rescue.tsx';

export function Friend({ id, phone }: { id: string | undefined; phone: boolean }): JSX.Element {
  const part = usePlug().protected,
    request = requestOf(id),
    asked = useKnown(request ? part?.asked(request) : undefined) ?? null,
    known = useKnown(part?.helps)?.find((one) => one.who.address.toLowerCase() === request?.account.toLowerCase())?.who.name,
    [heard, hear] = useState(false),
    [busy, setBusy] = useState(false),
    [said, say] = useState<ProtectedOutcome | null>(null);
  if (!part || !request) return <p className="y-say">This link isn’t whole. Ask your friend to send it again.</p>;
  if (!asked) return <p className="y-say">Reading what they ask…</p>;
  const sign = async (): Promise<void> => {
    setBusy(true);
    say(await part.vouch(request));
    setBusy(false);
  };
  return (
    <div className="k-set">
      <p className="y-lead">
        {asked.for === 'stand with'
          ? 'Somebody claimed the account of a friend of yours. Your friend still has their key and asks you to stand with it.'
          : request.overrules
            ? 'A friend of yours says somebody else has their main key. With your word the account goes to their new key, and the old one can’t stop it.'
            : 'A friend of yours lost their main key. With your word the account goes to their new one.'}
      </p>
      <Letters of={asked.letters} />
      <p className="y-say">
        Call your friend, on a number you knew before. Read these letters to each other. A message isn’t enough: whoever wrote it could be
        the one who wants the account.
      </p>
      <dl className="k-what">
        <dt>The account</dt>
        <dd>{known ? `${known}, ${short(request.account)}` : short(request.account)}</dd>
        <dt>Signed so far</dt>
        <dd>
          {asked.signed.length} of {asked.need}
        </dd>
        <dt>Good until</dt>
        <dd>{at(request.until * 1000)}</dd>
      </dl>
      {said && asked.me !== 'signed' ? <Heard of={said} /> : null}
      {asked.over ? (
        <p className="y-say">{asked.over === 'too late' ? 'This ran out. Your friend can ask again.' : 'This was answered already.'}</p>
      ) : asked.me === 'signed' ? (
        <p className="y-done">You signed. Your friend sees it now.</p>
      ) : asked.me === 'no wallet' ? (
        <p className="y-say">Open the wallet your friend named you with. It signs, and nothing leaves it.</p>
      ) : asked.me === 'not one' ? (
        <p className="y-wrong">The wallet that is open here isn’t one your friend named. Open the other one, or tell them.</p>
      ) : heard ? (
        <Hold off={busy} thumb={phone} go={() => void sign()}>
          Hold to give your word
        </Hold>
      ) : (
        <Press press={() => hear(true)}>I heard them read the same letters</Press>
      )}
    </div>
  );
}
