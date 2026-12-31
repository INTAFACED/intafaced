/** This room draws one answer, on the same reading as the receipt. */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { Night } from '../../night';
import { shortName } from '../../night/sums';
import { Icon, Mark } from './art';
import { Asset } from './asset';
import { Reading, Empty } from './before';
import { Sheet } from './dialog';
import { Receipt, Uncertain } from './missing';
import './night.css';
import { Picture } from './picture';
import { Rows } from './rows';
import { Until } from './tools';
import { useAnswer, useShown } from './use-night';
import { Verdict } from './verdict';
import { keys } from '../../base/keys';

export const NAME = 'Can I walk away?';
interface Props {
  night: Night;
  whose: ReactNode;
  change?(): void;
  example?(): void;
}
export function NightRoom({ night, whose, change, example }: Props) {
  const answer = useAnswer(night);
  const nights = useShown(night, 'nights');
  const pending = useShown(night, 'pending');
  const history = useShown(night, 'history');
  const checked = useShown(night, 'checked');
  const orders = useShown(night, 'orders');
  const { clock } = useShown(night, 'until');
  const [coin, select] = useState<string | null>(null);
  const [day, pick] = useState<number | null>(null);
  const [sheet, show] = useState<string | null>(null);
  const title = example || !answer ? NAME : `${answer.words} ${NAME}`;
  useEffect(() => {
    document.title = title;
  }, [title]);

  const rows = answer?.rows ?? [];
  const row = rows.find((r) => r.market === (coin ?? answer?.why[0]?.market)) ?? rows[0];
  const shown = rows.find((r) => r.market === sheet);
  const complete = checked !== null && checked.positions === rows.length;
  const breakpoint = rows.length === 1 ? '(min-width: 1141px)' : '(min-width: 2700px)';
  const [inspector, setWide] = useState(() => matchMedia(breakpoint).matches);
  useEffect(() => {
    const device = matchMedia(breakpoint);
    const update = () => setWide(device.matches);
    update();
    device.addEventListener('change', update);
    return () => device.removeEventListener('change', update);
  }, [breakpoint]);
  const choose = useCallback(
    (market: string) => {
      select(market);
      if (!inspector) show(market);
      else document.querySelector('.book .asset')?.scrollIntoView({ block: 'nearest' });
    },
    [inspector],
  );

  /** What stands here is no longer how the account is now. */
  const old = answer === null || answer.doubts.some((d) => d.what === 'old' || d.id.startsWith('lost:'));
  useEffect(() => {
    if (old || !shown || inspector) show(null);
  }, [old, shown, inspector]);
  const waiting =
    old || !checked || !complete
      ? 'I need a current reading before I can replay the past.'
      : !rows.length
        ? 'There are no open positions to replay.'
        : null;
  const level = (id: string) => answer?.why.find((reason) => reason.market === id)?.price ?? null;
  const repairs = !example && answer?.is === 'not yet' && !old ? answer.why : [];
  const replay = old ? null : nights;
  const goToDay = (d: number) => {
    pick(d);
    show(null);
    requestAnimationFrame(() => {
      const target = document.getElementById('sample');
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'nearest' });
    });
  };
  return (
    <>
      {!example && (
        <header>
          <div className="brand">
            <Mark size={21} />
            <h1>{NAME}</h1>
          </div>
          <button type="button" className="change" aria-label="Change address" aria-keyshortcuts="Meta+k Control+k" onClick={change}>
            <Icon of="search" size={14} />
            {whose}
            <kbd>{keys('mod K')}</kbd>
            <Icon of="down" size={13} />
          </button>
          <div className="tools">
            <span className="read-only">
              <Icon of="eye" size={14} /> Read only
            </span>
            <Until night={night} />
          </div>
        </header>
      )}
      <main className={(answer?.is.replace(' ', '-') ?? 'reading') + (old ? ' old' : '')}>
        <Verdict night={night} answer={answer} example={!!example} complete={complete} old={old}>
          {example ? whose : null}
        </Verdict>
        {example && (
          <section className="band example">
            <Until night={night} />
            <p>This example checks a public fund’s positions. It can’t see the manager’s trading permissions.</p>
            <button type="button" className="secondary" onClick={example}>
              Open this fund <Icon of="right" />
            </button>
          </section>
        )}
        {answer === null && <Reading pending={pending} />}
        {answer && !!answer.doubts.length && !example && <Uncertain answer={answer} know={() => night.know()} />}
        {answer?.is === 'empty' && <Empty history={history} />}
        {answer && orders && (
          <div className={rows.length === 1 ? 'book single' : 'book'}>
            <Rows
              answer={answer}
              nights={replay}
              orders={orders}
              chosen={inspector && !old ? (row?.market ?? null) : null}
              choose={choose}
              clock={clock}
              complete={complete}
              old={old}
              repairs={repairs}
            />
            {inspector && row && !old && <Asset row={row} nights={waiting ? null : replay} pick={goToDay} repair={level(row.market)} />}
          </div>
        )}
        {answer && checked && answer.is !== 'empty' && (
          <Picture nights={replay} rows={rows} day={day} pick={pick} later={!!replay && replay.from > Date.now()} waiting={waiting} />
        )}
        <Receipt checked={checked} nights={replay} answer={answer} old={old} />
      </main>
      {shown && !old && (
        <Sheet title={shortName(shown.market) + ' position'} close={() => show(null)}>
          <Asset row={shown} nights={waiting ? null : replay} pick={goToDay} repair={level(shown.market)} />
        </Sheet>
      )}
    </>
  );
}
