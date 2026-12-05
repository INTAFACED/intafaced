import { Button, ButtonLink } from '@intafaced/ui/lit';
import { useWallet } from '../../../features/protocol';
import { useUnverified } from '../../../features/trade/venue/public-reads';
import { uiCopy } from '../../../shared/ui-copy';
import { ticketPreviewCopy } from './ticket-preview-copy';

/** The key that puts a wallet on the venue's network: switch it, connect it, or make one. */
export function WalletStep({ testId }: { testId: string }) {
  const { t } = ticketPreviewCopy.useCopy();
  const wallet = useWallet();
  const first = wallet.wallets[0];
  if (wallet.status === 'connected' && wallet.guard !== null && !wallet.guard.ok)
    return (
      <Button tone="primary" data-testid={testId} onClick={() => void wallet.switchNetwork()}>
        {t('Switch go')}
      </Button>
    );
  if (first)
    return (
      <Button tone="primary" data-testid={testId} disabled={wallet.status === 'connecting'} onClick={() => void wallet.connect(first)}>
        {t('Connect go', { name: first.info.name })}
      </Button>
    );
  return (
    <ButtonLink tone="primary" href="/wallet/embedded" data-testid={testId}>
      {t('Make wallet go')}
    </ButtonLink>
  );
}

/**
 * The one thing this person does next before they can trade: verify, then a wallet, then a trading session, which
 * `startTrading` brings up on the ticket. Null once they can trade.
 */
export function NextStep({ owner, startTrading }: { owner: string | null; startTrading: (() => void) | null }) {
  const { t } = ticketPreviewCopy.useCopy();
  const ui = uiCopy.useCopy().t;
  const unverified = useUnverified();
  const problem = useWallet().problem;
  if (unverified)
    return (
      <div className="lt-stack" data-testid="venue-next-step" data-step="verify">
        <p className="lt-hint">{ui('verifyFirst')}</p>
        <ButtonLink tone="primary" href="/verification">
          {ui('verifyNow')}
        </ButtonLink>
      </div>
    );
  if (!owner)
    return (
      <div className="lt-stack" data-testid="venue-next-step" data-step="wallet">
        <WalletStep testId="venue-next-step-wallet" />
        {problem ? <p className="lt-refusal">{problem}</p> : null}
      </div>
    );
  if (!startTrading) return null;
  return (
    <div className="lt-stack" data-testid="venue-next-step" data-step="session">
      <Button tone="primary" onClick={startTrading}>
        {t('Start trading')}
      </Button>
    </div>
  );
}
