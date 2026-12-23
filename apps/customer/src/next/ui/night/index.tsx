/** This room draws one answer, on the same reading as the watch and receipt. */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { Night } from '../../night';
import { shortName } from '../../night/sums';
import { Icon, Mark } from './art';
import { Asset } from './asset';
import { Reading, Empty } from './before';
import { Sheet } from './dialog';
import { Offer, Receipt, Repairs, Uncertain } from './missing';
import './night.css';
import { Picture } from './picture';
import { Rows } from './rows';
import { sound } from './sound';
import { Sound, Until, useHeard } from './tools';
import { useAnswer, useShown } from './use-night';
import { Verdict } from './verdict';
import { Report, Rings, Watching, useAlarm } from './watching';

export const NAME = 'Can I walk away?';
interface Props {
  night: Night;
  whose: ReactNode;
  change?(): void;
  example?(): void;
}
export function NightRoom({ night, whose, change, example }: Props) {
  const answer = useAnswer(night);
  const watch = useShown(night, 'watch');
  const nights = useShown(night, 'nights');
  const pending = useShown(night, 'pending');
  const history = useShown(night, 'history');
  const checked = useShown(night, 'checked');
  const orders = useShown(night, 'orders');
  const { clock } = useShown(night, 'until');
  const heard = useHeard(night);
  const [coin, select] = useState<string | null>(null);
  const [day, pick] = useState<number | null>(null);
  const [sheet, show] = useState<string | null>(null);
  const [readReport, dismiss] = useState<string | null>(null);
  const [note, say] = useState<string | null>(null);
  useAlarm(watch, example || !answer ? NAME : `${answer.words} ${NAME}`);
  const alert = watch.open.length > 0;
  const reportId = [watch.since, watch.ended].join();
  const report = !alert && watch.report !== null && reportId !== readReport;
  const regular = !alert && !report;
  const details = !!example || answer?.is === 'go' || answer?.is === 'ring';
  const rows = answer?.rows ?? [];
  const row = rows.find((r) => r.market === coin) ?? rows[0];
  const shown = rows.find((r) => r.market === sheet);
  const complete = checked !== null && checked.positions === rows.length;
  const choose = useCallback(
    (market: string) => {
      select(market);
      if (!details || !regular || matchMedia('(max-width: 1049px)').matches) show(market);
      else document.querySelector('#rail .asset')?.scrollIntoView({ block: 'nearest' });
    },
    [details, regular],
  );
  useEffect(() => {
    if (alert || !shown) show(null);
  }, [alert, shown]);
  useEffect(() => {
    say(null);
  }, [answer?.is]);
  const ring = async () => {
    if (sound.read() !== 'on' && !(await sound.turnOn())) {
      say('Allow sound for this page, then press again.');
      return;
    }
    night.ears(true);
    say(night.ring());
  };
  const state = alert ? 'alerting' : report ? 'morning' : (answer?.is.replace(' ', '-') ?? 'reading');
  /** What stands here is no longer how the account is now. */
  const old = answer === null || answer.doubts.some((d) => d.what === 'old' || d.id.startsWith('lost:'));
  const waiting =
    old || !checked || !complete
      ? 'I need a current reading before I can replay the past.'
      : !rows.length
        ? 'There are no open positions to replay.'
        : null;
  const level = (id: string) => answer?.why.find((reason) => reason.market === id)?.price ?? null;
  const trust = !!answer?.doubts.length && !example;
  const offer = regular && !example && answer?.is === 'not yet';
  const fixes = offer && answer.why.some((r) => r.what !== 'quiet');
  return (
    <>
      {!example && (
        <header>
          <div className="brand">
            <Mark />
            <h1>{NAME}</h1>
          </div>
          <div className="tools">
            <button type="button" className="change" aria-label="Change address" aria-keyshortcuts="Meta+k Control+k" onClick={change}>
              Change address
            </button>
            <Sound heard={heard} />
            <Until night={night} />
          </div>
        </header>
      )}
      <main className={state + (fixes ? ' repairs' : '')}>
        {regular && (
          <>
            <Verdict night={night} answer={answer} watchingSince={watch.on ? watch.since : null} example={!!example} complete={complete}>
              {whose}
            </Verdict>
            {answer === null ? (
              <Reading pending={pending} />
            ) : answer.is === 'empty' ? (
              <Empty history={history} />
            ) : (
              <Picture nights={nights} day={day} pick={pick} later={!!nights && nights.from > Date.now()} waiting={waiting} />
            )}
          </>
        )}
        {alert && <Rings watch={watch} rows={answer?.doubts.some((d) => d.what === 'old') ? [] : rows} gotIt={() => night.gotIt()} />}
        {report && <Report watch={watch} back={() => dismiss(reportId)} />}
        <aside id="rail">
          {regular && trust && answer && <Uncertain answer={answer} know={() => night.know()} />}
          {fixes && answer && <Repairs answer={answer} choose={choose} />}
          {regular && details && row && <Asset row={row} nights={nights} pick={pick} repair={level(row.market)} />}
          {example && (
            <section className="example">
              <p>This example checks a public fund’s positions. It can’t see the manager’s trading permissions.</p>
              <button type="button" className="secondary full" onClick={example}>
                Open this fund <Icon of="right" />
              </button>
            </section>
          )}
          {regular && !example && answer && answer.is !== 'cant tell' && (!watch.on || offer) && (
            <Offer answer={answer} clock={clock} ring={() => void ring()} sound={heard === 'on'} note={note} />
          )}
          {report && (
            <section>
              <div className="section-head">
                <h3>While you were away</h3>
                <Icon of="clock" />
              </div>
              <div className="kv">
                <span>Rings</span>
                <b>{watch.rang}</b>
              </div>
              <div className="kv">
                <span>Time watched</span>
                <b>{watch.watched} min</b>
              </div>
              <div className="kv">
                <span>Time blind</span>
                <b>{watch.missed} min</b>
              </div>
            </section>
          )}
          {watch.on && (
            <Watching watch={watch} sees={!old} heard={heard === 'on'} rings={answer?.rings ?? null} stop={() => night.stop()} />
          )}
          {!example && !answer && (
            <section>
              <h3>Waiting for Hyperliquid</h3>
              <p>I’ll give an answer when I can see the account and its orders.</p>
            </section>
          )}
          {!regular && !watch.on && (
            <section>
              <h3>Watch ended</h3>
              <p>The live answer keeps updating. You can start another watch there.</p>
            </section>
          )}
        </aside>
        {answer && orders && (
          <Rows
            answer={answer}
            nights={nights}
            orders={orders}
            chosen={details ? (row?.market ?? null) : null}
            choose={choose}
            clock={clock}
            complete={complete}
          />
        )}
        <Receipt checked={checked} nights={nights} answer={answer} />
      </main>
      {shown && !alert && (
        <Sheet title={shortName(shown.market) + ' position'} close={() => show(null)}>
          <Asset
            row={shown}
            nights={nights}
            pick={(d) => {
              pick(d);
              show(null);
            }}
            repair={level(shown.market)}
          />
        </Sheet>
      )}
    </>
  );
}
