import { coinName, isFuturesBalance } from '@intafaced/contracts/coin-name';
import { useVenueRead } from './shared-read';
import { useRef, useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { canonicalDecimal, draftId, isNotOffered, keys, subAccountAssets, type AsOf, type VenueBalance, type VenueUp } from '../venue-api';
import { AsOfLine, BalanceTable, OutcomeLine, VENUE_POLL_MS, keepsDraft, useVenueApi, type ActionResult, type RunAction } from './VenueKit';
import { venueCopy } from './venue-copy';
import { useSubAccountReview, type SubAccountMove } from './sub-account-review';

export function SubAccountsPanel({
  owner,
  status,
  balances,
  run,
  onMoved,
}: {
  owner: string;
  status: VenueUp;
  balances: AsOf<VenueBalance[]> | null;
  run: RunAction;
  onMoved: () => void;
}) {
  const { t } = venueCopy.useCopy();
  const venue = useVenueApi();
  const subs = useVenueRead((signal) => venue.subAccounts(owner, signal), `subs:${owner}`, VENUE_POLL_MS);
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState('');
  const held = (balances?.value ?? []).filter((b) => !/^0(\.0*)?$/.test(b.free)).map((b) => b.asset);
  const coins = subAccountAssets(status, held);
  const [asset, setAsset] = useState('');
  const coin = coins.find((one) => one === asset) ?? coins[0];
  const [amount, setAmount] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<ActionResult | null>(null);
  const draft = useRef<{ id: string; of: string } | null>(null);
  const counter = useRef(0);

  async function open() {
    setProblem(null);
    setResult(null);
    if (name.trim() === '') return setProblem(t('Enter name'));
    const subAccountKey = keys.ownSubAccount(owner, name);
    const answer = await run({ kind: 'create_sub_account', name: name.trim(), subAccountKey }, { actionKey: subAccountKey });
    setResult(answer);
    subs.reload();
  }

  const review = useSubAccountReview(owner, send);

  function move() {
    setProblem(null);
    setResult(null);
    const list = subs.data?.value ?? [];
    const subAccount = chosen || list[0]?.subAccount || '';
    if (!subAccount || !coin) return setProblem(t('Choose sub-account'));
    let exact: string;
    try {
      exact = canonicalDecimal(amount);
    } catch {
      return setProblem(t('Enter amount'));
    }
    if (exact === '0' || exact.startsWith('-')) return setProblem(t('Enter amount'));
    review.ask({ subAccount, name: list.find((s) => s.subAccount === subAccount)?.name ?? subAccount, asset: coin, amount: exact });
  }

  async function send({ subAccount, asset: coin, amount: exact }: SubAccountMove) {
    const of = `${subAccount}|${coin}|${exact}`;
    if (!draft.current || draft.current.of !== of) draft.current = { id: draftId(Date.now(), (counter.current += 1)), of };
    const moveKey = keys.ownMove(owner, draft.current.id);
    const answer = await run(
      { kind: 'sub_account_transfer', subAccount, direction: 'into_sub_account', asset: coin, amount: exact, moveKey },
      { actionKey: moveKey },
    ).catch((): ActionResult => ({ kind: 'unknown', clientOrderId: null, nonce: null }));
    if (!keepsDraft(answer)) draft.current = null;
    setResult(answer);
    onMoved();
  }

  const list = subs.data?.value ?? [];
  return (
    <section className="lt-panel" aria-label={t('Sub-accounts')} data-testid="venue-sub-accounts">
      <h2 className="lt-panel-title">{t('Sub-accounts')}</h2>
      <p className="lt-quiet">{t('Sub-accounts why')}</p>
      {isNotOffered(subs.failure) ? (
        <p className="lt-quiet" data-line="not-published">
          {t('Sub-accounts not published')}
        </p>
      ) : subs.failure ? (
        <p className="lt-note lt-note-bad" role="alert" data-refusal={subs.failure.code}>
          {t('Sub-accounts not offered', { detail: subs.failure.message })}
        </p>
      ) : null}
      {subs.data && list.length === 0 ? <p className="lt-quiet">{t('No sub-accounts')}</p> : null}
      {list.map((s) => (
        <SubAccountBalances key={s.subAccount} owner={owner} subAccount={s.subAccount} name={s.name} />
      ))}
      {subs.data ? (
        <>
          <label className="lt-field">
            <span>{t('Sub-account name')}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} aria-label={t('Sub-account name')} />
          </label>
          <Button tone="secondary" onClick={() => void open()}>
            {t('Open sub-account')}
          </Button>
        </>
      ) : null}
      {list.length > 0 && balances && !coin ? (
        <p className="lt-quiet" data-line="no-coin-to-move">
          {t('No coin to move')}
        </p>
      ) : list.length > 0 ? (
        <>
          <label className="lt-field">
            <span>{t('Sub-account')}</span>
            <select value={chosen || list[0]!.subAccount} onChange={(e) => setChosen(e.target.value)} aria-label={t('Sub-account')}>
              {list.map((s) => (
                <option key={s.subAccount} value={s.subAccount}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="lt-field">
            <span>{t('Move asset')}</span>
            <select value={coin ?? ''} onChange={(e) => setAsset(e.target.value)} aria-label={t('Move asset')}>
              {coins.map((one) => (
                <option key={one} value={one}>
                  {isFuturesBalance(one) ? `${coinName(one)} · ${t('Perp account')}` : one}
                </option>
              ))}
            </select>
          </label>
          <label className="lt-field">
            <span>{t('Move amount')}</span>
            <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label={t('Move amount')} />
          </label>
          <Button tone="primary" disabled={review.busy} onClick={move}>
            {t('Move to sub-account')}
          </Button>
          {review.sheet}
        </>
      ) : null}
      {(problem ?? review.problem) ? (
        <p className="lt-note lt-note-bad" role="alert">
          {problem ?? review.problem}
        </p>
      ) : null}
      <OutcomeLine result={result} owner={owner} />
    </section>
  );
}

function SubAccountBalances({ owner, subAccount, name }: { owner: string; subAccount: string; name: string }) {
  const { t } = venueCopy.useCopy();
  const venue = useVenueApi();
  const read = useVenueRead((signal) => venue.balances(owner, signal, subAccount), `sb:${owner}:${subAccount}`, VENUE_POLL_MS);
  const rows = read.data?.value ?? [];
  return (
    <div data-testid="venue-sub-account" data-sub-account={subAccount}>
      <h3>{t('Sub-account balances', { name })}</h3>
      {rows.length > 0 ? (
        <BalanceTable label={t('Sub-account balances', { name })} rows={rows} />
      ) : read.data ? (
        <p className="lt-quiet">{t('No balances')}</p>
      ) : null}
      <AsOfLine of={read.data} />
    </div>
  );
}
