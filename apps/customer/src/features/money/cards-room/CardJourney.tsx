import { useState, type FormEvent } from 'react';
import { BANK_CARDS_UPDATE_SHIPPING } from '@intafaced/contracts/bank-cards-procedures';
import { BANK_CARDS_SET_PAY_FROM_ORDER } from '@intafaced/contracts/bank-cards-procedures';
import { BANK_CARDS_REPLACE } from '@intafaced/contracts/bank-cards-procedures';
import { BANK_CARDS_ACTIVATE } from '@intafaced/contracts/bank-cards-procedures';
import { BANK_CARDS_DELIVERY } from '@intafaced/contracts/bank-cards-procedures';
import { BANK_CARDS_PAY_FROM } from '@intafaced/contracts/bank-cards-procedures';
import { BANK_CARDS_CASHBACK } from '@intafaced/contracts/bank-cards-procedures';
import { BANK_CARDS_USES } from '@intafaced/contracts/bank-cards-procedures';
import type { z } from 'zod';
import { Button, Field, Radio } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import type { ApiResult } from '../../../shared/api';
import { useSession } from '../../session';
import { useBankRecord } from '../components';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { type cardSchema } from '../contracts';
import { cardOrderCopy } from '../card-order-copy';
import { StepUpInline } from '../bank-settings/StepUpInline';
import { shownCode } from '../../../shared/reference';
import { dateTimeFormatter } from '@intafaced/i18n/display';

/**
 * Each card's own panels on /bank/cards for getting a card (J-bank-13): its status in words, how many payments a
 * single-use card has used, a physical card's delivery with the address change, activation behind a fresh confirmation,
 * and the lost or stolen report. Every figure and state is the bank's own answer; nothing here works one out.
 */

type CardRecord = z.infer<typeof cardSchema>;
type Copy = ReturnType<typeof cardOrderCopy.useCopy>['t'];
type Failed = Extract<ApiResult<unknown>, { ok: false }>;

const SAY: Record<string, (t: Copy) => string> = {
  'bank.card_address_locked': (t) => t('addressLocked'),
  'bank.step_up_unavailable': (t) => t('stepUpOff'),
};

export function Refusal({ failure }: { failure: Failed }) {
  const { t } = cardOrderCopy.useCopy();
  const code = failure.code ?? '';
  const said = SAY[code]?.(t) ?? failure.message;
  return (
    <p role="alert" data-code={code}>
      {said} {code.includes('.') && shownCode(code) ? t('reference', { code }) : null}
    </p>
  );
}

/** A request id that is the same for the same card and the same report: retrying a report is the same report. */
async function reportId(cardId: string, reason: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`card-report:${cardId}:${reason}`)));
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function statusWord(t: Copy, status: CardRecord['status']): string {
  if (status === 'inactive') return t('statusInactive');
  if (status === 'frozen') return t('statusFrozen');
  if (status === 'closed') return t('statusClosed');
  return t('statusActive');
}

/** How many payments a single-use or n-use card has used; read only for a card that has a limit. */
function Uses({ card }: { card: CardRecord }) {
  return card.usesAllowed == null ? null : <UsesOf cardId={card.id} limit={card.usesAllowed} />;
}

function UsesOf({ cardId, limit }: { cardId: string; limit: number }) {
  const { t } = cardOrderCopy.useCopy();
  const uses = useBankRecord(BANK_CARDS_USES, { cardId });
  const made = uses.resource.status === 'ready' ? uses.resource.data.usesMade : null;
  return (
    <p className="lt-hint" data-testid="card-uses">
      {limit === 1 ? t('singleUseCard') : t('usesCard', { limit: String(limit) })}
      {made !== null && (
        <>
          {' '}
          ·{' '}
          {limit === 1
            ? t('usesMade', { made: String(made), limit: '1' })
            : t('usesMadePlural', { made: String(made), limit: String(limit) })}
        </>
      )}
    </p>
  );
}

const dateOf = (iso: string) =>
  dateTimeFormatter({ day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }, 'en').format(new Date(iso));
const addressLine = (a: { name: string; line1: string; line2: string | null; city: string; postalCode: string; country: string }) =>
  [a.name, a.line1, a.line2, a.city, a.postalCode, a.country].filter(Boolean).join(', ');

function ChangeAddress({
  cardId,
  current,
  onDone,
  onClose,
}: {
  cardId: string;
  current: Record<string, string>;
  onDone: () => void;
  onClose: () => void;
}) {
  const { t } = cardOrderCopy.useCopy();
  const { api } = useSession();
  const [draft, setDraft] = useState(current);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failed | null>(null);
  const [requestId] = useState(() => crypto.randomUUID());
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFailure(null);
    const address = {
      name: draft.name ?? '',
      line1: draft.line1 ?? '',
      ...(draft.line2 ? { line2: draft.line2 } : {}),
      city: draft.city ?? '',
      postalCode: draft.postalCode ?? '',
      country: draft.country ?? '',
    };
    const result = await api.call(BANK_CARDS_UPDATE_SHIPPING, { cardId, requestId, address });
    setBusy(false);
    if (!result.ok) return setFailure(result);
    onDone();
  }
  const field = (key: string, label: string) => (
    <Field label={label} value={draft[key] ?? ''} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} />
  );
  return (
    <Sheet open title={t('changeAddress')} onClose={onClose}>
      <form onSubmit={save} noValidate>
        {field('name', t('name'))}
        {field('line1', t('line1'))}
        {field('line2', t('line2'))}
        {field('city', t('city'))}
        {field('postalCode', t('postalCode'))}
        <Button tone="primary" type="submit" disabled={busy}>
          {t('saveAddress')}
        </Button>
        {failure && <Refusal failure={failure} />}
      </form>
    </Sheet>
  );
}

function Delivery({ card }: { card: CardRecord }) {
  const { t } = cardOrderCopy.useCopy();
  const delivery = useBankRecord(BANK_CARDS_DELIVERY, { cardId: card.id });
  const [changing, setChanging] = useState(false);
  if (delivery.resource.status === 'loading') return null;
  if (delivery.resource.status === 'failed') {
    return (
      <section data-testid="card-delivery">
        <h4>{t('deliveryTitle')}</h4>
        <Refusal failure={delivery.resource.failure} />
      </section>
    );
  }
  const d = delivery.resource.data;
  const speed = d.speed === 'express' ? t('express') : d.speed === 'signed' ? t('signed') : t('standard');
  const state = t(d.state);
  return (
    <section data-testid="card-delivery" data-state={d.state}>
      <h4>{t('deliveryTitle')}</h4>
      <p>{t('deliveryDesign', { name: d.designName ?? d.designId ?? '' })}</p>
      <p>{t('deliverySpeed', { speed })}</p>
      <p>{t('deliveryState', { state })}</p>
      <p data-testid="card-delivery-estimate">{t('expectedBy', { date: dateOf(d.expectedBy) })}</p>
      <div data-testid="card-tracking" data-code={d.notConnected ?? undefined}>
        <strong>{t('tracking')}:</strong>{' '}
        {d.trackingRef ? (
          <span data-testid="card-tracking-ref">
            {d.carrier ? t('trackingRef', { carrier: d.carrier, ref: d.trackingRef }) : d.trackingRef}
          </span>
        ) : (
          t('trackingNone')
        )}
        {d.notConnected === 'hardware' && <p>{t('hardware')}</p>}
      </div>
      <p data-testid="card-delivery-address">
        {t('deliverTo')}: {addressLine(d.address)}
      </p>
      {d.history.length > 0 && (
        <div data-testid="card-address-history">
          <strong>{t('history')}</strong>
          <ul>
            {d.history.map((h) => (
              <li key={h.changedAt}>
                {addressLine(h.address)} · {dateOf(h.changedAt)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {card.status !== 'closed' && (
        <Button tone="secondary" onClick={() => setChanging(true)}>
          {t('changeAddress')}
        </Button>
      )}
      {changing && (
        <ChangeAddress
          cardId={card.id}
          current={{
            name: d.address.name,
            line1: d.address.line1,
            line2: d.address.line2 ?? '',
            city: d.address.city,
            postalCode: d.address.postalCode,
            country: d.address.country,
          }}
          onClose={() => setChanging(false)}
          onDone={() => {
            setChanging(false);
            delivery.reload();
          }}
        />
      )}
    </section>
  );
}

function Activate({ card, onDone, onClose }: { card: CardRecord; onDone: () => void; onClose: () => void }) {
  const { t } = cardOrderCopy.useCopy();
  const { api } = useSession();
  const [failure, setFailure] = useState<Failed | null>(null);
  const [busy, setBusy] = useState(false);
  async function activate(stepUpApprovalId: string | null) {
    setBusy(true);
    setFailure(null);
    const result = await api.call(BANK_CARDS_ACTIVATE, { cardId: card.id, ...(stepUpApprovalId ? { stepUpApprovalId } : {}) });
    setBusy(false);
    if (!result.ok) return setFailure(result);
    onDone();
  }
  return (
    <Sheet open title={t('activate')} onClose={onClose}>
      <StepUpInline
        request={() => ({ scope: 'bank.step_up.cards.activate', purpose: 'cards.activate', target: card.id, fields: { cardId: card.id } })}
        words={{
          why: t('activateWhy'),
          code: t('activateCode'),
          codeHint: t('activateHint'),
          codeShort: t('activateShort'),
          noFactor: t('activateNoFactor'),
          sendWithout: t('activateWithout'),
        }}
        disabled={busy}
        onApproved={(id) => void activate(id)}
      />
      {failure && <Refusal failure={failure} />}
    </Sheet>
  );
}

function Report({ card, onDone, onClose }: { card: CardRecord; onDone: (replacementId: string) => void; onClose: () => void }) {
  const { t } = cardOrderCopy.useCopy();
  const { api } = useSession();
  const [reason, setReason] = useState<'lost' | 'stolen'>('lost');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failed | null>(null);
  async function send(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFailure(null);
    const replacementId = await reportId(card.id, reason);
    const result = await api.call(BANK_CARDS_REPLACE, { cardId: card.id, replacementId, reason });
    setBusy(false);
    if (!result.ok) return setFailure(result);
    onDone(result.data.id);
  }
  return (
    <Sheet open title={t('report')} onClose={onClose}>
      <form onSubmit={send}>
        <p className="lt-hint">{t('reportLead')}</p>
        <fieldset>
          {(['lost', 'stolen'] as const).map((r) => (
            <Radio key={r} name="report-reason" checked={reason === r} onSelect={() => setReason(r)}>
              {t(r)}
            </Radio>
          ))}
        </fieldset>
        <Button type="submit" tone="primary" disabled={busy}>
          {t('reportConfirm')}
        </Button>
        {failure && <Refusal failure={failure} />}
      </form>
    </Sheet>
  );
}

/** The getting-a-card panels for one card in the list. */
export function CardJourney({ card, reload }: { card: CardRecord; reload: () => void }) {
  const { t } = cardOrderCopy.useCopy();
  const [dialog, setDialog] = useState<'activate' | 'report' | null>(null);
  const [replaced, setReplaced] = useState<string | null>(null);
  // The report's result comes from the bank's own record too (closed, with the card that replaced it), so it still shows
  // after the list reloads and this panel is drawn again.
  const replacedBy = replaced ?? (card.status === 'closed' && card.cardType === 'physical' ? (card.replacedByCardId ?? null) : null);
  return (
    <div data-testid="card-journey">
      <p data-testid="card-status" data-status={card.status}>
        {t('statusLabel', { status: statusWord(t, card.status) })}
      </p>
      <Uses card={card} />
      {card.cardType === 'physical' && <Delivery card={card} />}
      <div className="lt-actions">
        {card.status === 'inactive' && (
          <Button tone="primary" onClick={() => setDialog('activate')}>
            {t('activate')}
          </Button>
        )}
        {(card.status === 'active' || card.status === 'inactive' || card.status === 'frozen') && (
          <Button tone="secondary" onClick={() => setDialog('report')}>
            {t('report')}
          </Button>
        )}
      </div>
      {replacedBy && (
        <p role="status" data-testid="card-report-result" data-card-id={replacedBy}>
          {t('reported')}
        </p>
      )}
      {dialog === 'activate' && (
        <Activate
          card={card}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            reload();
          }}
        />
      )}
      {dialog === 'report' && (
        <Report
          card={card}
          onClose={() => setDialog(null)}
          onDone={(id) => {
            setDialog(null);
            setReplaced(id);
            reload();
          }}
        />
      )}
    </div>
  );
}

const TIER_KEY = { none: 'tierNone', standard: 'tierStandard', metal: 'tierMetal', obsidian: 'tierObsidian' } as const;

/** Basis points as a percentage, exactly: 125 is "1.25", 100 is "1". */
function percentOf(bps: number): string {
  const whole = Math.floor(bps / 100);
  const part = String(bps % 100)
    .padStart(2, '0')
    .replace(/0+$/, '');
  return part ? `${whole}.${part}` : String(whole);
}

/**
 * Cashback on card spend (J-bank-13 #7, RC-bank-02): the person's rank card tier and its rate, every tier's rate, and
 * what their spend was paid, all from the bank (`cards.cashback`). Nothing here works a figure out but the percentage.
 */
export function CardCashback() {
  const { t } = cardOrderCopy.useCopy();
  const read = useBankRecord(BANK_CARDS_CASHBACK, undefined);
  if (read.resource.status === 'loading') return null;
  if (read.resource.status === 'failed') {
    return (
      <section data-testid="card-cashback">
        <h3>{t('cashbackTitle')}</h3>
        <Refusal failure={read.resource.failure} />
      </section>
    );
  }
  const c = read.resource.data;
  return (
    <section data-testid="card-cashback" data-tier={c.tier}>
      <h3>{t('cashbackTitle')}</h3>
      <p>{t('cashbackTier', { tier: t(TIER_KEY[c.tier]) })}</p>
      <p>{c.rateBps === null ? t('cashbackNoRate') : t('cashbackRate', { percent: percentOf(c.rateBps), asset: c.assetId })}</p>
      <table aria-label={t('cashbackTable')}>
        <thead>
          <tr>
            <th scope="col">{t('cashbackTierHead')}</th>
            <th scope="col">{t('cashbackRateHead')}</th>
          </tr>
        </thead>
        <tbody>
          {c.rates.map((row) => (
            <tr key={row.tier} data-current={row.tier === c.tier ? 'yes' : 'no'}>
              <td>{t(TIER_KEY[row.tier])}</td>
              <td>{percentOf(row.bps)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
      {c.paying ? (
        <>
          <p data-testid="card-cashback-paid" data-paid={c.paid}>
            {t('cashbackPaid', { amount: c.paid, asset: c.assetId })}
          </p>
          {c.unpaid !== '0' && <p>{t('cashbackUnpaid', { amount: c.unpaid, asset: c.assetId })}</p>}
          {c.refused !== '0' && <p>{t('cashbackRefused', { amount: c.refused, asset: c.assetId })}</p>}
          {c.toWallet !== '0' && (
            <p data-testid="card-cashback-wallet" data-owed={c.toWallet}>
              {t('cashbackToWallet', { amount: c.toWallet, asset: c.assetId })} <a href="/uc/promotion">{t('cashbackToWalletLink')}</a>
            </p>
          )}
          {c.simulated && <p className="lt-hint">{t('cashbackSimulated')}</p>}
        </>
      ) : (
        <p data-testid="card-cashback-paid" data-code="rail.card">
          {t('cashbackOff')}
        </p>
      )}
    </section>
  );
}

const PAY_FROM_STATE = {
  offered: 'payFromOffered',
  not_offered: 'payFromNotOffered',
  not_known: 'payFromNotKnown',
  not_listed: 'payFromNotListed',
} as const;
const PAY_FROM_MODE = { partner_holds: 'payFromModePartner', wallet_pull: 'payFromModeWallet' } as const;

const timeOf = (iso: string) =>
  dateTimeFormatter(
    {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZone: 'UTC',
      timeZoneName: 'short',
    },
    'en',
  ).format(new Date(iso));

type PayFrom = ProcedureOutput<typeof BANK_CARDS_PAY_FROM>;

/**
 * Pay from (J-bank-29 #1 and #2): which assets the card partner can spend from, and how it spends (it holds the crypto,
 * or the card pulls from the person's own wallet). For each asset the partner can spend from: the partner's balance, the
 * rate in the card's settlement asset and the rate's time. Then the person's pay-from order, saved by the bank, and the
 * accounts a card never pays from. Each figure is the bank's answer; an unknown reads "not known" and an asset the partner
 * cannot spend from reads "not offered by the partner".
 */
export function CardPayFrom() {
  const { t } = cardOrderCopy.useCopy();
  const read = useBankRecord(BANK_CARDS_PAY_FROM, undefined);
  if (read.resource.status === 'loading') return null;
  if (read.resource.status === 'failed') {
    return (
      <section data-testid="card-pay-from">
        <h3>{t('payFromTitle')}</h3>
        <Refusal failure={read.resource.failure} />
      </section>
    );
  }
  return <PayFromPanel view={read.resource.data} reload={read.reload} />;
}

function PayFromPanel({ view: p, reload }: { view: PayFrom; reload: () => void }) {
  const { t } = cardOrderCopy.useCopy();
  const { api } = useSession();
  const offered: string[] = p.assets.filter((a) => a.state === 'offered').map((a) => a.assetId);
  // The saved order first (what is still offered), then every other offered asset, so none can be left out of reach.
  const [draft, setDraft] = useState<string[]>(() => {
    const saved = (p.order ?? []).filter((a) => offered.includes(a));
    return [...saved, ...offered.filter((a) => !saved.includes(a))];
  });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failed | null>(null);
  const move = (index: number, by: -1 | 1) => {
    const next = [...draft];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item!);
    setDraft(next);
  };
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFailure(null);
    const result = await api.call(BANK_CARDS_SET_PAY_FROM_ORDER, { assetIds: draft });
    setBusy(false);
    if (!result.ok) return setFailure(result);
    reload();
  }
  const known = (value: string | null, render: (v: string) => string) => (value === null ? t('payFromNotKnown') : render(value));
  const rateHead = p.settlementAssetId ? t('payFromRateHead', { asset: p.settlementAssetId }) : t('payFromRateHeadNone');
  return (
    <section data-testid="card-pay-from" data-mode={p.custodyMode ?? 'not_known'}>
      <h3>{t('payFromTitle')}</h3>
      {p.test && <p className="lt-hint">{t('payFromTest')}</p>}
      <p data-testid="card-pay-from-mode">
        {t('payFromHow')}: {t(p.custodyMode ? PAY_FROM_MODE[p.custodyMode] : 'payFromModeUnknown')}
      </p>
      <table className="lt-table" aria-label={t('payFromAssets')}>
        <thead>
          <tr>
            <th scope="col">{t('payFromAssetHead')}</th>
            <th scope="col">{t('payFromStateHead')}</th>
            <th scope="col">{t('payFromBalanceHead')}</th>
            <th scope="col">{rateHead}</th>
            <th scope="col">{t('payFromRateTimeHead')}</th>
          </tr>
        </thead>
        <tbody>
          {p.assets.map((row) => {
            const offeredRow = row.state === 'offered';
            return (
              <tr key={row.assetId} data-testid={`card-pay-from-${row.assetId}`} data-state={row.state}>
                <td data-label={t('payFromAssetHead')}>{row.assetId}</td>
                <td data-label={t('payFromStateHead')}>{t(PAY_FROM_STATE[row.state])}</td>
                <td data-testid={`card-pay-from-${row.assetId}-balance`} data-label={t('payFromBalanceHead')}>
                  {offeredRow ? known(row.partnerBalance, (v) => `${v} ${row.assetId}`) : null}
                </td>
                <td data-testid={`card-pay-from-${row.assetId}-rate`} data-label={rateHead}>
                  {offeredRow ? known(row.rate, (v) => `${v} ${p.settlementAssetId ?? ''}`.trim()) : null}
                  {offeredRow && row.rate !== null ? (
                    <span className="lt-hint" data-testid={`card-pay-from-${row.assetId}-rate-estimate`}>
                      {' '}
                      ({t('payFromEstimate')})
                    </span>
                  ) : null}
                </td>
                <td data-testid={`card-pay-from-${row.assetId}-rate-time`} data-label={t('payFromRateTimeHead')}>
                  {offeredRow ? (
                    row.rateAsOf === null ? (
                      t('payFromNotKnown')
                    ) : (
                      <time dateTime={row.rateAsOf}>{timeOf(row.rateAsOf)}</time>
                    )
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="lt-hint" data-testid="card-pay-from-estimate">
        {t('payFromEstimateNote')}
      </p>
      <p data-testid="card-pay-from-saved">
        {t('payFromSavedHead')}:{' '}
        {p.order
          ? p.order
              .map((assetId) => {
                // An asset saved earlier that the partner no longer spends from says so, rather than reading as usable.
                const state = p.assets.find((a) => a.assetId === assetId)?.state ?? 'not_known';
                return state === 'offered' ? assetId : `${assetId} (${t(PAY_FROM_STATE[state])})`;
              })
              .join(', ')
          : t('payFromNoOrder')}
      </p>
      {draft.length > 0 && (
        <form onSubmit={save} noValidate aria-label={t('payFromOrderHead')}>
          <ol data-testid="card-pay-from-order">
            {draft.map((assetId, index) => (
              <li key={assetId} data-asset={assetId}>
                {assetId}{' '}
                <Button
                  type="button"
                  tone="secondary"
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                  aria-label={t('payFromMoveUp', { asset: assetId })}
                >
                  {t('payFromUp')}
                </Button>{' '}
                <Button
                  type="button"
                  tone="secondary"
                  disabled={index === draft.length - 1}
                  onClick={() => move(index, 1)}
                  aria-label={t('payFromMoveDown', { asset: assetId })}
                >
                  {t('payFromDown')}
                </Button>
              </li>
            ))}
          </ol>
          <Button tone="primary" type="submit" disabled={busy}>
            {t('payFromSave')}
          </Button>
          {failure && <Refusal failure={failure} />}
        </form>
      )}
      <ul data-testid="card-pay-from-not-used">
        {p.notUsedForCards.map((kind) => (
          <li key={kind} data-kind={kind}>
            {t(kind === 'trading' ? 'payFromTradingAccount' : 'payFromAgentAccounts')}: {t('payFromNotUsed')}
          </li>
        ))}
      </ul>
    </section>
  );
}
