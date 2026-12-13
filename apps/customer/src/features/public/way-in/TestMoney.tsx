import { useRef } from 'react';
import { PROTOCOL_TEST_GIFT_STATUS } from '@intafaced/contracts/protocol-wallet-procedures';
import type { ProtocolTestGift } from '@intafaced/contracts/protocol-embedded-wallet';
import type { ApiClient } from '../../../shared/api';
import { useTimeout } from '../../../shared/outside';
import { useResource } from '../../../shared/resource';
import { keyOf } from '../../../shared/resource-key';
import { useVenueApi } from '../../trade';
import { wayInCopy } from './way-in-copy';

const GIFT_READ_EVERY_MS = 5_000;

interface GiftRead {
  landed: boolean;
  gift: ProtocolTestGift | null | undefined;
}

type Stage = 'sent' | 'confirming' | 'in' | 'done';

function stageOf({ landed, gift }: GiftRead): Stage {
  if (landed) return 'done';
  if (gift?.state === 'accepted') return 'in';
  if (gift?.state === 'sent') return 'confirming';
  return 'sent';
}

const STAGES = ['sent', 'confirming', 'in'] as const;
const LABEL = { sent: 'giftSent', confirming: 'giftConfirming', in: 'giftIn' } as const;

export function TestMoney({ address, api }: { address: string; api: Pick<ApiClient, 'call'> }) {
  const { t } = wayInCopy.useCopy();
  const venue = useVenueApi();
  const { resource, reload } = useResource<GiftRead>(
    async (signal) => {
      const [arrivals, gift] = await Promise.all([
        venue.arrivals(address, signal),
        api.call(PROTOCOL_TEST_GIFT_STATUS, undefined, { signal }).catch(() => null),
      ]);
      const landed = arrivals.ok && arrivals.data.value.some((arrival) => arrival.kind === 'transfer_in' && /^USDC\b/i.test(arrival.asset));
      return { ok: true, data: { landed, gift: gift?.ok ? gift.data.gift : undefined } };
    },
    `way-in-gift:${address}:${keyOf(venue)}`,
  );
  const last = useRef<GiftRead>({ landed: false, gift: null });
  if (resource.status === 'ready') last.current = resource.data;
  const read = last.current;
  const stage = stageOf(read);
  const landed = stage === 'done';
  useTimeout(reload, landed || resource.status === 'loading' ? null : GIFT_READ_EVERY_MS, resource);
  const note =
    read.gift === undefined && resource.status === 'ready'
      ? t('giftUnread')
      : read.gift?.state === 'failed' && !landed
        ? t(read.gift.retrying ? 'giftRetrying' : 'giftStopped')
        : null;
  const at = STAGES.indexOf(stage as (typeof STAGES)[number]);
  return (
    <section className="app-wi__arrival" aria-label={t(landed ? 'arrived' : 'arriving')} data-testid="way-in-test-money">
      <p className="app-label app-t2">{t(landed ? 'arrived' : 'arriving')}</p>
      <p className="app-head">{t(landed ? 'fundsIn' : 'fundsComing')}</p>
      <p className="app-label app-t2">{t('fundsNote')}</p>
      <ol className="app-track">
        {STAGES.map((name, i) => {
          const done = landed || i < at;
          const now = !landed && i === at;
          return (
            <li
              key={name}
              className={done ? 'app-track--done' : now ? 'app-track--now' : undefined}
              aria-current={now ? 'step' : undefined}
            >
              {t(LABEL[name])}
            </li>
          );
        })}
      </ol>
      {note && (
        <p className="app-label app-t2" role="status">
          {note}
        </p>
      )}
    </section>
  );
}
