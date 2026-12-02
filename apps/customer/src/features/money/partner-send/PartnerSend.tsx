import { useState } from 'react';
import { Button, Field, Select } from '@intafaced/ui/lit';
import { BANK_PARTNER_HOLDS } from '@intafaced/contracts/bank-partner-holds-procedures';
import {
  BANK_RAMPS_DESTINATIONS_NETWORKS,
  BANK_RAMPS_PARTNER_SEND_QUOTE,
  BANK_RAMPS_PARTNER_SEND_START,
} from '@intafaced/contracts/bank-ramps-procedures';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import type { ApiResult } from '../../../shared/api';
import { defineCopy } from '../../../shared/i18n';
import { Failure, Loading } from '../../../shared/ui';
import { useSession } from '../../session';
import { funds, useBankRecord } from '../components';
import { WithdrawStepUp } from '../WithdrawStepUp';

/** Words for a send out of the partner bank to an outside address, on Assets' Withdraw. */
const partnerSendCopy = defineCopy('partner-send', {
  title: 'Send to an outside address',
  lead: '{partner} sends it for you from your balance there. Its fee is added on top and shown before you confirm.',
  coin: 'Coin',
  network: 'Network',
  address: 'Address',
  amount: 'Amount',
  amountHint: 'What arrives at the address',
  getFee: 'Get the fee',
  notAddress: 'This is not an address on {network}.',
  notAmount: 'Enter an amount above zero, like 25 or 25.5.',
  nothingHeld: '{partner} holds no coin you can send out.',
  quoteTitle: 'Before you confirm',
  quoteNetwork: 'Network',
  quoteAddress: 'To',
  quoteAmount: 'Arrives',
  quoteFee: "{partner}'s fee",
  quoteTotal: 'Leaves your balance',
  feeNotKnown: 'not known: {partner} has not said its fee',
  confirm: 'Withdraw {amount} {asset}',
  why: 'Sending money out of your account needs a fresh confirmation.',
  sentBy: 'Sent by {partner}',
  sentBody: '{amount} {asset} to {address} on {network}, and {fee} {asset} fee.',
  seeActivity: 'See it in Activity',
  another: 'Send another',
  notSent: 'Not sent',
});

type Quote = ProcedureOutput<typeof BANK_RAMPS_PARTNER_SEND_QUOTE>;
type Sent = ProcedureOutput<typeof BANK_RAMPS_PARTNER_SEND_START>;
type Refused = Extract<ApiResult<unknown>, { ok: false }>;

/**
 * One ask's request id, the business key of its send at the partner, and the terms it was first sent with (`null` until a
 * send under it has been tried). A retry of those terms keeps the id, so the partner answers the send it may have made
 * after a lost reply; other terms are another ask, under a new id.
 */
type Request = { id: string; terms: string | null };

const newRequest = (): Request => ({ id: crypto.randomUUID(), terms: null });

/** The request to send these terms under: the one in hand for its first try or a retry of its terms, else a new one. */
function requestFor(request: Request, send: Quote): Request {
  const terms = [send.assetId, send.networkId, send.address.toLowerCase(), send.amount].join(' ');
  return request.terms === null || request.terms === terms ? { id: request.id, terms } : { ...newRequest(), terms };
}

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const AMOUNT = /^\d+(\.\d{1,18})?$/;

/**
 * A withdrawal of money the partner bank holds for the person: one the partner carries out for them, to an outside
 * address on a network the asset list opens for the coin. "Get the fee" asks the partner's terms and moves nothing;
 * confirming asks a fresh second factor and sends once under this ask's request id, with the fee the person read.
 * Shown only to a person whose money the partner holds; everyone else sees nothing here.
 */
export function PartnerSend() {
  const { t } = partnerSendCopy.useCopy();
  const { api } = useSession();
  const holds = useBankRecord(BANK_PARTNER_HOLDS, undefined);
  const catalogue = useBankRecord(BANK_RAMPS_DESTINATIONS_NETWORKS, undefined);
  const [picked, setPicked] = useState('');
  const [pickedNetwork, setPickedNetwork] = useState('');
  const [address, setAddress] = useState('');
  const [amount, setAmount] = useState('');
  const [wrongAddress, setWrongAddress] = useState(false);
  const [wrongAmount, setWrongAmount] = useState(false);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [refused, setRefused] = useState<Refused | null>(null);
  const [asking, setAsking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [sent, setSent] = useState<Sent | null>(null);
  const [request, setRequest] = useState<Request>(newRequest);

  if (holds.resource.status === 'loading' || catalogue.resource.status === 'loading') return <Loading />;
  if (holds.resource.status === 'failed') return <Failure result={holds.resource.failure} retry={holds.reload} />;
  const data = holds.resource.data;
  if (!data.held) return null;
  if (catalogue.resource.status === 'failed') return <Failure result={catalogue.resource.failure} retry={catalogue.reload} />;
  const partner = data.label;
  const held = new Set(data.balances.map((b) => b.assetId));
  const coins = catalogue.resource.data.filter((entry) => held.has(entry.assetId) && entry.networks.length > 0);
  const asset = coins.some((c) => c.assetId === picked) ? picked : (coins[0]?.assetId ?? '');
  const entry = coins.find((c) => c.assetId === asset);
  const offered = entry?.networks ?? [];
  const network = offered.some((n) => n.networkId === pickedNetwork)
    ? pickedNetwork
    : (offered.find((n) => n.networkId === entry?.defaultNetworkId)?.networkId ?? offered[0]?.networkId ?? '');
  const networkLabel = offered.find((n) => n.networkId === network)?.label ?? network;

  /** Any change to what would be sent drops the terms in hand, so a fee is never shown for other terms. */
  const change = (apply: () => void) => {
    apply();
    setQuote(null);
    setRefused(null);
    setWrongAddress(false);
    setWrongAmount(false);
    if (sent) {
      setSent(null);
      setRequest(newRequest());
    }
  };
  const requestIdFor = (send: Quote) => {
    const next = requestFor(request, send);
    setRequest(next);
    return next.id;
  };
  const ask = { assetId: asset, networkId: network, address: address.trim(), amount: amount.trim() };

  const getFee = async () => {
    setQuote(null);
    setRefused(null);
    const badAddress = !EVM_ADDRESS.test(ask.address);
    const badAmount = !AMOUNT.test(ask.amount) || /^0+(\.0+)?$/.test(ask.amount);
    setWrongAddress(badAddress);
    setWrongAmount(badAmount);
    if (badAddress || badAmount) return;
    setAsking(true);
    const answer = await api.call(BANK_RAMPS_PARTNER_SEND_QUOTE, ask);
    setAsking(false);
    if (answer.ok) setQuote(answer.data);
    else setRefused(answer);
  };

  if (coins.length === 0)
    return (
      <section className="lt-stack" data-testid="partner-send" aria-label={t('title')}>
        <h3>{t('title')}</h3>
        <p className="lt-muted">{t('nothingHeld', { partner })}</p>
      </section>
    );

  return (
    <section className="lt-stack" data-testid="partner-send" aria-label={t('title')}>
      <h3>{t('title')}</h3>
      <p className="lt-muted">{t('lead', { partner })}</p>
      <Select
        label={t('coin')}
        value={asset}
        options={coins.map((c) => c.assetId)}
        disabled={sent !== null}
        onChange={(value) => change(() => setPicked(value))}
      />
      <Select
        label={t('network')}
        value={network}
        options={offered.map((n) => ({ value: n.networkId, label: n.label }))}
        disabled={sent !== null}
        onChange={(value) => change(() => setPickedNetwork(value))}
      />
      <Field
        label={t('address')}
        value={address}
        autoComplete="off"
        spellCheck={false}
        disabled={sent !== null}
        onChange={(event) => {
          const value = event.target.value;
          change(() => setAddress(value));
        }}
      />
      {wrongAddress && (
        <p className="lt-refusal" role="alert" data-testid="partner-send-address-error">
          {t('notAddress', { network: networkLabel })}
        </p>
      )}
      <Field
        label={t('amount')}
        hint={t('amountHint')}
        value={amount}
        inputMode="decimal"
        autoComplete="off"
        disabled={sent !== null}
        onChange={(event) => {
          const value = event.target.value;
          change(() => setAmount(value));
        }}
      />
      {wrongAmount && (
        <p className="lt-refusal" role="alert" data-testid="partner-send-amount-error">
          {t('notAmount')}
        </p>
      )}
      {!sent && (
        <div className="lt-actions">
          <Button tone="secondary" busy={asking} onClick={() => void getFee()}>
            {t('getFee')}
          </Button>
        </div>
      )}
      {refused && (
        <div data-testid="partner-send-refused" data-code={refused.code ?? ''}>
          {refused.code?.startsWith('bank.') && refused.message ? (
            // The bank's own sentence names the figure that stands in the way (what the partner lets go now, say).
            <div className="lt-refusal" role="status">
              <h4>{t('notSent')}</h4>
              <p lang="und">{refused.message}</p>
            </div>
          ) : (
            <Failure result={refused} />
          )}
        </div>
      )}
      {quote && (
        <div className="lt-stack" data-testid="partner-send-quote" data-fee={quote.fee ?? ''}>
          <h4>{t('quoteTitle')}</h4>
          <dl className="lt-kv">
            <div>
              <dt>{t('quoteNetwork')}</dt>
              <dd data-cell="network">{quote.networkLabel}</dd>
            </div>
            <div>
              <dt>{t('quoteAddress')}</dt>
              <dd data-cell="address" className="lt-wrap">
                {quote.address}
              </dd>
            </div>
            <div>
              <dt>{t('quoteAmount')}</dt>
              <dd data-cell="arrives">{funds(quote.arrives, quote.assetId)}</dd>
            </div>
            <div>
              <dt>{t('quoteFee', { partner: quote.heldAt })}</dt>
              <dd data-cell="fee">{quote.fee === null ? t('feeNotKnown', { partner: quote.heldAt }) : funds(quote.fee, quote.assetId)}</dd>
            </div>
            <div>
              <dt>{t('quoteTotal')}</dt>
              <dd data-cell="total">
                {quote.total === null ? t('feeNotKnown', { partner: quote.heldAt }) : funds(quote.total, quote.assetId)}
              </dd>
            </div>
          </dl>
          {!sent && (
            <div className="lt-actions">
              <Button tone="primary" disabled={quote.fee === null} onClick={() => setConfirming(true)}>
                {t('confirm', { amount: quote.amount, asset: quote.assetId })}
              </Button>
            </div>
          )}
        </div>
      )}
      {sent && (
        <div className="lt-stack" role="status" data-testid="partner-send-done" data-move={sent.moveId}>
          <h4>{t('sentBy', { partner: sent.heldAt })}</h4>
          <p className="lt-wrap">
            {t('sentBody', { amount: sent.amount, asset: sent.assetId, address: sent.address, network: networkLabel, fee: sent.fee })}
          </p>
          <p>
            <a className="lt-link" href="/money/activity">
              {t('seeActivity')}
            </a>
          </p>
          <div className="lt-actions">
            <Button tone="quiet" onClick={() => change(() => setAmount(''))}>
              {t('another')}
            </Button>
          </div>
        </div>
      )}
      {confirming && quote && quote.fee !== null && (
        <WithdrawStepUp
          why={t('why')}
          run={async (token) => {
            const answer = await api.call(
              BANK_RAMPS_PARTNER_SEND_START,
              {
                requestId: requestIdFor(quote),
                assetId: quote.assetId,
                networkId: quote.networkId,
                address: quote.address,
                amount: quote.amount,
                fee: quote.fee ?? '',
              },
              { bearer: token },
            );
            if (answer.ok) setSent(answer.data);
            return answer;
          }}
          onDone={() => setConfirming(false)}
          onCancel={() => setConfirming(false)}
        />
      )}
    </section>
  );
}
