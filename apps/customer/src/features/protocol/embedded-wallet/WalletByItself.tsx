import { Skel } from '@intafaced/ui/app';
import { NOT_SENT } from '../../../shared/api';
import { unheard, useAskAgain } from '../../../shared/ask-again';
import { useWhenSet } from '../../../shared/outside';
import { useEmbeddedWallet } from './use-embedded-wallet';

/**
 * Makes and connects a person's wallet without a question, where its provider asks no passkey. A wallet that does ask one is left as it is:
 * the desk asks for it when it is needed. `onAsk`: no wallet came of it, so the ordinary card says what is wrong.
 */
export function WalletByItself({ onDone, onAsk }: { onDone: () => void; onAsk: () => void }) {
  const made = useEmbeddedWallet();
  const { resource } = made.status;
  const unread = resource.status === 'failed' && unheard(resource.failure);
  const unanswered = unread || made.refusal?.variant === 'unreachable' || made.refusal?.reference === NOT_SENT;
  const retry = useAskAgain(() => {
    made.setRefusal(null);
    if (unread) made.status.reload();
  });
  const reading = made.busy || resource.status === 'loading' || !made.connectionsRead;
  const byItself = made.provider?.noPasskey === true && made.refusal === null && !made.live;
  const next =
    reading || retry.waits ? null : unanswered ? 'again' : byItself ? (made.wallet ? 'connect' : 'create') : made.wallet ? 'done' : 'ask';
  useWhenSet(next, (step) => {
    if (step === 'again') {
      if (!retry.missed()) (made.wallet ? onDone : onAsk)();
    } else if (step === 'create') void made.create();
    else if (step === 'connect') void made.connect();
    else if (step === 'done') onDone();
    else onAsk();
  });
  return <Skel rows={2} />;
}
