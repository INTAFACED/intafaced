/** The receipt as a file. Our service makes it, and whoever paid and whoever was paid save the same one. */
import { useState, type JSX } from 'react';
import type { Refused } from '../../plug.ts';
import { useSpeech } from '../../speech/speech.ts';

export type ReceiptPdf = { readonly name: string; readonly pdf: string };
function save({ name, pdf }: ReceiptPdf): void {
  const bytes = Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0)),
    a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
export function ReceiptFile({
  get,
  className = 'press quiet',
}: {
  get(): Promise<{ readonly done: ReceiptPdf } | Refused>;
  className?: string;
}): JSX.Element {
  const { say, no } = useSpeech(),
    [busy, wait] = useState(false),
    [bad, tell] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        className={className}
        disabled={busy}
        onClick={async () => {
          wait(true);
          tell(null);
          const is = await get().catch(() => null);
          wait(false);
          if (is === null) tell(say('The receipt can’t be read right now. Try again in a moment.'));
          else if ('done' in is) save(is.done);
          else tell(no(is.refused, is.words));
        }}
      >
        {say('Save receipt (PDF)')}
      </button>
      {bad === null ? null : <p role="alert">{bad}</p>}
    </>
  );
}
