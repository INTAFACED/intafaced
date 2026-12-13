import type { z } from 'zod';
import { BANK_CARDS_LIST } from '@intafaced/contracts/bank-cards-procedures';
import { type ApiResult } from '../../../shared/api';
import { ChannelSwitch, DisabledAction, Fact, Panel } from '../bank-settings/parts';
import { cardDepthCopy } from '../card-depth-copy';
import { Button } from '@intafaced/ui/lit';
import { funds, type ActionField, type ActionSpec } from '../components';
import { type cardSchema } from '../contracts';
import { maskedPan } from '../card-controls';
import {
  buildChannelsInput,
  buildLimitsInput,
  CHANNEL_KEYS,
  channelsMatch,
  channelsOf,
  limitMove,
  limitsMatch,
  limitsOf,
  limitsUnchanged,
  limitValueProblem,
  sameSettings,
  type ChannelKey,
  type LimitKey,
} from '../card-limits';
import { t as copyText } from '../copy';
import { useSession } from '../../session';
import { BANK_CARDS_SET_LIMITS, BANK_CARDS_SET_CHANNELS } from '@intafaced/contracts/bank-cards-2-procedures';

type CardRecord = z.infer<typeof cardSchema>;

export function freshCardCheck(
  read: () => Promise<ApiResult<CardRecord[]>>,
  card: CardRecord,
  copy: { t: (key: 'cardUnreadable' | 'cardChanged') => string },
) {
  return async (keys: readonly (LimitKey | ChannelKey)[]): Promise<ApiResult<null>> => {
    const fresh = await read();
    if (!fresh.ok) return { ok: false, reason: 'error', code: 'money.review_read_unavailable', message: copy.t('cardUnreadable') };
    const current = fresh.data.find((row) => row.id.toLowerCase() === card.id.toLowerCase());
    if (!sameSettings(current, card, keys) || current?.status === 'closed')
      return { ok: false, reason: 'error', code: 'money.review_changed', message: copy.t('cardChanged') };
    return { ok: true, data: null };
  };
}

function useFreshCard(card: CardRecord) {
  const { api } = useSession();
  const copy = cardDepthCopy.useCopy();
  return freshCardCheck(() => api.call(BANK_CARDS_LIST, { limit: 200 }), card, copy);
}

function limitText(value: string | null, asset: string, none: string): string {
  return value === null ? none : asset ? funds(value, asset) : '—';
}

const LIMIT_LABEL = {
  perAuthorizationLimit: 'limitPerPurchase',
  dailyLimit: 'limitDaily',
  monthlyLimit: 'limitMonthly',
  cashLimit: 'limitCash',
} as const;

type CardCopy = ReturnType<typeof cardDepthCopy.forLocale>;
type Fresh = (keys: readonly (LimitKey | ChannelKey)[]) => Promise<ApiResult<null>>;
const LIMIT_KEYS_ALL = Object.keys(LIMIT_LABEL) as LimitKey[];

export function limitsSpec(card: CardRecord, copy: CardCopy, freshCard: Fresh): ActionSpec {
  const { t } = copy;
  const none = t('limitNone');
  const field = (key: LimitKey, optional: boolean): ActionField => ({
    name: key,
    label: `${t(LIMIT_LABEL[key])} (${card.assetId})`,
    hint: optional ? t('limitOptionalHint') : t('limitPerHint'),
    optional,
    validate: (value) => (limitValueProblem(value, optional) ? t('limitInvalid') : null),
  });
  return {
    title: t('limitEditTitle'),
    record: BANK_CARDS_SET_LIMITS,
    initial: Object.fromEntries(LIMIT_KEYS_ALL.map((key) => [key, card[key] ?? ''])),
    fields: [field('perAuthorizationLimit', false), field('dailyLimit', true), field('monthlyLimit', true), field('cashLimit', true)],
    facts: [
      [copyText('rooms.card'), maskedPan(card.panTail)],
      [t('fundingLabel'), card.assetId],
    ],
    liveRows: (values) => {
      const next = buildLimitsInput(card.id, 'review', values);
      return LIMIT_KEYS_ALL.flatMap((key): [string, string][] => {
        const typed = next[key];
        if (typed !== null && limitValueProblem(typed, key !== 'perAuthorizationLimit')) return [];
        if (limitMove(card[key], typed) === 'same') return [];
        return [
          [
            t('limitChangeLabel', { limit: t(LIMIT_LABEL[key]) }),
            t('limitChangeRow', { from: limitText(card[key], card.assetId, none), to: limitText(typed, card.assetId, none) }),
          ],
        ];
      });
    },
    notes: [t('limitsCheckedNote'), t('limitsLoosenNote')],
    submit: t('limitsSave'),
    validate: (input) =>
      limitsUnchanged(limitsOf(card), {
        perAuthorizationLimit: String(input.perAuthorizationLimit),
        dailyLimit: input.dailyLimit as string | null,
        monthlyLimit: input.monthlyLimit as string | null,
        cashLimit: input.cashLimit as string | null,
      })
        ? t('limitNoChange')
        : null,
    preflight: () => freshCard(LIMIT_KEYS_ALL),
    input: (values, requestId) => buildLimitsInput(card.id, requestId, values),
    verifyOutcome: limitsMatch,
    describeOutcome: (data) => {
      const saved = data as CardRecord;
      return LIMIT_KEYS_ALL.map((key): [string, string] => [t(LIMIT_LABEL[key]), limitText(saved[key], saved.assetId, none)]);
    },
  };
}

export function CardLimitsPanel({ card, open }: { card: CardRecord; open: (spec: ActionSpec) => void }) {
  const copy = cardDepthCopy.useCopy();
  const { t } = copy;
  const freshCard = useFreshCard(card);
  const closed = card.status === 'closed';
  const none = t('limitNone');
  return (
    <Panel level={3} title={t('limitsTitle')} lead={t('limitsLead')}>
      <dl className="lt-kv">
        {LIMIT_KEYS_ALL.map((key) => (
          <Fact key={key} label={t(LIMIT_LABEL[key])}>
            <span className="lt-mono" lang="zxx" dir="ltr">
              {limitText(card[key], card.assetId, none)}
            </span>
          </Fact>
        ))}
      </dl>
      {closed ? (
        <DisabledAction label={t('limitEdit')} reason={t('limitEditClosedReason')} />
      ) : (
        <div className="lt-actions">
          <Button tone="secondary" onClick={() => open(limitsSpec(card, copy, freshCard))}>
            {t('limitEdit')}
          </Button>
        </div>
      )}
    </Panel>
  );
}

const CHANNEL_LABEL = {
  online: 'channelOnline',
  contactless: 'channelContactless',
  atm: 'channelAtm',
  abroad: 'channelAbroad',
} as const;

export function channelSpec(card: CardRecord, key: ChannelKey, copy: CardCopy, freshCard: Fresh): ActionSpec {
  const { t } = copy;
  const turningOn = !card[key];
  const name = t(CHANNEL_LABEL[key]);
  return {
    title: turningOn ? t('channelTurnOnTitle', { channel: name }) : t('channelTurnOffTitle', { channel: name }),
    record: BANK_CARDS_SET_CHANNELS,
    facts: turningOn
      ? [
          [copyText('rooms.card'), maskedPan(card.panTail)],
          [t('channelFactLabel'), name],
          [t('channelFactState'), `${t('channelStateOff')} → ${t('channelStateOn')}`],
        ]
      : [[t('channelFactLabel'), name]],
    notes: [turningOn ? t('channelOnNote') : t('channelOffNote')],
    submit: turningOn ? t('channelsConfirm') : t('channelTurnOffSubmit'),
    preflight: () => freshCard(CHANNEL_KEYS),
    input: (_values, requestId) => buildChannelsInput(card.id, requestId, channelsOf(card), key, turningOn),
    verifyOutcome: channelsMatch,
    describeOutcome: (data) => {
      const saved = data as CardRecord;
      return CHANNEL_KEYS.map((each): [string, string] => [
        t(CHANNEL_LABEL[each]),
        saved[each] ? t('channelStateOn') : t('channelStateOff'),
      ]);
    },
  };
}

export function CardChannelsPanel({ card, open }: { card: CardRecord; open: (spec: ActionSpec) => void }) {
  const copy = cardDepthCopy.useCopy();
  const { t } = copy;
  const freshCard = useFreshCard(card);
  const closed = card.status === 'closed';
  return (
    <Panel level={3} title={t('channelsTitle')} lead={t('channelsLead')}>
      {CHANNEL_KEYS.map((key) => (
        <ChannelSwitch
          key={key}
          label={t(CHANNEL_LABEL[key])}
          on={card[key]}
          state={card[key] ? t('channelStateOn') : t('channelStateOff')}
          disabled={closed}
          onToggle={() => open(channelSpec(card, key, copy, freshCard))}
        />
      ))}
      {closed && <p className="lt-hint">{t('channelsClosedReason')}</p>}
    </Panel>
  );
}
