/** What a person takes with them as a file: a list, a month, a year. */
import { useEffect, useState, type JSX } from 'react';
import type { Refused } from '../../plug.ts';
import type { ActivityAsk } from '../../plug/money.ts';
import { usePlug } from './kit.tsx';

/** Puts a file of theirs on their computer or phone, and says how that went. */
export async function keep(
  ask: Promise<{ name: string; type: string; text: string | Blob } | Refused>,
  say: (words: string) => void,
): Promise<void> {
  const f = await ask.catch(() => null);
  if (!f || 'refused' in f) {
    say(f && 'refused' in f ? f.words : 'It didn’t work. Try again.');
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([f.text], { type: f.type }));
  a.download = f.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  say('Saved');
}
/** The lines that stand here as a file, with all that wasn't read yet. */
export function SaveList({ ask, className }: { ask: ActivityAsk; className: string }): JSX.Element {
  const plug = usePlug(),
    [said, tell] = useState('');
  useEffect(() => tell(''), [ask]);
  return (
    <button type="button" className={className} onClick={() => void keep(plug.money!.file({ activity: ask }), tell)}>
      {said || 'Save this list as a file'}
    </button>
  );
}
