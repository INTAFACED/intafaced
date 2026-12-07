import { useState } from 'react';
import { Button, Field, Select } from '@intafaced/ui/lit';
import { Dialog } from '@intafaced/ui/lit/templates';
import { useApi, useSession } from '../../../features/session/session';
import { venueApi } from '../../../features/trade/venue-api';
import { createVenueWalletApi } from '../../../features/protocol/venue-wallet/venue-wallet-api';
import { createRoomApi, type SignalWebhook } from './api';
import { roomCopy } from './copy';
import { Badge, EmptyState, Page, PageSection, Table, type TableColumn } from './kit';
import { useLive } from './live';
import { Freshness, InfoNote, RefusalNote } from './parts';
import { roomRefusal } from './refusals';

/**
 * Chart alert webhooks (CB-bots-api-signal-01, J-copy-bots-otc-20): a webhook per venue market and venue account that
 * turns a chart alert into an order prepared on the venue, for the person's own wallet to sign and send (svc-trade's
 * user-venue door; INTAFACED holds no key that can sign). The token is shown once, when the webhook is made; afterwards
 * only its first six characters. The account is prefilled with the person's live connected wallet, when there is one.
 */
/** The address a chart alert posts to: this site's origin and the webhook's path. Data, not words. */
const webhookAddress = (origin: string, path: string) => origin + path;
/** The first characters of a token, shown so a person can tell their webhooks apart. Data, not words. */
const tokenShown = (prefix: string) => prefix + '…';

export function WebhooksRoom() {
  const { t } = roomCopy.useCopy();
  const transport = useApi();
  // The session itself, not the context (always present): null until the boot refresh brings a token.
  const { session } = useSession();
  const api = createRoomApi(transport);
  const venue = venueApi(transport);
  const wallets = createVenueWalletApi(transport);
  const hooks = useLive((signal) => api.webhooks(signal), `signal-webhooks:${session ? 'in' : 'out'}`, 30_000);
  const markets = useLive((signal) => venue.markets(signal), 'signal-venue-markets', 300_000);
  const connected = useLive((signal) => wallets.status(signal), `signal-venue-wallets:${session ? 'in' : 'out'}`, 300_000);
  const [open, setOpen] = useState(false);
  const [symbol, setSymbol] = useState('');
  const [owner, setOwner] = useState('');
  // One request key per opened form: a retried Create after a lost answer names the same webhook, never a second.
  const [requestKey, setRequestKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<SignalWebhook | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const spot = (markets.data?.value ?? []).filter((m) => m.kind === 'spot');
  const liveWallet = (connected.data?.connections ?? []).find((c) => c.status === 'live')?.address ?? '';
  const account = owner || liveWallet;
  const origin = typeof window === 'undefined' ? '' : window.location.origin;

  async function create() {
    setBusy(true);
    setRefused(null);
    const out = await api.createWebhook({ symbol, venueOwner: account, clientRequestId: requestKey });
    setBusy(false);
    if (!out.ok) {
      setRefused(roomRefusal(out).title);
      return;
    }
    setMade(out.data);
    setOpen(false);
    hooks.reload();
  }

  const columns: TableColumn<SignalWebhook>[] = [
    { id: 'market', header: t('Market'), value: (w) => w.symbol },
    { id: 'account', header: t('Venue account'), cell: (w) => <code className="cb-wrap">{w.venueOwner}</code> },
    { id: 'url', header: t('Address'), cell: (w) => <code className="cb-wrap">{webhookAddress(origin, w.path)}</code> },
    { id: 'token', header: t('Token'), cell: (w) => <code>{tokenShown(w.tokenPrefix)}</code> },
    {
      id: 'state',
      header: t('State'),
      cell: (w) => (
        <Badge tone={w.state === 'active' ? 'lime' : 'warn'}>
          {w.state === 'active' ? t('Active') : w.state === 'paused' ? t('Paused') : t('Ended')}
        </Badge>
      ),
    },
  ];

  return (
    <Page
      title={t('Chart alert webhooks')}
      description={t('Turn a chart alert into an order on one venue market, ready for your wallet to sign.')}
    >
      <PageSection title={t('Your webhooks')} headingLevel={2} actions={<Freshness live={hooks} staleAfterMs={90_000} />}>
        {!session ? (
          <EmptyState variant="refused" title={t('You are signed out')} reason={t('Sign in to make a webhook.')} />
        ) : (
          <>
            <div className="lt-actions">
              <Button
                tone="primary"
                onClick={() => {
                  setRequestKey(`wh-${crypto.randomUUID()}`);
                  setOpen(true);
                }}
              >
                {t('New webhook')}
              </Button>
            </div>
            {made?.token ? (
              <InfoNote>
                <span style={{ display: 'block' }}>{t('Copy these now. The token is shown only this once.')}</span>
                <span style={{ display: 'block' }}>
                  {t('Address')}: <code data-testid="webhook-url">{webhookAddress(origin, made.path)}</code>
                </span>
                <span style={{ display: 'block' }}>
                  {t('Token')}: <code data-testid="webhook-token">{made.token}</code>
                </span>
              </InfoNote>
            ) : null}
            <Table
              label={t('Webhooks')}
              columns={columns}
              rows={hooks.data ?? []}
              getRowId={(w) => w.webhookId}
              status={hooks.status === 'loading' ? 'loading' : hooks.status === 'error' ? 'error' : 'ready'}
              onRetry={hooks.reload}
              errorState={hooks.failure ? <RefusalNote failure={hooks.failure} retry={hooks.reload} /> : undefined}
              emptyState={<EmptyState title={t('You have no webhooks')} reason={t('Make one for the market your alert watches.')} />}
              scroll
            />
            <InfoNote>
              {t(
                'An alert sends JSON with your token, an alert id, the time it fired, a side (buy or sell), an amount and the worst price you accept.',
              )}
            </InfoNote>
            <InfoNote>
              {t(
                'Each alert prepares one order on the venue. Nothing is sent until your wallet signs it: INTAFACED holds no key that can sign for you.',
              )}
            </InfoNote>
          </>
        )}
      </PageSection>
      {open ? (
        <Dialog title={t('New webhook')} closeLabel={t('Close')} onClose={() => setOpen(false)}>
          <p className="lt-hint">{t('Each webhook prepares orders on one venue market, for your venue account.')}</p>
          <Select
            label={t('Market')}
            value={symbol}
            onChange={setSymbol}
            options={[{ value: '', label: t('Choose a market') }, ...spot.map((m) => ({ value: m.symbol, label: m.symbol }))]}
          />
          <Field
            label={t('Venue account')}
            hint={t('The wallet address that signs your venue orders.')}
            required
            value={account}
            onChange={(event) => setOwner(event.target.value)}
            maxLength={64}
            autoComplete="off"
          />
          {refused ? <p role="alert">{refused}</p> : null}
          <div className="lt-toolbar">
            <Button tone="primary" disabled={!symbol || !account || busy} onClick={() => void create()}>
              {t('Create webhook')}
            </Button>
          </div>
        </Dialog>
      ) : null}
    </Page>
  );
}
