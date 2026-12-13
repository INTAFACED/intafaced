import { useMemo, useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { add, dec, str } from '../../../../data/decimal';
import { displayAmount } from '../../../../shared/money';
import { useResource } from '../../../../shared/resource';
import { useWallet } from '../../../protocol';
import { TestMark, WalletBar, useOwner, useVenueApi, useWhenConnected } from '../../venue/VenueKit';
import { draftId, keys, preparedAnswerSchema, walletTypedData, type PreparedAnswer, type VenueUp } from '../../venue-api';
import type { ApiResult } from '../../../../shared/api';
import type { GridBot, GridRequest, RoomApi } from './api';
import { roomCopy } from './copy';
import { failed, type Failure } from './guard';
import { KeyValue } from './kit';
import { InfoNote, RefusalNote } from './notes';

type Typed = PreparedAnswer['prepared']['typedData'];
export const WALLET_CODES: ReadonlySet<string> = new Set(['trade.bots_grid_wallet_rejected', 'trade.bots_grid_wallet_failed']);

type Signed = { ok: true; signature: string } | { ok: false; failure: Failure };

function useSigner() {
  const wallet = useWallet();
  return async (typed: Typed): Promise<Signed> => {
    const signed = await wallet.sign({ kind: 'typedData', typedData: walletTypedData(typed) });
    if (signed.status === 'signed') return { ok: true, signature: signed.signature };
    return {
      ok: false,
      failure: failed(signed.status === 'rejected' ? 'trade.bots_grid_wallet_rejected' : 'trade.bots_grid_wallet_failed'),
    };
  };
}

async function signPermission(
  api: RoomApi,
  sign: (typed: Typed) => Promise<Signed>,
  bot: GridBot,
  owner: string,
): Promise<ApiResult<GridBot>> {
  const next = bot.next;
  if (!next) return { ok: true, data: bot };
  const typed = preparedAnswerSchema.shape.prepared.shape.typedData.safeParse(next.typedData);
  if (!typed.success) return failed('trade.bots_grid_wallet_failed');
  const signed = await sign(typed.data);
  if (!signed.ok) return signed.failure;
  const sent = await api.gridSubmitPermission({
    botId: bot.botId,
    actionKey: next.actionKey,
    signature: { digest: next.digest, signature: signed.signature, signedBy: owner },
  });
  return sent.ok ? { ok: true, data: sent.data as GridBot } : sent;
}

export async function approveBuilder(
  venue: ReturnType<typeof useVenueApi>,
  connected: ReturnType<typeof useWhenConnected>,
  builder: VenueUp['builder'],
  owner: string | null,
  draft: string,
  sign: (typed: Typed) => Promise<Signed>,
  unapproved: string,
): Promise<Failure | null> {
  if (!builder || !owner) return failed(unapproved);
  const prepared = await connected(() =>
    venue.prepare({
      owner,
      intent: { kind: 'approve_builder_fee', builder: builder.address, maxFeeBps: builder.feeBps },
      actionKey: keys.builderApproval(owner, builder.address, builder.feeBps, undefined, draft),
    }),
  );
  if (!prepared.ok) return prepared;
  if (prepared.data.lastOutcome?.definite && prepared.data.lastOutcome.accepted) return null;
  const signed = await sign(prepared.data.prepared.typedData);
  if (!signed.ok) return signed.failure;
  const signature = { digest: prepared.data.prepared.digest, signature: signed.signature, signedBy: owner };
  const sent = await connected(() => venue.submit(prepared.data.actionKey, signature));
  if (!sent.ok) return sent;
  return sent.data.outcome.definite && sent.data.outcome.accepted ? null : failed(unapproved);
}

export function agentRows(
  venue: { name: string; owner: string; agentName: string; agentAddress: string; validUntil?: string | null },
  t: ReturnType<typeof roomCopy.useCopy>['t'],
) {
  return [
    { label: t('Trades on'), value: t('Your {venue} account {owner}', { venue: venue.name, owner: venue.owner }) },
    { label: t('Agent permission'), value: `${venue.agentName} ${venue.agentAddress}` },
    ...(venue.validUntil ? [{ label: t('Permission expires'), value: venue.validUntil }] : []),
  ];
}

export function PermissionPrompt({
  revoke,
  renew,
  disabled,
  onSign,
}: {
  revoke: boolean;
  renew: boolean;
  disabled: boolean;
  onSign: () => void;
}) {
  const { t } = roomCopy.useCopy();
  return (
    <div className="lt-actions">
      <InfoNote>
        {revoke
          ? t('Our server stopped signing. Revoke the old agent permission on the venue with your wallet.')
          : renew
            ? t('Your agent permission is nearing its end date. Sign the new one before it ends so the bot keeps running.')
            : t('Nothing is placed until your wallet signs the agent permission.')}
      </InfoNote>
      <Button tone="primary" onClick={onSign} disabled={disabled}>
        {revoke ? t('Revoke the agent permission on the venue') : renew ? t('Renew the agent permission') : t('Sign the agent permission')}
      </Button>
    </div>
  );
}

export function useVenueGrid(api: RoomApi, status: VenueUp, symbol: string) {
  const venue = useVenueApi();
  const owner = useOwner();
  const sign = useSigner();
  const connected = useWhenConnected(owner ?? '');
  const [approvalDraft] = useState(() => draftId());
  const markets = useResource((signal) => venue.markets(signal), 'grid-venue-markets');
  const spot = useMemo(
    () =>
      markets.resource.status === 'ready'
        ? markets.resource.data.value
            .filter((m) => m.kind === 'spot')
            .map((m) => ({ symbol: m.symbol, base: m.baseAsset, quote: m.quoteAsset, precision: { price: m.tickSize, amount: m.lotSize } }))
        : [],
    [markets.resource],
  );
  const prices = useResource((signal) => venue.bestPrices(symbol, signal), `grid-venue-best:${symbol}`);
  const best = prices.resource.status === 'ready' ? prices.resource.data.value : null;
  const bid = dec(best?.bid);
  const ask = dec(best?.ask);
  const last = bid !== null && ask !== null ? str(add(bid, ask) / 2n) : null;

  const create = async (input: GridRequest): Promise<ApiResult<GridBot>> => {
    if (!owner) return failed('trade.bots_grid_wallet_required');
    const send = () => connected(() => api.gridCreate({ ...input, owner }));
    let made = await send();
    if (!made.ok && made.code === 'trade.bots_grid_builder_fee_unapproved') {
      const refused = await approveBuilder(
        venue,
        connected,
        status.builder,
        owner,
        approvalDraft,
        sign,
        'trade.bots_grid_builder_fee_unapproved',
      );
      if (refused) return refused;
      made = await send();
    }
    if (!made.ok) return made;
    return signPermission(api, sign, made.data, owner);
  };
  return { owner, markets: spot, last, create, sign };
}

export function GridWallet({ status }: { status: VenueUp }) {
  const { t } = roomCopy.useCopy();
  return (
    <>
      <InfoNote>
        {t(
          'The bot trades on your own {venue} account, under an agent permission your wallet signs once. It can place and cancel orders there, never withdraw.',
          {
            venue: status.venue.displayName,
          },
        )}{' '}
        <TestMark test={status.test} />
      </InfoNote>
      <WalletBar />
    </>
  );
}

export function VenueGridFacts({ bot, api, onDone }: { bot: GridBot; api: RoomApi; onDone: () => void }) {
  const { t } = roomCopy.useCopy();
  const owner = useOwner();
  const sign = useSigner();
  const connected = useWhenConnected(owner ?? '');
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const venue = bot.venue;
  if (!venue) return null;
  const signNow = async () => {
    if (!owner || busy) return;
    setBusy(true);
    const target: ApiResult<GridBot> = bot.next ? { ok: true, data: bot } : await connected(() => api.gridPrepare(bot.botId));
    const sent = target.ok ? await signPermission(api, sign, target.data, owner) : target;
    setBusy(false);
    if (!sent.ok) return setFailure(sent);
    setFailure(null);
    onDone();
  };
  const isRevoke = bot.next?.step === 'revoke_agent';
  const isRenew = !isRevoke && venue.needsRenewal === true;
  const waits = bot.next !== null || bot.status === 'signing' || (isRenew && bot.status !== 'stopped');
  return (
    <>
      <KeyValue items={agentRows(venue, t)} />
      <TestMark test={venue.test} />
      {waits ? <PermissionPrompt revoke={isRevoke} renew={isRenew} disabled={!owner || busy} onSign={() => void signNow()} /> : null}
      {failure ? <RefusalNote failure={failure} /> : null}
    </>
  );
}

export function venueFeeItems(bot: GridBot, t: ReturnType<typeof roomCopy.useCopy>['t']) {
  const fees = bot.fees ?? [];
  if (fees.length === 0) return [{ label: t('Fees'), value: t('None') }];
  return fees.flatMap((f) => [
    { label: t('Venue fees ({asset})', { asset: f.asset }), value: `${displayAmount(f.venueFee)} ${f.asset}` },
    { label: t('Our builder fee ({asset})', { asset: f.asset }), value: `${displayAmount(f.builderFee)} ${f.asset}` },
  ]);
}

export function VenueGridWithdraw({ bot, api }: { bot: GridBot; api: RoomApi }) {
  const { t } = roomCopy.useCopy();
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const ask = async () => {
    setBusy(true);
    const answer = await api.gridWithdraw({
      botId: bot.botId,
      requestId: `grid-withdraw-${Date.now().toString(36)}`,
      asset: bot.quoteAsset,
      amount: '',
      stepUpApprovalId: null,
    });
    setBusy(false);
    setFailure(answer.ok ? failed('trade.bots_grid_withdraw_not_permitted') : answer);
  };
  return (
    <section aria-label={t('Withdraw')}>
      <InfoNote>{t('You withdraw from the venue with your own wallet. The bot’s agent permission can’t withdraw.')}</InfoNote>
      <div className="lt-actions">
        <Button onClick={() => void ask()} disabled={busy}>
          {t('Withdraw through the bot')}
        </Button>
      </div>
      {failure ? <RefusalNote failure={failure} /> : null}
    </section>
  );
}
