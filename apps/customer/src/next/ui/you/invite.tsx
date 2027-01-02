/** The link somebody sends to a friend, and how many came by it. */
import { useState, type JSX } from 'react';
import { useKnown, usePlug } from '../columns/kit.tsx';
import { Why } from '../columns/state.tsx';
import { Press } from './bits.tsx';

export function Invite({ phone }: { phone: boolean }): JSX.Element {
  const p = usePlug().person,
    mine = useKnown(p?.inviting),
    [busy, wait] = useState(false),
    [said, say] = useState(''),
    [wrong, tell] = useState('');
  if (!p || !mine) return <Why what="Your link" of={[p?.inviting]} />;
  const { link, joined } = mine,
    make = async (): Promise<void> => {
      wait(true);
      tell('');
      const answer = await p.do({ do: 'make my link' });
      wait(false);
      if (answer.result !== 'done' && 'words' in answer) tell(answer.words);
    },
    copy = (): void => {
      if (!link) return;
      void navigator.clipboard.writeText(link).then(
        () => say('Copied'),
        () => say('Copy it by hand'),
      );
    },
    shares = phone && typeof navigator.share === 'function';
  return (
    <div className="y-form">
      <p className="y-lead">Your friend opens an account of their own with this link. It pays neither of you a reward.</p>
      {link ? (
        <>
          <code className="y-key">{link.replace(/^https?:\/\//, '')}</code>
          {shares ? <Press press={() => void navigator.share({ url: link }).catch(() => undefined)}>Send the link</Press> : null}
          <Press quiet={shares} press={copy}>
            {said || 'Copy the link'}
          </Press>
          <p className="y-say" role="status">
            {joined ? `${joined} joined with it. You see how many, never who.` : 'Nobody has joined with it yet.'}
          </p>
        </>
      ) : (
        <Press off={busy} press={() => void make()}>
          {busy ? 'One moment…' : 'Make my link'}
        </Press>
      )}
      {wrong ? (
        <p className="y-wrong" role="alert">
          {wrong}
        </p>
      ) : null}
    </div>
  );
}
