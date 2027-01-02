/** The receipt as a file. Our service makes it, and whoever paid and whoever was paid save the same one. */
import { useState, type JSX } from 'react';
import type { Refused } from '../../plug.ts';
import { useSpeech } from '../../speech/speech.ts';

export type ReceiptPdf = { readonly name: string; readonly pdf: string };
/** Our till app for Android (`apps/mobile/tap`), whose window can't save a file by itself. It takes a receipt, a line with its name first, and nothing else. */
interface Keeper {
  postMessage(receipt: string): void;
  onmessage: ((said: { readonly data: unknown }) => void) | null;
}
const inApp = () => globalThis as { readonly intafacedReceipt?: Keeper; readonly intafacedTill?: object };
type Saved = 'by the browser' | 'in Downloads' | 'not' | 'never here';
function save(file: ReceiptPdf): Saved | Promise<Saved> {
  const { intafacedReceipt: keeper, intafacedTill } = inApp();
  if (keeper)
    return new Promise((end) => {
      keeper.onmessage = ({ data }) => end(data === 'saved' ? 'in Downloads' : 'not');
      keeper.postMessage(`${file.name}\n${file.pdf}`);
    });
  // The app as it was before it could.
  if (intafacedTill) return 'never here';
  download(file);
  return 'by the browser';
}
function download({ name, pdf }: ReceiptPdf): void {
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
    [bad, tell] = useState<string | null>(null),
    [kept, keep] = useState(false);
  return (
    <>
      <button
        type="button"
        className={className}
        disabled={busy}
        onClick={async () => {
          wait(true);
          tell(null);
          keep(false);
          const is = await get().catch(() => null),
            saved = is !== null && 'done' in is ? await save(is.done) : null;
          wait(false);
          if (is === null) tell(say('The receipt can’t be read right now. Try again in a moment.'));
          else if ('refused' in is) tell(no(is.refused, is.words));
          else if (saved === 'not') tell(say('The receipt couldn’t be saved on this phone. Try again.'));
          else if (saved === 'never here') tell(say('This app can’t save files. Open INTAFACED in your browser to save the receipt.'));
          else keep(saved === 'in Downloads');
        }}
      >
        {say('Save receipt (PDF)')}
      </button>
      {bad === null ? null : <p role="alert">{bad}</p>}
      {kept ? <p role="status">{say('Saved in Downloads.')}</p> : null}
    </>
  );
}
