import { useMemo, useRef, useState } from 'react';
import { Button, ButtonLink, Field, Select } from '@intafaced/ui/lit';
import { ScrollTable } from '../../more';
import { displayAmount, parseAmount, formatAmount } from '../../../shared/money';
import { useRunning } from '../../../shared/running';
import { usePolled } from '../../protocol';
import { draftId, keys, type AsOf, type VenueAccountMode, type VenueAccountModeRead, type VenueBalance } from '../venue-api';
import { watchAccountMoves, watchOrderSettled } from '../venue/account-moves';
import { useAccountPollMs } from '../venue/shared-read';
import { keepsDraft, useTradingAddress, useVenueActions, useVenueApi, type ActionResult } from '../venue/VenueKit';
import { useSendReview, type SendReview } from '../venue/use-send-review';
import { SendReviewSheet } from '../screen/desk/SendReviewSheet';
import { accountModeCopy } from './account-mode-copy';
import { useBalance, useDeskView } from '../screen/futures/desk-view';
import { accountSheetHref } from '../screen/perps/account-sheet-address';
import { localeNumber } from '@intafaced/i18n/display';
import { usePreferences } from '../../../shared/preferences';
import { clockTime } from '../../../shared/time';

type T = ReturnType<typeof accountModeCopy.useCopy>['t'];
type Direction = 'perps_to_spot' | 'spot_to_perps';
const MODES: readonly VenueAccountMode[] = ['standard', 'unified', 'portfolio_margin'];
const USDC = 'USDC';
const NEAR_LIMIT_SHARE = 0.9;
const NOOP_WATCH = { start() {}, stop() {} };

export type AccountModeState =
  | { state: 'loading' }
  | { state: 'unknown'; asOf: string | null }
  | { state: 'known'; read: VenueAccountModeRead & { mode: VenueAccountMode }; asOf: string };

export function useAccountMode(owner: string | null, revision = 0, venueId?: string) {
  const api = useVenueApi();
  const pollMs = useAccountPollMs(owner);
  const read = usePolled(
    (signal) => (owner ? api.accountMode(owner, signal, venueId) : Promise.resolve(null)),
    `account-mode:${owner ?? ''}:${venueId ?? ''}:${revision}`,
    pollMs,
    'foreground',
  );
  const reloadRef = useRef(read.reload);
  reloadRef.current = read.reload;
  const lower = owner?.toLowerCase() ?? null;
  useRunning(
    useMemo(() => {
      if (!lower) return NOOP_WATCH;
      let stopMoves: (() => void) | null = null;
      let stopSettled: (() => void) | null = null;
      return {
        start() {
          const onMove = (movedOwner: string) => {
            if (movedOwner.toLowerCase() === lower) reloadRef.current();
          };
          stopMoves = watchAccountMoves(onMove);
          stopSettled = watchOrderSettled(onMove);
        },
        stop() {
          stopMoves?.();
          stopSettled?.();
          stopMoves = null;
          stopSettled = null;
        },
      };
    }, [lower]),
  );
  const data: AsOf<VenueAccountModeRead> | null = read.data;
  const state: AccountModeState =
    data && data.value.mode !== null
      ? { state: 'known', read: { ...data.value, mode: data.value.mode }, asOf: data.asOf }
      : data || read.failure
        ? { state: 'unknown', asOf: data?.asOf ?? null }
        : { state: 'loading' };
  return { ...state, failure: read.failure, reload: read.reload };
}

const modeWord = (t: T, mode: VenueAccountMode) => t(mode);
const meaningOf = (t: T, mode: VenueAccountMode) =>
  mode === 'standard' ? t('meaningStandard') : mode === 'unified' ? t('meaningUnified') : t('meaningPortfolio');
const freeOf = (rows: readonly VenueBalance[] | null, asset: string) => rows?.find((r) => r.asset === asset)?.free ?? '0';
const units = (value: string) => parseAmount(value);

function AsOfLine({ iso, t }: { iso: string | null; t: T }) {
  const { timeZone } = usePreferences();
  if (!iso) return <span data-as-of="">{t('asOfUnknown')}</span>;
  return <span data-as-of={iso}>{t('asOf', { time: clockTime(iso, timeZone, { seconds: true }) })}</span>;
}

function Balances({ rows, title, name, t }: { rows: readonly VenueBalance[] | null; title: string; name: string; t: T }) {
  return (
    <div data-testid={`mode-${name}`}>
      <h4>{title}</h4>
      {rows === null ? (
        <p className="lt-hint" data-unreported="">
          {t('notReported')}
        </p>
      ) : rows.length === 0 ? (
        <p className="lt-hint" data-empty="">
          {t('empty')}
        </p>
      ) : (
        <ScrollTable label={title} headers={[t('hAsset'), t('hFree'), t('hLocked'), t('hTotal')]}>
          {rows.map((b) => (
            <tr key={b.asset} data-asset={b.asset}>
              <td>{b.asset}</td>
              <td className="lt-mono" data-cell="free" data-value={b.free}>
                {displayAmount(b.free, 2)}
              </td>
              <td className="lt-mono" data-cell="locked" data-value={b.locked}>
                {displayAmount(b.locked, 2)}
              </td>
              <td className="lt-mono" data-cell="total" data-value={b.total}>
                {displayAmount(b.total, 2)}
              </td>
            </tr>
          ))}
        </ScrollTable>
      )}
    </div>
  );
}

function resultLine(t: T, result: ActionResult, venue: string): string {
  switch (result.kind) {
    case 'rejected':
      return t('walletRejected');
    case 'refused':
      return t('refused', { detail: result.message });
    case 'outcome':
      return result.outcome.accepted ? '' : t('refused', { detail: result.outcome.refusal.detail });
    case 'wallet_failed':
      return result.message ? t('walletFailed', { detail: result.message }) : t('walletFailedBare');
    case 'waiting':
      return t('walletWaiting');
    case 'unknown':
      return t('unknown', { venue });
  }
}

const FOLLOW_MS = 10_000;

function useFollowMove(
  move: { key: string; amount: string; direction: Direction; venueId?: string } | null,
  resend: ReturnType<typeof useVenueActions>['resend'],
  onAnswer: (result: Extract<ActionResult, { kind: 'outcome' }>) => void,
) {
  usePolled(
    async () => {
      if (!move) return null;
      const result = await resend(moveIntent(move), move.venueId ? { venueId: move.venueId } : {});
      if (result.kind === 'outcome') onAnswer(result);
      return { ok: true as const, data: result.kind };
    },
    `move-follow:${move?.key ?? ''}`,
    FOLLOW_MS,
  );
}

const moveIntent = (move: { key: string; amount: string; direction: Direction }) => ({
  kind: 'spot_perps_transfer' as const,
  direction: move.direction,
  asset: USDC,
  amount: move.amount,
  moveKey: move.key,
});

export function AccountModePanel({
  owner,
  venue,
  balances,
  onChanged,
}: {
  owner: string;
  venue: { id: string | undefined; name: string };
  balances: readonly VenueBalance[] | null;
  onChanged: () => void;
}) {
  const { t } = accountModeCopy.useCopy();
  const [revision, setRevision] = useState(0);
  const mode = useAccountMode(owner, revision, venue.id);
  const changed = () => {
    setRevision((n) => n + 1);
    onChanged();
  };
  const known = mode.state === 'known' ? mode.read : null;
  return (
    <div className="lt-stack" data-testid="account-mode" data-mode={known?.mode ?? (mode.state === 'unknown' ? 'unknown' : '')}>
      <h3>{t('title')}</h3>
      <p className="lt-hint">
        {t('source', { venue: venue.name })} · <AsOfLine iso={mode.state === 'loading' ? null : mode.asOf} t={t} />
      </p>
      {mode.state === 'loading' ? null : known ? (
        <>
          <p data-testid="account-mode-line" data-value={known.mode}>
            {t('modeLine', { mode: modeWord(t, known.mode) })}
          </p>
          <p className="lt-hint" data-testid="account-mode-meaning">
            {meaningOf(t, known.mode)}
          </p>
          {known.mode === 'standard' && known.spot === null && known.perps === null ? (
            <p className="lt-hint" data-testid="mode-split-unreported">
              {t('splitUnreported', { venue: venue.name })}
            </p>
          ) : known.mode === 'standard' ? (
            <div className="lt-grid">
              <Balances rows={known.spot} title={t('spotTitle')} name="spot" t={t} />
              <Balances rows={known.perps} title={t('perpsTitle')} name="perps" t={t} />
            </div>
          ) : (
            <OneBalance balances={balances} t={t} />
          )}
          <Actions read={known} venue={venue.name} t={t} />
          <PortfolioOffer read={known} venue={venue.name} />
        </>
      ) : (
        <>
          <p data-testid="account-mode-line" data-value="unknown">
            {t('modeUnknown')}
          </p>
          <p className="lt-hint" data-testid="account-mode-meaning">
            {t('unknownLine', { venue: venue.name })}
          </p>
        </>
      )}
      <MoveForm owner={owner} venue={venue} mode={mode} onMoved={changed} />
      <SwitchForm owner={owner} venue={venue} mode={mode} onSwitched={changed} />
    </div>
  );
}

function OneBalance({ balances, t }: { balances: readonly VenueBalance[] | null; t: T }) {
  const usdc = balances?.find((b) => b.asset === USDC) ?? null;
  return (
    <p data-testid="mode-one-balance" data-value={usdc?.total ?? ''}>
      {usdc ? t('oneBalance', { asset: USDC, amount: displayAmount(usdc.total, 2) }) : t('oneBalanceNone')}
    </p>
  );
}

function Actions({ read, venue, t }: { read: VenueAccountModeRead & { mode: VenueAccountMode }; venue: string; t: T }) {
  const a = read.actions;
  if (!a)
    return (
      <p className="lt-hint" data-testid="mode-actions">
        {t('actionsUnknown', { venue })}
      </p>
    );
  return (
    <p className="lt-hint" data-testid="mode-actions" data-used={a.usedToday} data-limit={a.dailyLimit ?? ''}>
      {a.dailyLimit === null
        ? t('actionsFree', { used: localeNumber(a.usedToday, undefined, 'en-US'), venue })
        : t('actionsLimited', {
            used: localeNumber(a.usedToday, undefined, 'en-US'),
            limit: localeNumber(a.dailyLimit, undefined, 'en-US'),
            venue,
            mode: modeWord(t, read.mode),
          })}
    </p>
  );
}

function PortfolioOffer({ read, venue }: { read: VenueAccountModeRead & { mode: VenueAccountMode }; venue: string }) {
  const { t } = accountModeCopy.useCopy();
  const pm = read.portfolioMargin ?? null;
  if (read.mode === 'portfolio_margin')
    return (
      <section className="lt-stack" data-testid="portfolio-margin" data-state="current" aria-label={t('pmTitle')}>
        <h4>{t('pmTitle')}</h4>
        <p>{t('pmCurrent', { venue })}</p>
      </section>
    );
  if (!pm)
    return (
      <section className="lt-stack" data-testid="portfolio-margin" data-state="unreported" aria-label={t('pmTitle')}>
        <h4>{t('pmTitle')}</h4>
        <p className="lt-hint">{t('pmUnreported', { venue })}</p>
      </section>
    );
  const figure = (v: string | null) => (v === null ? t('pmValueUnknown') : `${v} ${pm.asset}`);
  return (
    <section
      className="lt-stack"
      data-testid="portfolio-margin"
      data-state={pm.eligible ? 'offered' : 'not-available'}
      aria-label={t('pmTitle')}
    >
      <h4>{t('pmTitle')}</h4>
      <p data-testid="pm-rule">{t('pmRule', { venue, rule: pm.rule })}</p>
      <p data-testid="pm-figures" data-account-value={pm.accountValue ?? ''} data-min={pm.minAccountValue ?? ''}>
        {t('pmFigures', { venue, value: figure(pm.accountValue), min: figure(pm.minAccountValue) })}
      </p>
      {pm.eligible ? (
        <p role="status" data-testid="pm-verdict">
          {t('pmOffered', { venue })}
        </p>
      ) : (
        <p role="alert" className="lt-refusal" data-testid="pm-verdict">
          {t('pmNotAvailable', { venue, blocking: pm.blocking.join('; ') })}
        </p>
      )}
    </section>
  );
}

function modeRefusal(t: T, mode: AccountModeState, venue: string, kind: 'move' | 'switch'): string | null {
  if (mode.state === 'loading') return null;
  if (mode.state === 'unknown') return kind === 'move' ? t('moveModeUnknown', { venue }) : t('switchModeUnknown', { venue });
  if (kind === 'move' && mode.read.mode !== 'standard') return t('moveNotStandard', { mode: modeWord(t, mode.read.mode) });
  return null;
}

type MoveStage =
  | { at: 'idle' }
  | { at: 'review'; direction: Direction; amount: string; key: string }
  | { at: 'sending'; direction: Direction; amount: string; key: string }
  | {
      at: 'done';
      direction: Direction;
      amount: string;
      key: string;
      result: ActionResult;
      before: { spot: string; perps: string } | null;
      after: { spot: string; perps: string } | null;
      again: boolean;
    };

function useFigures(owner: string, venueId: string | undefined) {
  const api = useVenueApi();
  return async (): Promise<{ spot: string; perps: string } | null> => {
    const read = await api.accountMode(owner, undefined, venueId);
    if (!read.ok || read.data.value.mode !== 'standard') return null;
    const total = (rows: readonly VenueBalance[] | null) => rows?.find((r) => r.asset === USDC)?.total ?? '0';
    return { spot: total(read.data.value.spot), perps: total(read.data.value.perps) };
  };
}

function MoveForm({
  owner,
  venue,
  mode,
  onMoved,
}: {
  owner: string;
  venue: { id: string | undefined; name: string };
  mode: AccountModeState;
  onMoved: () => void;
}) {
  const { t } = accountModeCopy.useCopy();
  const { run, resend } = useVenueActions(owner);
  const figures = useFigures(owner, venue.id);
  const [direction, setDirection] = useState<Direction>('perps_to_spot');
  const [amount, setAmount] = useState('');
  const [stage, setStage] = useState<MoveStage>({ at: 'idle' });
  const [problem, setProblem] = useState<string | null>(null);
  const from = (d: Direction) => (d === 'perps_to_spot' ? t('perpsTitle') : t('spotTitle')).toLowerCase();
  const to = (d: Direction) => (d === 'perps_to_spot' ? t('spotTitle') : t('perpsTitle')).toLowerCase();

  const review = () => {
    setProblem(null);
    const refusal = modeRefusal(t, mode, venue.name, 'move');
    if (refusal) return setProblem(refusal);
    if (mode.state !== 'known') return;
    let value: bigint;
    try {
      value = units(amount.trim());
    } catch {
      return setProblem(t('refused', { detail: amount }));
    }
    if (value <= 0n) return setProblem(t('refused', { detail: amount }));
    const free = freeOf(direction === 'perps_to_spot' ? mode.read.perps : mode.read.spot, USDC);
    if (value > units(free))
      return setProblem(t('moveTooMuch', { venue: venue.name, free, from: from(direction), amount: formatAmount(value) }));
    setStage({ at: 'review', direction, amount: formatAmount(value), key: keys.spotPerpsMove(owner, direction, draftId()) });
  };

  const send = async (move: { direction: Direction; amount: string; key: string }, again: boolean) => {
    const s = { direction: move.direction, amount: move.amount, key: move.key };
    setStage({ at: 'sending', ...s });
    const before = again && stage.at === 'done' ? stage.before : await figures();
    const result = await (again && stage.at === 'done' && stage.result.kind !== 'outcome' ? resend : run)(
      moveIntent(s),
      venue.id ? { venueId: venue.id } : {},
    );
    const after = again && stage.at === 'done' && stage.result.kind === 'outcome' ? stage.after : await figures();
    setStage({ at: 'done', ...s, result, before, after, again });
    onMoved();
  };

  const accepted = stage.at === 'done' && stage.result.kind === 'outcome' && stage.result.outcome.accepted;
  const unknown = stage.at === 'done' && stage.result.kind === 'unknown';
  const sameAgain = stage.at === 'done' && (unknown || stage.result.kind === 'wallet_failed' || stage.result.kind === 'waiting');
  const following = unknown ? stage : null;
  useFollowMove(
    following
      ? { key: following.key, amount: following.amount, direction: following.direction, ...(venue.id ? { venueId: venue.id } : {}) }
      : null,
    resend,
    (result) =>
      void figures().then((after) => {
        setStage((now) =>
          now.at === 'done' && now.key === following?.key && now.result.kind === 'unknown' ? { ...now, result, after } : now,
        );
        onMoved();
      }),
  );
  return (
    <section className="lt-stack" data-testid="mode-move" aria-label={t('moveTitle')}>
      <h4>{t('moveTitle')}</h4>
      <Select
        label={t('moveDirection')}
        data-testid="mode-move-direction"
        value={direction}
        options={[
          { value: 'perps_to_spot', label: t('perpsToSpot') },
          { value: 'spot_to_perps', label: t('spotToPerps') },
        ]}
        disabled={unknown}
        onChange={(value) => {
          setDirection(value as Direction);
          setStage({ at: 'idle' });
        }}
      />
      <Field
        label={t('moveAmount')}
        inputMode="decimal"
        data-testid="mode-move-amount"
        value={amount}
        disabled={unknown}
        onChange={(e) => {
          setAmount(e.target.value);
          setStage({ at: 'idle' });
        }}
      />
      <Button tone="primary" data-testid="mode-move-review" disabled={unknown || mode.state === 'loading'} onClick={review}>
        {t('moveReview')}
      </Button>
      {problem ? (
        <p role="alert" className="lt-refusal" data-testid="mode-move-refused">
          {problem}
        </p>
      ) : null}
      {stage.at === 'review' || stage.at === 'sending' ? (
        <div data-testid="mode-move-review-line">
          <p>{t('moveReviewLine', { amount: stage.amount, from: from(stage.direction), to: to(stage.direction), venue: venue.name })}</p>
          <Button tone="primary" data-testid="mode-move-sign" disabled={stage.at === 'sending'} onClick={() => void send(stage, false)}>
            {t('moveSign')}
          </Button>
          <Button tone="primary" disabled={stage.at === 'sending'} onClick={() => setStage({ at: 'idle' })}>
            {t('cancel')}
          </Button>
        </div>
      ) : null}
      {stage.at === 'done' ? (
        <div
          role="status"
          data-testid="mode-move-result"
          data-accepted={accepted ? 'true' : 'false'}
          data-again={stage.again ? 'true' : 'false'}
        >
          {accepted ? (
            <p>
              {stage.before && stage.after
                ? t('moveDone', {
                    from: from(stage.direction),
                    to: to(stage.direction),
                    fromBefore: stage.direction === 'perps_to_spot' ? stage.before.perps : stage.before.spot,
                    fromAfter: stage.direction === 'perps_to_spot' ? stage.after.perps : stage.after.spot,
                    toBefore: stage.direction === 'perps_to_spot' ? stage.before.spot : stage.before.perps,
                    toAfter: stage.direction === 'perps_to_spot' ? stage.after.spot : stage.after.perps,
                    venue: venue.name,
                  })
                : null}
            </p>
          ) : (
            <p>{resultLine(t, stage.result, venue.name)}</p>
          )}
          {stage.again && stage.result.kind === 'outcome' && stage.result.reused ? (
            <p data-testid="mode-move-again-same">{t('moveAgainSame')}</p>
          ) : null}
          {accepted || sameAgain ? (
            <Button tone="primary" data-testid="mode-move-again" onClick={() => void send(stage, true)}>
              {unknown ? t('moveFollow', { venue: venue.name }) : accepted ? t('moveAgain') : t('moveSign')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

type SwitchStage =
  | { at: 'idle' }
  | { at: 'review' | 'sending'; mode: VenueAccountMode; key: string }
  | { at: 'done'; mode: VenueAccountMode; result: ActionResult; after: VenueAccountMode | null };

function SwitchForm({
  owner,
  venue,
  mode,
  onSwitched,
}: {
  owner: string;
  venue: { id: string | undefined; name: string };
  mode: AccountModeState;
  onSwitched: () => void;
}) {
  const { t } = accountModeCopy.useCopy();
  const api = useVenueApi();
  const { run } = useVenueActions(owner);
  const [stage, setStage] = useState<SwitchStage>({ at: 'idle' });
  const [problem, setProblem] = useState<string | null>(null);
  const current = mode.state === 'known' ? mode.read.mode : null;
  const targets = MODES.filter((m) => m !== current);

  const ask = (target: VenueAccountMode) => {
    setProblem(null);
    const refusal = modeRefusal(t, mode, venue.name, 'switch');
    if (refusal) return setProblem(refusal);
    if (mode.state !== 'known') return;
    setStage({ at: 'review', mode: target, key: keys.accountMode(owner, target, draftId()) });
  };
  const sign = async (s: { mode: VenueAccountMode; key: string }) => {
    setStage({ at: 'sending', ...s });
    const result = await run({ kind: 'set_account_mode', mode: s.mode, changeKey: s.key }, venue.id ? { venueId: venue.id } : {});
    const read = await api.accountMode(owner, undefined, venue.id);
    setStage({ at: 'done', mode: s.mode, result, after: read.ok ? read.data.value.mode : null });
    onSwitched();
  };

  const accepted = stage.at === 'done' && stage.result.kind === 'outcome' && stage.result.outcome.accepted;
  const refusedDetail =
    stage.at === 'done' && stage.result.kind === 'outcome' && !stage.result.outcome.accepted
      ? stage.result.outcome.refusal.detail
      : stage.at === 'done' && stage.result.kind === 'refused'
        ? stage.result.message
        : null;
  return (
    <section className="lt-stack" data-testid="mode-switch" aria-label={t('switchTitle')}>
      <h4>{t('switchTitle')}</h4>
      <p className="lt-hint">{t('switchLine')}</p>
      <div className="lt-actions">
        {(current ? targets : MODES).map((m) => (
          <Button tone="primary" key={m} data-testid={`mode-switch-${m}`} onClick={() => ask(m)}>
            {t('switchTo', { mode: modeWord(t, m) })}
          </Button>
        ))}
      </div>
      {problem ? (
        <p role="alert" className="lt-refusal" data-testid="mode-switch-refused">
          {problem}
        </p>
      ) : null}
      {stage.at === 'review' || stage.at === 'sending' ? (
        <div data-testid="mode-switch-review">
          <p>{t('switchReview', { venue: venue.name, mode: modeWord(t, stage.mode) })}</p>
          <Button tone="primary" data-testid="mode-switch-sign" disabled={stage.at === 'sending'} onClick={() => void sign(stage)}>
            {t('switchSign')}
          </Button>
          <Button tone="primary" disabled={stage.at === 'sending'} onClick={() => setStage({ at: 'idle' })}>
            {t('cancel')}
          </Button>
        </div>
      ) : null}
      {stage.at === 'done' ? (
        <p
          role={accepted ? 'status' : 'alert'}
          className={accepted ? undefined : 'lt-refusal'}
          data-testid="mode-switch-result"
          data-accepted={accepted ? 'true' : 'false'}
        >
          {accepted && stage.after
            ? t('switchDone', { venue: venue.name, mode: modeWord(t, stage.after) })
            : refusedDetail !== null
              ? t('switchRefused', {
                  venue: venue.name,
                  detail: refusedDetail,
                  mode: stage.after ? modeWord(t, stage.after) : t('modeUnknown'),
                })
              : resultLine(t, stage.result, venue.name)}
        </p>
      ) : null}
    </section>
  );
}

export function ActionLimitWarning({ venueName, venueId }: { venueName: string; venueId?: string }) {
  const { t } = accountModeCopy.useCopy();
  const owner = useTradingAddress();
  const mode = useAccountMode(owner, 0, venueId);
  if (mode.state !== 'known') return null;
  const a = mode.read.actions;
  if (!a || a.dailyLimit === null || a.usedToday < a.dailyLimit * NEAR_LIMIT_SHARE) return null;
  return (
    <p role="alert" className="lt-refusal" data-testid="action-limit-warning" data-used={a.usedToday} data-limit={a.dailyLimit}>
      {t('limitNear', {
        venue: venueName,
        limit: localeNumber(a.dailyLimit, undefined, 'en-US'),
        used: localeNumber(a.usedToday, undefined, 'en-US'),
        mode: modeWord(t, mode.read.mode),
      })}
    </p>
  );
}

interface SpotMoveFacts {
  readonly amount: string;
  readonly before: { readonly spot: string; readonly perps: string };
  readonly left: string;
  readonly asOf: string;
}

export function SpotShortOffer({
  owner,
  venueName,
  mode,
  lock,
  onLanded,
}: {
  owner: string;
  venueName: string;
  mode: AccountModeState;
  lock: string | null;
  onLanded: () => void;
}) {
  const { t } = accountModeCopy.useCopy();
  const balance = useBalance();
  const { hideBalances } = useDeskView();
  const { run, resend } = useVenueActions(owner);
  const newKey = () => keys.spotPerpsMove(owner, 'perps_to_spot', draftId());
  const [nextKey, setNextKey] = useState(newKey);
  const [sent, setSent] = useState<{
    key: string;
    amount: string;
    result: ActionResult;
    before: { spot: string; perps: string };
    after: { spot: string; perps: string; asOf: string } | null;
    again: ActionResult | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const api = useVenueApi();
  const figures = async () => {
    const read = await api.accountMode(owner);
    if (!read.ok || read.data.value.mode !== 'standard') return null;
    return { spot: freeOf(read.data.value.spot, USDC), perps: freeOf(read.data.value.perps, USDC), asOf: read.data.asOf };
  };
  const landed = sent?.result.kind === 'outcome' && sent.result.outcome.accepted ? sent.result.outcome : null;
  const unknownMove = sent?.result.kind === 'unknown' ? sent : null;
  useFollowMove(
    unknownMove ? { key: unknownMove.key, amount: unknownMove.amount, direction: 'perps_to_spot' } : null,
    resend,
    (result) =>
      void (result.outcome.accepted ? figures() : Promise.resolve(null)).then((after) => {
        setSent((now) => (now && now.key === unknownMove?.key && now.result.kind === 'unknown' ? { ...now, result, after } : now));
        if (!keepsDraft(result)) setNextKey(newKey());
        onLanded();
      }),
  );
  const factsOf = async (amount: string): Promise<SpotMoveFacts | { why: string }> => {
    const now = await figures();
    if (!now) return { why: t('spotMoveUnread', { venue: venueName }) };
    const left = units(now.perps) - units(amount);
    if (left < 0n)
      return {
        why: t('moveTooMuch', { venue: venueName, free: balance(now.perps), from: t('perpsTitle').toLowerCase(), amount: balance(amount) }),
      };
    return { amount, before: { spot: now.spot, perps: now.perps }, left: formatAmount(left), asOf: now.asOf };
  };
  const review = useSendReview<string, SpotMoveFacts>({
    scope: `spot-short-move:${owner}`,
    read: async (amount) => {
      const facts = await factsOf(amount);
      return 'why' in facts ? { ok: false, why: facts.why } : { ok: true, value: facts };
    },
    check: async (was) => {
      const now = await factsOf(was.amount);
      return 'why' in now ? now : now.left === was.left ? 'same' : 'changed';
    },
    send: ({ amount, before }) => sendMove(amount, before),
    noAnswer: t('spotMoveUnread', { venue: venueName }),
  });
  const same = sent && !landed && keepsDraft(sent.result) ? sent : null;
  const sendMove = async (amount: string, before: SpotMoveFacts['before']) => {
    setBusy(true);
    const key = same?.amount === amount ? same.key : nextKey;
    const move = same?.amount === amount ? resend : run;
    const result = await move(moveIntent({ key, amount, direction: 'perps_to_spot' }));
    const after = result.kind === 'outcome' && result.outcome.accepted ? await figures() : null;
    setBusy(false);
    if (!keepsDraft(result)) setNextKey(newKey());
    setSent({ key, amount, result, before, after, again: null });
    onLanded();
  };
  const readSinceLanded =
    landed !== null &&
    mode.state !== 'loading' &&
    mode.asOf !== null &&
    Date.parse(mode.asOf) >= Date.parse(sent?.after?.asOf ?? landed.asOf);
  const offered = () => {
    if (sent && landed && !(lock !== null && readSinceLanded)) {
      const send = async () => {
        setBusy(true);
        const again = await run(moveIntent({ key: sent.key, amount: sent.amount, direction: 'perps_to_spot' }));
        setBusy(false);
        setSent({ ...sent, again });
        onLanded();
      };
      return (
        <div role="status" data-testid="spot-short" data-state="landed" data-needed={hideBalances ? undefined : sent.amount}>
          <p data-testid="spot-short-landed">
            {sent.after
              ? t('moveDone', {
                  from: t('perpsTitle').toLowerCase(),
                  to: t('spotTitle').toLowerCase(),
                  fromBefore: balance(sent.before.perps),
                  fromAfter: balance(sent.after.perps),
                  toBefore: balance(sent.before.spot),
                  toAfter: balance(sent.after.spot),
                  venue: venueName,
                })
              : null}
          </p>
          {sent.again ? (
            <p data-testid="spot-short-again">
              {sent.again.kind === 'outcome' && sent.again.reused ? t('moveAgainSame') : resultLine(t, sent.again, venueName)}
            </p>
          ) : null}
          <Button tone="secondary" data-testid="spot-short-again-send" disabled={busy} onClick={() => void send()}>
            {t('moveAgain')}
          </Button>
        </div>
      );
    }
    if (lock === null) return null;
    if (mode.state === 'unknown')
      return (
        <p role="alert" className="lt-refusal" data-testid="spot-short" data-state="mode-unknown">
          {t('spotShortUnknown', { venue: venueName })}
        </p>
      );
    if (mode.state !== 'known' || mode.read.mode !== 'standard') return null;
    const spotFree = freeOf(mode.read.spot, USDC);
    const perpsFree = freeOf(mode.read.perps, USDC);
    const neededUnits = units(lock) - units(spotFree);
    if (neededUnits <= 0n) return null;
    const needed = formatAmount(neededUnits);
    if (neededUnits > units(perpsFree))
      return (
        <div role="alert" className="lt-refusal" data-testid="spot-short" data-state="perps-short">
          <p>{t('spotShortNoPerps', { free: balance(spotFree), lock, perps: balance(perpsFree) })}</p>
          <ButtonLink tone="primary" href={accountSheetHref('/trade/futures', true)} data-testid="spot-short-fund">
            {t('spotShortFund')}
          </ButtonLink>
        </div>
      );
    const ask = () => (unknownMove ? sendMove(unknownMove.amount, unknownMove.before) : review.open(same ? same.amount : needed));
    return (
      <div role="alert" className="lt-refusal" data-testid="spot-short" data-state="offer" data-needed={hideBalances ? undefined : needed}>
        <p>{t('spotShort', { free: balance(spotFree), lock, needed: balance(needed) })}</p>
        <Button tone="primary" data-testid="spot-short-move" disabled={busy || review.stage !== 'idle'} onClick={() => void ask()}>
          {unknownMove ? t('moveFollow', { venue: venueName }) : t('spotShortSign', { needed: balance(same ? same.amount : needed) })}
        </Button>
        {review.problem && !review.shown ? <p data-testid="spot-short-unread">{review.problem}</p> : null}
        {sent && !landed ? <p data-testid="spot-short-result">{resultLine(t, sent.result, venueName)}</p> : null}
      </div>
    );
  };
  return (
    <>
      {offered()}
      {review.shown ? <SpotMoveReview review={review} facts={review.shown} t={t} /> : null}
    </>
  );
}

function SpotMoveReview({ review, facts, t }: { review: SendReview<string, SpotMoveFacts>; facts: SpotMoveFacts; t: T }) {
  const balance = useBalance();
  const rows = [
    ['amount', t('spotMoveAmount'), facts.amount],
    ['perps', t('spotMoveLeft'), facts.left],
    ['spot', t('spotMoveSpot'), formatAmount(units(facts.before.spot) + units(facts.amount))],
  ] as const;
  return (
    <SendReviewSheet
      review={review}
      testId="spot-move-review"
      title={t('spotMoveTitle')}
      confirmLabel={t('spotMoveConfirm')}
      asOf={facts.asOf}
    >
      <p>{t('spotMoveMeans')}</p>
      <dl className="lt-kv">
        {rows.map(([line, label, value]) => (
          <div key={line}>
            <dt>{label}</dt>
            <dd className="lt-num" data-line={line}>
              {balance(value)} {USDC}
            </dd>
          </div>
        ))}
      </dl>
    </SendReviewSheet>
  );
}
