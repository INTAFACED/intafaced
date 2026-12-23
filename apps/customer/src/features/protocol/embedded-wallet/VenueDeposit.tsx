import { useMemo, useRef, useState } from 'react';
import { Button, Field, Select } from '@intafaced/ui/lit';
import type { ProtocolEmbeddedWalletRecord } from '@intafaced/contracts/protocol-embedded-wallet';
import type { ApiClient } from '../../../shared/api';
import { useResource } from '../../../shared/resource';
import { createVenueAccountApi, depositCoin, plainDecimal, toTokenUnits, type VenueDepositRoute } from '../venue-wallet/venue-account-api';
import { parseReceipt, type ReadReceipt } from '../wallet/receipt';
import { usePolled } from '../wallet/use-polled';
import type { ClientFailure, EmbeddedWalletClient } from './provider-client';
import {
  assetWay,
  checkDeposit,
  depositable,
  depositTransaction,
  estimateNetworkFee,
  gasToken,
  namedAsset,
  paidNetworkFee,
  readNonce,
  readWalletFunds,
  type ChainRead,
  type DepositStop,
  type Read,
} from './venue-deposit';
import { BetaMoney } from '../BetaMoney';
import { venueDepositCopy } from './venue-deposit-copy';
import { stamp } from '../../../shared/time';

const READ_EVERY_MS = 3_000;

/** A list of routes that failed is asked for again after 5, 10 and 20 seconds, then every 30, and never before the venue said it may. */
const routesAgainMs = (failure: { retryAfterSeconds?: number }, attempt: number) =>
  Math.max(Math.min(5_000 * 2 ** attempt, 30_000), (failure.retryAfterSeconds ?? 0) * 1_000);

const time = (iso: string) => stamp(iso);

export function VenueDeposit(props: {
  api: ApiClient;
  wallet: ProtocolEmbeddedWalletRecord;
  client: EmbeddedWalletClient | null;
  gasSponsorCode: string;
  providerFailure: (failure: ClientFailure, nothingSent?: boolean) => string;
  lead?: boolean;
}) {
  const { api, wallet, client, gasSponsorCode, providerFailure, lead = true } = props;
  const { t } = venueDepositCopy.useCopy();
  const owner = wallet.address.toLowerCase();
  const account = useMemo(() => createVenueAccountApi(api), [api]);
  const status = useResource((signal) => account.status(signal), `venue-deposit-status:${owner}`);
  const routes = useResource((signal) => account.depositRoutes(owner, signal), `venue-deposit-routes:${owner}`, routesAgainMs);
  const door = status.resource.status === 'ready' ? status.resource.data : null;
  const open = door && door.enabled && door.available ? door : null;
  const route: VenueDepositRoute | null = open?.deposit ?? null;
  const read: ChainRead = (method, params) => (client && route ? client.read(method, params, route.chainId) : Promise.resolve(null));

  const readReceipt: ReadReceipt = async (hash) =>
    client && route ? parseReceipt(await client.read('eth_getTransactionReceipt', [hash], route.chainId)) : null;

  const funds = usePolled(
    async () => (route && client ? { ok: true as const, data: await readWalletFunds(read, route, owner) } : null),
    `venue-deposit-funds:${owner}:${route?.token ?? ''}`,
    READ_EVERY_MS,
  );
  const [picked, setPicked] = useState<string | null>(null);
  const [another, setAnother] = useState<{ typed: string; asked: string | null } | null>(null);
  const [amount, setAmount] = useState('');
  const [stop, setStop] = useState<DepositStop | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState<'checking' | 'signing' | null>(null);
  const [sent, setSent] = useState<{ hash: string } | null>(null);
  const inFlight = useRef(false);

  const receipt = usePolled(
    async () => (sent && route ? { ok: true as const, data: await paidNetworkFee(readReceipt, sent.hash, route.chainId) } : null),
    `venue-deposit-receipt:${sent?.hash ?? ''}`,
    READ_EVERY_MS,
  );
  const credit = usePolled(
    async (signal) => {
      if (!sent || !route) return null;
      const [deposits, balances] = await Promise.all([account.deposits(owner, signal), account.balances(owner, signal)]);
      if (!deposits.ok) return deposits;
      if (!balances.ok) return balances;
      const mine = deposits.data.value.find((d) => d.txHash.toLowerCase() === sent.hash.toLowerCase()) ?? null;
      const row = balances.data.value.find((b) => b.asset === route.asset) ?? null;
      return { ok: true as const, data: { deposit: mine, figure: row?.total ?? '0', asOf: balances.data.asOf } };
    },
    `venue-deposit-credit:${sent?.hash ?? ''}`,
    READ_EVERY_MS,
  );

  const section = (body: React.ReactNode) => (
    <section aria-label={t('title')} data-panel="venue-deposit">
      <h2>{t('title')}</h2>
      {body}
    </section>
  );
  if (status.resource.status === 'failed') return section(<p role="alert">{t('venueDown')}</p>);
  if (!door) return section(<p role="status">{t('loading')}</p>);
  if (!route) return section(<p role="status">{t('noRoute')}</p>);

  const coin = depositCoin(route);
  const network = route.network ?? `chain ${route.chainId}`;
  const gas = gasToken(route.chainId);
  const shown = (r: Read, symbol: string) => (r.known ? `${plainDecimal(r.amount)} ${symbol}` : t('notKnown'));
  const listed = routes.resource.status === 'ready' ? routes.resource.data.value : [];
  const asset = another ? another.asked && namedAsset(another.asked, route, listed) : (picked ?? coin);
  const found = asset === null ? null : assetWay(asset, route, listed);
  // An unread list never says that the venue publishes no route.
  const way = found?.kind === 'not_offered' && routes.resource.status !== 'ready' ? { kind: 'unread' as const } : found;
  const wallets = funds.data;

  async function deposit() {
    if (inFlight.current || !route || !client) return;
    inFlight.current = true;
    setStop(null);
    setSaid(null);
    setBusy('checking');
    try {
      const now = await readWalletFunds(read, route, owner);
      const units = toTokenUnits(amount, route.tokenDecimals);
      const fee: Read = units && units > 0n ? await estimateNetworkFee(read, route, owner, units) : { known: false };
      const checked = checkDeposit({ amount, route, funds: now, fee });
      if (!checked.ok) return setStop(checked.stop);
      const nonce = await readNonce(read, owner);
      if (nonce === null) return setSaid(t('nonceUnread'));
      setBusy('signing');
      const done = await client.sendTransaction(wallet.providerWalletId, depositTransaction(route, owner, checked.units, nonce));
      if (!done.ok) return setSaid(sendFailure(done.failure, done.nothingSent === true));
      setSent({ hash: done.data.hash });
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  function sendFailure(failure: ClientFailure, nothingSent: boolean): string {
    if (failure === 'chain') return t('chainRefused');
    if (failure === 'in_doubt') return t('sendInDoubt');
    if (failure === 'down' && !nothingSent) return t('sendNotKnown');
    return providerFailure(failure, nothingSent);
  }

  const stopped = stop ? stopText(stop) : null;
  function stopText(s: DepositStop) {
    switch (s.kind) {
      case 'amount':
        return <p role="alert">{t('stopAmount', { asset: coin, decimals: String(route!.tokenDecimals) })}</p>;
      case 'below_minimum':
        return (
          <p role="alert" data-deposit-stop="below_minimum">
            {t('stopMinimum', { minimum: plainDecimal(s.minimum), asset: coin })}
          </p>
        );
      case 'balance_unknown':
        return <p role="alert">{t('stopUnread')}</p>;
      case 'not_enough':
        return <p role="alert">{t('stopNotEnough', { balance: plainDecimal(s.balance), asset: coin })}</p>;
      case 'no_gas':
      case 'gas_short':
        return (
          <div role="alert" data-deposit-stop={s.kind}>
            <p>
              {s.kind === 'no_gas'
                ? t('stopNoGas', { gas: gas.symbol, network })
                : t('stopGasShort', { gas: gas.symbol, balance: plainDecimal(s.balance) })}
            </p>
            <dl>
              <div>
                <dt>{t('feeEstimate')}</dt>
                <dd data-testid="deposit-fee-estimate">{shown(s.fee, gas.symbol)}</dd>
              </div>
            </dl>
            <p>{t('howToAdd', { gas: gas.symbol, network, address: wallet.address })}</p>
            <p data-gas-sponsor={gasSponsorCode}>
              {t('noSponsor')} <code>{gasSponsorCode}</code>
            </p>
            <p>{t('nothingSigned')}</p>
          </div>
        );
    }
  }

  const paid = receipt.data;
  const venueRead = credit.data;
  return section(
    <>
      <p>{t('intro')}</p>
      <dl>
        <div>
          <dt>{t('termChain')}</dt>
          <dd data-testid="deposit-chain">{network}</dd>
        </div>
        <div>
          <dt>{t('termAsset')}</dt>
          <dd data-testid="deposit-asset">{coin}</dd>
        </div>
        <div>
          <dt>{t('termMinimum')}</dt>
          <dd data-testid="deposit-minimum">{route.minimum ? `${plainDecimal(route.minimum)} ${coin}` : t('notPublished')}</dd>
        </div>
        <div>
          <dt>{t('termWarning')}</dt>
          <dd data-testid="deposit-warning">{route.warning ?? t('notPublished')}</dd>
        </div>
      </dl>
      <h3>{t('walletTitle', { network })}</h3>
      {wallets && wallets.asOf ? (
        <dl>
          <div>
            <dt>{t('walletToken', { asset: coin })}</dt>
            <dd data-testid="wallet-token-balance">{shown(wallets.token, coin)}</dd>
          </div>
          <div>
            <dt>{t('walletGas', { gas: gas.symbol })}</dt>
            <dd data-testid="wallet-gas-balance">{shown(wallets.gas, gas.symbol)}</dd>
          </div>
          <div>
            <dt>{t('walletAsOf')}</dt>
            <dd>
              <time dateTime={wallets.asOf} data-testid="wallet-balances-as-of">
                {time(wallets.asOf)}
              </time>
            </dd>
          </div>
        </dl>
      ) : wallets ? (
        <p role="status">{t('walletUnread')}</p>
      ) : null}
      {sent ? (
        <div data-deposit-sent>
          <h3>{t('sentTitle')}</h3>
          <dl>
            <div>
              <dt>{t('sentHash')}</dt>
              <dd data-testid="deposit-hash">{sent.hash}</dd>
            </div>
            {paid ? (
              <div>
                <dt>{t('networkFee')}</dt>
                <dd data-testid="deposit-network-fee">{shown(paid.fee, gas.symbol)}</dd>
              </div>
            ) : null}
          </dl>
          {!paid ? <p role="status">{t('sentWaiting', { network })}</p> : null}
          {credit.failure ? <p role="alert">{t('creditUnread')}</p> : null}
          {paid?.status === 'reverted' ? <p role="alert">{t('reverted', { asset: coin })}</p> : null}
          {venueRead?.deposit?.status === 'confirming' ? (
            <p role="status" data-deposit-status="confirming">
              {t('confirming', {
                confirmations: String(venueRead.deposit.confirmations),
                required: String(venueRead.deposit.required),
              })}
            </p>
          ) : null}
          {venueRead?.deposit?.status === 'not_credited' ? <p role="alert">{t('notCredited')}</p> : null}
          {venueRead?.deposit?.status === 'credited' ? (
            <div role="status" data-deposit-status="credited">
              <p>{t('credited')}</p>
              <dl>
                <div>
                  <dt>{t('venueFigure', { asset: coin })}</dt>
                  <dd data-testid="deposit-venue-figure">
                    {plainDecimal(venueRead.figure)} {coin}
                  </dd>
                </div>
                <div>
                  <dt>{t('venueAsOf')}</dt>
                  <dd>
                    <time dateTime={venueRead.asOf} data-testid="deposit-venue-as-of">
                      {time(venueRead.asOf)}
                    </time>
                  </dd>
                </div>
              </dl>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="lt-stack">
          <Select
            label={t('pickAsset')}
            value={another ? '' : (picked ?? coin)}
            onChange={(value) => {
              setPicked(value || null);
              setAnother(value ? null : { typed: '', asked: null });
              setStop(null);
              setSaid(null);
            }}
            options={[
              ...depositable(route, listed).map((a) => ({
                value: a.asset,
                label: a.by ? t('assetBy', { asset: a.asset, route: a.by }) : a.asset,
              })),
              { value: '', label: t('anotherAsset') },
            ]}
          />
          {another ? (
            <form
              className="lt-stack"
              onSubmit={(e) => {
                e.preventDefault();
                if (another.typed.trim()) setAnother({ ...another, asked: another.typed.trim() });
              }}
            >
              <Field
                label={t('assetName')}
                autoComplete="off"
                spellCheck={false}
                value={another.typed}
                onChange={(e) => setAnother({ typed: e.target.value, asked: null })}
              />
              <div className="lt-actions">
                <Button type="submit" tone="secondary" disabled={!another.typed.trim()}>
                  {t('checkAsset')}
                </Button>
              </div>
            </form>
          ) : null}
          {routes.resource.status === 'loading' ? <p role="status">{t('routesLoading')}</p> : null}
          {routes.resource.status === 'failed' ? <p role="alert">{t('routesUnread')}</p> : null}
          {asset !== null && way?.kind === 'unread' ? (
            <p role="status" data-asset-way="unread">
              {t('wayUnread', { asset })}
            </p>
          ) : null}
          {asset !== null && way?.kind === 'other_route' ? (
            <div role="status" data-asset-way="other_route">
              <p>{t('wayOther', { asset, network, route: way.network })}</p>
              {way.how ? <p>{t('wayOtherHow', { how: way.how })}</p> : null}
            </div>
          ) : null}
          {asset !== null && way?.kind === 'not_offered' ? (
            <p role="status" data-asset-way="not_offered">
              {t('wayNone', { asset, network })}
            </p>
          ) : null}
          {way?.kind === 'bridge' ? (
            <>
              <Field
                label={t('amount', { asset: coin })}
                inputMode="decimal"
                autoComplete="off"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
              <div className="lt-actions">
                <Button tone={lead ? 'primary' : 'secondary'} disabled={busy !== null || !client} onClick={() => void deposit()}>
                  {t('deposit')}
                </Button>
              </div>
              {busy ? <p role="status">{busy === 'checking' ? t('checking') : t('signing')}</p> : null}
              {stopped}
              {said ? <p role="alert">{said}</p> : null}
            </>
          ) : null}
        </div>
      )}
      {open?.deposit ? <BetaMoney chainId={open.deposit.chainId} /> : null}
    </>,
  );
}
