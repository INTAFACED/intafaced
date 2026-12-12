import { useMemo, useState, type ReactNode } from 'react';
import { Lines, Panel, PLine, Skel, TextField } from '@intafaced/ui/app';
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
import { Addr, PressKey, Unread, UsdcFigure } from './pq-parts';

type T = ReturnType<typeof postQuantumCopy.useCopy>['t'];
type Failed = Extract<ApiResult<unknown>, { ok: false }>;
type Arrival = VenueArrivals['value'][number];

const ASSET = 'USDC';

export function PqMoneyIn(props: {
  api: ApiClient;
  userId: string;
  account: ProtocolPqAccount;
  moved?: number;
  word?: ReactNode;
  onRefusal: (r: Refusal | null) => void;
}) {
  const { api, userId, account, moved = 0, word, onRefusal } = props;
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
    <div data-pq-money>
      <Panel title={t('accountTitle')} action={word}>
        {ready ? (
          balance.resource.status === 'failed' ? (
            <div data-pq-balance>
              <Unread name={t('balanceUnread')} onRetry={balance.reload} />
            </div>
          ) : held ? (
            <>
              <UsdcFigure figure={plainDecimal(usdc?.total ?? '0')} test={ready.test} marks={{ 'data-pq-balance': true }} />
              <PLine>{t('balance')}</PLine>
            </>
          ) : (
            <Skel rows={1} label={t('reading')} />
          )
        ) : door.resource.status === 'loading' ? (
          <Skel rows={1} label={t('reading')} />
        ) : door.resource.status === 'failed' ? (
          <Unread name={t('doorUnread')} onRetry={door.reload} />
        ) : (
          <p className="app-pline" data-pq-door="off">
            {t('doorOff')}
          </p>
        )}
        <p className="app-pline">
          {t('address')}: <Addr marks={{ 'data-pq-address': true }}>{account.address}</Addr>
        </p>
        <PLine>{t('test')}</PLine>
        {ready ? (
          <div className="app-optrow">
            <TextField
              label={t('amount')}
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <div>
              <PressKey lime off={busy} busy={busy} onPress={() => void once()}>
                {busy ? t('moving') : t('moveIn')}
              </PressKey>
            </div>
          </div>
        ) : null}
        {arrivals.resource.status === 'failed' && arrivals.resource.failure.code !== 'trade.venue.not_offered' ? (
          <Unread name={t('arrivalsUnread')} onRetry={arrivals.reload} />
        ) : null}
        {credits.length > 0 ? <Arrivals credits={credits} mark={mark} t={t} /> : null}
      </Panel>
    </div>
  );
}

function Arrivals({ credits, mark, t }: { credits: readonly Arrival[]; mark: (figure: string) => string; t: T }) {
  return (
    <div className="app-optrow">
      <h3 className="app-label app-t2">{t('arrivalsTitle')}</h3>
      <ul className="app-rows app-box" data-pq-arrivals>
        {[...credits].reverse().map((credit) => (
          <li key={credit.arrivalId} data-pq-arrival={credit.kind}>
            <Lines
              lines={[
                {
                  label: t('arrived'),
                  value: (
                    <span className="app-amt" data-pq-arrived>
                      {mark(credit.amount)}
                    </span>
                  ),
                },
                ...(credit.accountFee
                  ? [
                      {
                        label: t('accountFee'),
                        value: (
                          <span className="app-amt" data-pq-account-fee>
                            {mark(credit.accountFee)}
                          </span>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
