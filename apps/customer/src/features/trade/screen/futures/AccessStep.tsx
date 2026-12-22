import { Button, ButtonLink } from '@intafaced/ui/lit';
import { usePublicStep } from '../../venue/public-reads';
import { uiCopy } from '../../../../shared/ui-copy';
import type { VenueUp } from '../../venue-api';
import { useWallet } from '../../../protocol';
import { accessCopy } from './access-copy';
import { deskCopy } from './desk-copy';
import { SignInLink } from './NextStep';
import { ticketPreviewCopy } from './ticket-preview-copy';
import { spotVenueCopy } from '../desk/venue-copy';
import '../perps/access.css';

function WalletKeys() {
  const { t } = accessCopy.useCopy();
  const p = ticketPreviewCopy.useCopy().t;
  const wallet = useWallet();
  if (wallet.status === 'connected')
    return (
      <Button tone="primary" data-testid="venue-ticket-preview-go" onClick={() => void wallet.switchNetwork()}>
        {p('Switch go')}
      </Button>
    );
  if (wallet.wallets.length === 0)
    return (
      <ButtonLink tone="primary" href="/wallet/embedded" data-testid="venue-ticket-preview-go">
        {p('Make wallet go')}
      </ButtonLink>
    );
  return wallet.wallets.map((entry, at) => (
    <Button
      key={entry.info.uuid}
      tone={at === 0 ? 'primary' : 'secondary'}
      data-testid={at === 0 ? 'venue-ticket-preview-go' : undefined}
      disabled={wallet.status === 'connecting'}
      onClick={() => void wallet.connect(entry)}
    >
      {t('Connect wallet', { name: entry.info.name })}
    </Button>
  ));
}

export function useMissingStep(): string {
  const network = accessCopy.useCopy().t;
  const ui = uiCopy.useCopy().t;
  const desk = deskCopy.useCopy().t;
  const connect = spotVenueCopy.useCopy().t;
  const step = usePublicStep();
  const wallet = useWallet();
  if (step === 'sign-in') return desk('Sign in to trade');
  if (step === 'verify') return ui('verifyFirst');
  return wallet.status === 'connected' ? network('Network why') : connect('Connect to trade');
}

export const focusMissingStep = (ticket: Element | null) =>
  ticket
    ?.querySelector<HTMLElement>('[data-testid="venue-ticket-step"] :is(a[href], button:not([disabled]))')
    ?.focus({ preventScroll: true });

export function AccessStep({ status }: { status: VenueUp }) {
  const { t } = accessCopy.useCopy();
  const ui = uiCopy.useCopy().t;
  const desk = deskCopy.useCopy().t;
  const step = usePublicStep();
  const wallet = useWallet();
  const kind = step ?? 'wallet';
  const why =
    kind === 'sign-in'
      ? t('Sign in why')
      : kind === 'verify'
        ? ui('verifyFirst')
        : wallet.status === 'connected'
          ? t('Network why')
          : wallet.wallets.length === 0
            ? t('Make wallet why')
            : t(status.tradesSignedBy === 'session_key' ? 'Connect why session' : 'Connect why wallet');
  return (
    <div className="lt-stack-tight" data-testid="venue-ticket-step" data-step={kind}>
      {kind === 'sign-in' ? (
        <SignInLink>{desk('Sign in to trade')}</SignInLink>
      ) : kind === 'verify' ? (
        <ButtonLink tone="primary" href="/verification">
          {ui('verifyNow')}
        </ButtonLink>
      ) : (
        <WalletKeys />
      )}
      <p className="lt-hint">{why}</p>
      {kind === 'wallet' && wallet.problem ? (
        <p className="lt-refusal" role="alert">
          {wallet.problem}
        </p>
      ) : null}
    </div>
  );
}
