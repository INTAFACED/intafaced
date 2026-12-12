import { useMemo, useState, type ReactNode } from 'react';
import { localeDate } from '@intafaced/i18n/display';
import { Figures, Icon, Key, Panel, PanelKeys, PLine, Sheet, Skel, TextField } from '@intafaced/ui/app';
import type { Refusal } from '@intafaced/ui/lit/templates';
import type { ProtocolPqAccount } from '@intafaced/contracts/protocol-pq-account';
import type { ProtocolPqWithdrawalAddresses } from '@intafaced/contracts/protocol-pq-account';
import { num, UNKNOWN } from '../../../data';
import { dec, str, sub } from '../../../data/decimal';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { useResource } from '../../../shared/resource';
import { createEmbeddedWalletApi } from '../embedded-wallet/embedded-wallet-api';
import { clientRefusal } from '../embedded-wallet/use-embedded-wallet';
import { embeddedWalletCopy } from '../embedded-wallet/embedded-wallet-copy';
import { embeddedWalletClient } from '../embedded-wallet/provider-client';
import { createTradingSessionApi } from '../embedded-wallet/trading-session';
import { matchesOwnerActionTypedData } from '../embedded-wallet/TradingSession';
import { canonicalAmount, outcomeUnknown, plainDecimal } from '../venue-wallet/venue-account-api';
import { venueApi } from '../../trade';
import { createPqMoneyApi } from './post-quantum-api';
import { forgetPqSendKey, holdPqSendKey } from './pq-send-key';
import { liveTradingKey } from './pq-trading-key';
import { postQuantumCopy } from './post-quantum-copy';
import { PressKey, Unread, UsdcFigure, when } from './pq-parts';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

const ASSET = 'USDC';

export function PqMoneyIn(props: {
  api: ApiClient;
  userId: string;
  account: ProtocolPqAccount;
  moved?: number;
  word?: ReactNode;
  limits: ProtocolPqWithdrawalAddresses | null;
  sheetRefusal?: ReactNode;
  onRefusal: (r: Refusal | null) => void;
  onMoved: () => void;
  moving: boolean;
  onMoveIn: () => void;
  onClose: () => void;
  onWithdraw: () => void;
  onTrading: () => void;
}) {
  const {
    api,
    userId,
    account,
    moved = 0,
    word,
    limits,
    sheetRefusal,
    moving,
    onRefusal,
    onMoved,
    onMoveIn,
    onClose,
    onWithdraw,
    onTrading,
  } = props;
  const { t } = postQuantumCopy.useCopy();
  const walletCopy = embeddedWalletCopy.useCopy();
  const money = useMemo(() => createPqMoneyApi(api), [api]);
  const venue = useMemo(() => createTradingSessionApi(api), [api]);
  const reads = useMemo(() => venueApi(api), [api]);
  const wallets = useMemo(() => createEmbeddedWalletApi(api), [api]);
  const [epoch, setEpoch] = useState(0);
  const door = useResource((signal) => venue.door(signal), `pq-door:${userId}`);
  const ready = door.resource.status === 'ready' && door.resource.data.enabled && door.resource.data.available ? door.resource.data : null;
  const balance = useResource(
    (signal) => (ready ? money.balances(account.address, signal) : Promise.resolve({ ok: true as const, data: null })),
    `pq-balance:${account.address}:${ready ? 'on' : 'off'}:${epoch}:${moved}`,
  );
  const agents = useResource(
    (signal) => (ready ? reads.agents(account.address.toLowerCase(), signal) : Promise.resolve({ ok: true as const, data: null })),
    `pq-money-agents:${account.address}:${ready ? 'on' : 'off'}`,
  );
  const arrivals = useResource(
    (signal) => (ready ? money.arrivals(account.address, signal) : Promise.resolve({ ok: true as const, data: null })),
    `pq-arrivals:${account.address}:${ready ? 'on' : 'off'}:${epoch}`,
  );
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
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
    onClose();
    setEpoch((n) => n + 1);
    onMoved();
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
  const opening = credits.find((c) => c.accountFee)?.accountFee ?? null;
  const live = liveTradingKey(userId, account.address.toLowerCase());
  const listed = agents.resource.status === 'ready' ? (agents.resource.data?.value ?? []) : [];
  const ends = listed
    .filter((a) => a.validUntil !== null && (!live || a.address.toLowerCase() === live.address))
    .map((a) => Date.parse(a.validUntil ?? ''))
    .filter((ms) => Number.isFinite(ms));
  const keyEnds = ends.length > 0 ? new Date(Math.max(...ends)) : null;
  const used = limits ? sub(dec(limits.dayLimit) ?? 0n, dec(limits.leftToday) ?? 0n) : null;
  return (
    <div data-pq-money>
      <Panel title={t('title')} action={word}>
        {ready ? (
          balance.resource.status === 'failed' ? (
            <div data-pq-balance>
              <Unread name={t('balanceUnread')} onRetry={balance.reload} />
            </div>
          ) : held ? (
            <>
              <UsdcFigure figure={plainDecimal(usdc?.total ?? '0')} test={ready.test} marks={{ 'data-pq-balance': true }} />
              <PLine>{t('asReported', { when: when(new Date(held.asOf)) })}</PLine>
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
          <code className="app-addr" data-pq-address={account.address} title={account.address}>
            {`${account.address.slice(0, 6)}…${account.address.slice(-4)}`}
          </code>
        </p>
        <Figures
          items={[
            {
              label: t('outToday'),
              value:
                limits && used !== null ? (
                  <span data-pq-out-today>
                    {num.cents(str(used))} <span className="app-label">{t('ofLimit', { limit: num.exact(limits.dayLimit) })}</span>
                  </span>
                ) : (
                  UNKNOWN
                ),
            },
            {
              label: t('openingFee'),
              value: opening ? (
                <span data-pq-opening-fee>
                  {num.cents(opening)} <span className="app-label">USDC</span>
                </span>
              ) : (
                <span className="app-label">{t('openingFeeNone')}</span>
              ),
            },
            {
              label: t('tradingKeyEnds'),
              value: keyEnds ? (
                <span data-pq-key-ends={keyEnds.toISOString()}>{localeDate(keyEnds, { day: 'numeric', month: 'short' })}</span>
              ) : (
                t('noTradingKey')
              ),
            },
          ]}
        />
        {ready ? (
          <PanelKeys>
            <Key variant="grey" onClick={onMoveIn}>
              <Icon name="deposit" small />
              {t('moveIn')}
            </Key>
            <Key variant="grey" onClick={onWithdraw}>
              <Icon name="withdraw" small />
              {t('withdrawTitle')}
            </Key>
            <Key variant="quiet" onClick={onTrading}>
              <Icon name="trade" small />
              {t('tradingTitle')}
            </Key>
          </PanelKeys>
        ) : null}
        {arrivals.resource.status === 'failed' && arrivals.resource.failure.code !== 'trade.venue.not_offered' ? (
          <Unread name={t('arrivalsUnread')} onRetry={arrivals.reload} />
        ) : null}
      </Panel>
      {ready && moving ? (
        <Sheet title={t('moveIn')} onClose={onClose} test={ready.test}>
          <PLine>{t('moveInAbout')}</PLine>
          {sheetRefusal}
          <div className="app-optrow">
            <TextField
              label={t('amount')}
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <div>
              <PressKey lime wide off={busy} busy={busy} onPress={() => void once()}>
                {busy ? t('moving') : t('moveIn')}
              </PressKey>
            </div>
          </div>
        </Sheet>
      ) : null}
    </div>
  );
}
