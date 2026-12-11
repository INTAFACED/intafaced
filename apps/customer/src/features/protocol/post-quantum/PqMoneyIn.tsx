import { useMemo, useState } from 'react';
import { Button, Field } from '@intafaced/ui/lit';
import type { Refusal } from '@intafaced/ui/lit/templates';
import type { ProtocolPqAccount } from '@intafaced/contracts/protocol-pq-account';
import type { VenueArrivals } from '@intafaced/contracts/protocol-venue-account';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { useResource } from '../../../shared/resource';
import { createEmbeddedWalletApi } from '../embedded-wallet/embedded-wallet-api';
import { clientRefusal } from '../embedded-wallet/use-embedded-wallet';
import { embeddedWalletCopy } from '../embedded-wallet/embedded-wallet-copy';
import { embeddedWalletClient } from '../embedded-wallet/provider-client';
import { createTradingSessionApi } from '../embedded-wallet/trading-session';
import { matchesOwnerActionTypedData } from '../embedded-wallet/TradingSession';
import { canonicalAmount, outcomeUnknown, plainDecimal } from '../venue-wallet/venue-account-api';
import { createPqMoneyApi } from './post-quantum-api';
import { forgetPqSendKey, holdPqSendKey } from './pq-send-key';
import { postQuantumCopy } from './post-quantum-copy';

type T = ReturnType<typeof postQuantumCopy.useCopy>['t'];
type Failed = Extract<ApiResult<unknown>, { ok: false }>;
type Arrival = VenueArrivals['value'][number];

/** The asset a send moves: the venue's USDC. */
const ASSET = 'USDC';

/**
 * J-wallet-27 #3 in the post-quantum room: moving money from the person's own wallet's venue account into their
 * post-quantum account, which the venue keeps as an account of its own. Their own wallet signs it after their passkey;
 * the app checks before it asks that the signed send goes to this account, for this amount, and svc-trade sends only to
 * the person's own post-quantum account. Every figure is the venue's: the account's balance, and each credit into it, the
 * one that opened it with the venue's one-time fee. INTAFACED holds, moves and signs nothing.
 */
export function PqMoneyIn(props: {
  api: ApiClient;
  userId: string;
  account: ProtocolPqAccount;
  /** Goes up each time money left the account (J-wallet-27 #6), so the balance is read from the venue again. */
  moved?: number;
  onRefusal: (r: Refusal | null) => void;
}) {
  const { api, userId, account, moved = 0, onRefusal } = props;
  const { t } = postQuantumCopy.useCopy();
  const walletCopy = embeddedWalletCopy.useCopy();
  const money = useMemo(() => createPqMoneyApi(api), [api]);
  const venue = useMemo(() => createTradingSessionApi(api), [api]);
  const wallets = useMemo(() => createEmbeddedWalletApi(api), [api]);
  const [epoch, setEpoch] = useState(0);
  const door = useResource((signal) => venue.door(signal), `pq-door:${userId}`);
  const ready = door.resource.status === 'ready' && door.resource.data.enabled && door.resource.data.available ? door.resource.data : null;
  const balance = useResource(
    (signal) => (ready ? money.balances(account.address, signal) : Promise.resolve({ ok: true as const, data: null })),
    `pq-balance:${account.address}:${ready ? 'on' : 'off'}:${epoch}:${moved}`,
  );
  const arrivals = useResource(
    (signal) => (ready ? money.arrivals(account.address, signal) : Promise.resolve({ ok: true as const, data: null })),
    `pq-arrivals:${account.address}:${ready ? 'on' : 'off'}:${epoch}`,
  );
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const mark = (figure: string) => (ready?.test ? `TEST ${plainDecimal(figure)} ${ASSET}` : `${plainDecimal(figure)} ${ASSET}`);
  const said = (title: string, body: string, code?: string): Refusal => ({
    variant: 'refused',
    title,
    body,
    ...(code ? { reference: code } : {}),
  });
  const refused = (failure: Failed) =>
    onRefusal(
      failure.code === 'trade.venue_send_not_own'
        ? said(t('notOwnTitle'), t('notOwnBody'), failure.code)
        : said(t('sendTitle'), failure.message && failure.code?.startsWith('trade.') ? failure.message : t('otherBody'), failure.code),
    );

  async function moveIn() {
    const value = canonicalAmount(amount);
    if (!ready || value === null || !/[1-9]/.test(value)) return onRefusal(said(t('amountTitle'), t('amountBody')));
    const wallet = await wallets.status();
    if (!wallet.ok) return onRefusal(clientRefusal('down', null, walletCopy.t));
    const own = wallet.data.wallet;
    const client = embeddedWalletClient(wallet.data.provider, own);
    if (!own || !client) return onRefusal(said(t('noWalletTitle'), t('noWalletBody')));
    const owner = own.address.toLowerCase();
    const destination = account.address.toLowerCase();
    const sendKey = holdPqSendKey(owner, destination, Date.now());
    if (!sendKey) return onRefusal(said(t('keyUnkeptTitle'), t('keyUnkeptBody')));
    const forget = () => forgetPqSendKey(owner, destination, sendKey);
    const prepared = await venue.prepare({
      owner,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'usd_send', destination, asset: ASSET, amount: value, sendKey },
    });
    if (!prepared.ok) {
      if (!outcomeUnknown(prepared.reason)) forget();
      return refused(prepared);
    }
    let signature = { digest: prepared.data.prepared.digest, signature: '0x', signedBy: owner };
    if (!prepared.data.signed) {
      const expected = { kind: 'usd_send', destination: account.address, amount: value } as const;
      if (!matchesOwnerActionTypedData(prepared.data.prepared.typedData, expected, { owner, venueId: ready.venue.id, test: ready.test })) {
        forget();
        return onRefusal(said(t('mismatchTitle'), t('mismatchBody')));
      }
      const signed = await client.signTypedData(own.providerWalletId, prepared.data.prepared.typedData);
      if (!signed.ok) return onRefusal(clientRefusal(signed.failure, wallet.data.provider, walletCopy.t, signed.nothingSent));
      signature = { digest: prepared.data.prepared.digest, signature: signed.data.signature, signedBy: signed.data.address.toLowerCase() };
    }
    const submitted = await venue.submit(prepared.data.actionKey, signature);
    if (!submitted.ok) {
      if (!outcomeUnknown(submitted.reason)) forget();
      return refused(submitted);
    }
    const outcome = submitted.data.outcome;
    if (!outcome.definite) return onRefusal(said(t('sendUnknownTitle'), t('sendUnknownBody')));
    forget();
    if (!outcome.accepted) return onRefusal(said(t('sendTitle'), outcome.refusal.detail, outcome.refusal.code));
    setAmount('');
    setEpoch((n) => n + 1);
  }

  async function once() {
    setBusy(true);
    onRefusal(null);
    await moveIn().catch(() => onRefusal({ variant: 'unreachable', title: t('sendTitle'), body: t('otherBody') }));
    setBusy(false);
  }

  const held = balance.resource.status === 'ready' ? balance.resource.data : null;
  const usdc = held?.value.find((b) => b.asset === ASSET || b.asset === `${ASSET}-PERP`) ?? null;
  const credits = arrivals.resource.status === 'ready' ? (arrivals.resource.data?.value ?? []) : [];
  return (
    <section data-pq-money aria-label={t('moneyTitle')}>
      <h2>{t('moneyTitle')}</h2>
      {ready ? (
        <>
          <dl className="lt-kv">
            <div>
              <dt>{t('balance')}</dt>
              <dd data-pq-balance>{balance.resource.status === 'failed' ? t('balanceUnread') : held ? mark(usdc?.total ?? '0') : '…'}</dd>
            </div>
          </dl>
          {credits.length > 0 ? <Arrivals credits={credits} mark={mark} t={t} /> : null}
          <Field label={t('amount')} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <Button tone="primary" aria-busy={busy || undefined} disabled={busy} onClick={() => void once()}>
            {busy ? t('moving') : t('moveIn')}
          </Button>
        </>
      ) : (
        <p data-pq-door="off">{door.resource.status === 'loading' ? '…' : t('doorOff')}</p>
      )}
    </section>
  );
}

/** Each credit into the account as the venue records it, newest first; the one that opened it names the venue's fee. */
function Arrivals({ credits, mark, t }: { credits: readonly Arrival[]; mark: (figure: string) => string; t: T }) {
  return (
    <>
      <h3>{t('arrivalsTitle')}</h3>
      <ul data-pq-arrivals>
        {[...credits].reverse().map((credit) => (
          <li key={credit.arrivalId} data-pq-arrival={credit.kind}>
            <dl className="lt-kv">
              <div>
                <dt>{t('arrived')}</dt>
                <dd data-pq-arrived>{mark(credit.amount)}</dd>
              </div>
              {credit.accountFee ? (
                <div>
                  <dt>{t('accountFee')}</dt>
                  <dd data-pq-account-fee>{mark(credit.accountFee)}</dd>
                </div>
              ) : null}
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}
