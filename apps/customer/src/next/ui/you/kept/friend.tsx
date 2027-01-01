/** A friend's side: somebody asks for their word. They read the letters to each other first, and only then sign. */
import { useState, type JSX } from 'react';
import { ONLY_OPEN_FRIEND } from '../../../base/protected-said.ts';
import type { ProtectedOutcome } from '../../../plug/protected.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import { Hold } from '../../glass/hold.tsx';
import { Press } from '../bits.tsx';
import { requestOf } from './ends.ts';
import { Heard } from './order.tsx';
import { at, Letters } from './rescue.tsx';
import { same, short } from './said.ts';

export function Friend({ id, phone }: { id: string | undefined; phone: boolean }): JSX.Element {
  const part = usePlug().protected,
    request = requestOf(id),
    asked = useKnown(request ? part?.asked(request) : undefined) ?? null,
    helped = useKnown(part?.helps)?.find((one) => one.who.address.toLowerCase() === request?.account.toLowerCase()),
    known = helped?.who.name,
    [heard, hear] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [answer, say] = useState<{ to: string | undefined; what: string; is: ProtectedOutcome } | null>(null),
    // What one link was answered with is said of no other one.
    said = answer?.to === id ? (answer?.is ?? null) : null;
  if (!part || !request) return <p className="y-say">This link isn’t whole. Ask your friend to send it again.</p>;
  if (!asked) return <p className="y-say">Reading what they ask…</p>;
  /** What they heard was for this, and for nothing that takes its place while the page is open. */
  const what = `${asked.for} ${asked.owner} ${asked.claim}`;
  /** They signed on this page, and what they signed for is over. */
  const isPast = said?.result === 'done' && answer?.what !== what;
  const next = helped?.account.next;
  if (asked.over === 'settled')
    return (
      <div className="k-set">
        {said?.result === 'done' ? <p className="y-done">Signed.</p> : null}
        <p className="y-lead">
          {asked.for === 'bring back'
            ? `Enough friends signed, and it was handed in.${next && same(next.key, request.newKey) ? ` From ${at(next.from)} the new key can take the account.` : ''}`
            : 'The key you were asked about has the account, and no claim stands against it.'}
        </p>
        <p className="y-say">You have nothing left to do.</p>
      </div>
    );
  const sign = async (): Promise<void> => {
    setBusy(true);
    say(null);
    say({ to: id, what, is: await part.vouch(asked) });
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
        <dt>{asked.for === 'stand with' ? 'The key they have' : 'Their new key'}</dt>
        <dd className="k-address">{request.newKey}</dd>
        <dt>Signed so far</dt>
        <dd>
          {asked.signed.length} of {asked.need}
        </dd>
        <dt>Good until</dt>
        <dd>{at(request.until * 1000)}</dd>
      </dl>
      {isPast && asked.me !== 'signed' ? (
        <p className="y-say">What you signed was stopped, so it no longer counts. Sign again only if your friend calls you.</p>
      ) : said && asked.me !== 'signed' ? (
        <Heard of={said} />
      ) : null}
      {asked.over ? (
        <p className="y-say">{asked.over === 'too late' ? 'This ran out. Your friend can ask again.' : 'This was answered already.'}</p>
      ) : asked.me === 'signed' ? (
        // The outcome also says whether they hear what becomes of it.
        <>
          {said?.result === 'done' ? <Heard of={said} /> : <p className="y-done">You signed. Your friend sees it now.</p>}
          <p className="y-say">{ONLY_OPEN_FRIEND}</p>
        </>
      ) : asked.me === 'no wallet' ? (
        <p className="y-say">Open the wallet your friend named you with. It signs, and nothing leaves it.</p>
      ) : asked.me === 'not one' ? (
        <p className="y-wrong">The wallet that is open here isn’t one your friend named. Open the other one, or tell them.</p>
      ) : heard === what ? (
        <Hold off={busy} thumb={phone} go={() => void sign()}>
          Hold to give your word
        </Hold>
      ) : (
        <Press press={() => hear(what)}>I heard them read the same letters</Press>
      )}
    </div>
  );
}
