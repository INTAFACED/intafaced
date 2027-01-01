/**
 * The bill on the screen, held out to a customer's phone. Our till app for Android (`apps/mobile/tap`) puts `intafacedTill` into our own pages and nobody
 * else's. It hears which bill stands here and gives its link to whichever phone is held to it: the same link as in the code, and nothing else.
 */
import { useEffect, useState, type JSX } from 'react';
import { useSpeech } from '../../../speech/speech.ts';
import { Code } from './ticket.tsx';

interface TillPhone {
  /** The link of the bill that stands here, or nothing. */
  postMessage(link: string): void;
  onmessage: ((said: { readonly data: unknown }) => void) | null;
}
const here = (): TillPhone | undefined => (globalThis as { intafacedTill?: TillPhone }).intafacedTill;

/** `ready` to be tapped, `read`: a phone has it, `off`: NFC is switched off. Null: this phone has none, or this is no till app. */
type Tap = 'ready' | 'read' | 'off' | null;
function useTap(link: string): Tap {
  const [now, set] = useState<Tap>(null);
  useEffect(() => {
    const phone = here();
    if (!phone) return;
    phone.onmessage = ({ data }) => set(data === 'ready' || data === 'read' || data === 'off' ? data : null);
    phone.postMessage(link);
    return () => {
      phone.onmessage = null;
      phone.postMessage('');
      set(null);
    };
  }, [link]);
  return now;
}

export function HeldOut({ url }: { url: string }): JSX.Element {
  const { say } = useSpeech(),
    tap = useTap(url);
  return (
    <>
      {/* Above the code, which alone fills a small phone. */}
      {tap === null ? null : (
        <p role="status">
          {say(
            tap === 'ready'
              ? 'Hold their phone to the back of this one, or let them scan.'
              : tap === 'read'
                ? 'Their phone has the bill.'
                : 'NFC is off on this phone. Let them scan, or switch it on in its settings.',
          )}
        </p>
      )}
      <Code url={url} />
    </>
  );
}
