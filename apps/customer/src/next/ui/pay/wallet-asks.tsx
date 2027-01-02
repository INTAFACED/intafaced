/** What the wallet they brought needs from them before it pays, right where they pay: a yes in the wallet itself, or to be connected again. */
import { useEffect, type JSX } from 'react';
import { useSpeech } from '../../speech/speech.ts';
import { useKnown, usePlug } from '../columns/kit.tsx';
import { useShut } from '../columns/shut.tsx';
import { cutWords } from '../../base/brought.ts';
import './wallet-asks.css';

/** What the button says meanwhile: nothing is on its way before the wallet has said yes. */
export const ASKED = 'Not sent yet';
/** Whether it is asked right now. The room that asks calls this, and whoever leaves it takes the press back. */
export const useAsking = (): boolean => {
  const { pay } = usePlug(),
    now = useKnown(pay?.asking);
  useEffect(() => () => pay?.leaveAsked?.(), [pay]);
  return !!now && !now.left;
};
/** From the moment it is asked: a wallet's own window can stand behind this one, and then nothing here seems to happen. */
export function WalletAsking(): JSX.Element | null {
  const now = useKnown(usePlug().pay?.asking),
    { say, heard } = useSpeech();
  return now ? (
    <p className="wallet-asks" role="status">
      {now.left
        ? say('{wallet} still shows a question you went back from. A yes to it now does nothing.', { wallet: now.name })
        : now.older
          ? say('{wallet} still shows an older question. Reject that one, then confirm this.', { wallet: now.name })
          : heard(cutWords(now.name, true))}
    </p>
  ) : null;
}
/** Where somebody lands who went back from it: the question still stands in that wallet, and here is nothing else of it. */
export const WalletLeft = (): JSX.Element | null => (useKnown(usePlug().pay?.asking)?.left ? <WalletAsking /> : null);
/** Takes the question back without leaving the page. Nothing where only a no in that wallet ends it. */
export function WalletCancel(): JSX.Element | null {
  const { pay } = usePlug(),
    now = useKnown(pay?.asking),
    { say } = useSpeech();
  return now && !now.left && !now.stays && pay?.leaveAsked ? (
    <button type="button" className="press quiet" onClick={() => pay.leaveAsked!()}>
      {say('Cancel')}
    </button>
  ) : null;
}
/** It isn't connected any more, so it takes the place of the button that pays. Once it is open again, or the one we made is, that button is back. */
export function WalletCut({
  words,
  above = false,
}: {
  words: string;
  /** A room that shows what the wallet has over the form says it there, and not twice (`has`). */ above?: boolean;
}): JSX.Element {
  const shut = useShut(usePlug()),
    { say, heard } = useSpeech();
  return (
    <div className="wallet-cut" role="status">
      <p className={above ? 'has' : undefined}>{heard(words)}</p>
      {shut ? (
        <>
          <button type="button" className="press" onClick={() => void shut.start()}>
            {say('Connect again')}
          </button>
          <button type="button" className="press quiet" onClick={() => void shut.shut.other.start()}>
            {shut.shut.other.ours ? say('Pay from your INTAFACED wallet') : heard(shut.shut.other.words)}
          </button>
        </>
      ) : null}
    </div>
  );
}
