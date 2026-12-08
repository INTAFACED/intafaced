import { Button, ButtonLink } from '@intafaced/ui/lit';
import { useWallet } from '../../../features/protocol';
import { usePublicStep } from '../../../features/trade/venue/public-reads';
import { uiCopy } from '../../../shared/ui-copy';
import { deskCopy } from './desk-copy';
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
 * Signed out, a panel that needs an account says why, and its one key reads "Sign in to trade": a link to sign-in, which
 * App opens as the sign-in sheet over this desk (J-cex-spot-01 #1), never another page.
 */
export function SignInStep({ why, testId }: { why: string; testId: string }) {
  const { t } = deskCopy.useCopy();
  return (
    <div className="lt-stack" data-testid={testId} data-step="sign-in">
      <p className="lt-hint">{why}</p>
      <ButtonLink tone="primary" href="/login">
        {t('Sign in to trade')}
      </ButtonLink>
    </div>
  );
}

/**
 * The one thing this person does next before they can trade: sign in, verify, then a wallet. Null once they
 * can trade: the trading session is asked for at the first order, never before.
 */
export function NextStep({ owner }: { owner: string | null }) {
  const ui = uiCopy.useCopy().t;
  const step = usePublicStep();
  const desk = deskCopy.useCopy().t;
  const problem = useWallet().problem;
  if (step === 'sign-in') return <SignInStep why={desk('Sign in body')} testId="venue-next-step" />;
  if (step === 'verify')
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
  return null;
}
