import { useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ChipGroup,
  Col,
  ErrLine,
  Figures,
  Icon,
  Key,
  Lines,
  Note,
  PageHead,
  PLine,
  LinkKey,
  Panel,
  Row,
  Rows,
  Sheet,
  Skel,
  Switch,
  OnlyOn,
  PaneEmpty,
  useAppProduct,
} from '@intafaced/ui/app';
import { BANK_ACTIVITY_TAX_EFFECTS } from '@intafaced/contracts/bank-activity-procedures';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { useRestart } from '../../../shared/chart-binding';
import { classifyRefusal } from '../../../data/refusal-codes';
import type { Refused } from '../../../data/types';
import { keyOf } from '../../../shared/object-key';
import { useEventListener, useWhenSet } from '../../../shared/outside';
import { usePreferences } from '../../../shared/preferences';
import { useResource, type Resource } from '../../../shared/resource';
import { useReveal } from '../../../shared/reveal';
import { heldLevelWords, uiCopy } from '../../../shared/ui-copy';
import { useSession } from '../../session';
import { StateNote } from './activity-app';
import { EntryPanel, EntrySheet, placeWord } from './ActivityEntry';
import { ActivityEmpty, ConnectNote, DeskEmpty, OnItsWay, useArriving } from './ActivityEmpty';
import {
  DeskExports,
  DeskFilters,
  DeskFrame,
  DeskKinds,
  DeskLedger,
  DeskSummary,
  DeskTable,
  RecordPane,
  relatedOf,
  useSlashSearch,
} from './ActivityDesk';
import { FilterChips, FilterRow, FiltersSheet, RangeFields, useAccountOptions, type Narrow } from './ActivityFilters';
import { ActivityTable, type Section } from './ActivityTable';
import { StatementSheet } from './StatementSheet';
import { useActivityExport, type Exporter } from './activity-export';
import { CHIPS, inChip, keepEntry, monthFigures, isMoney, moneyText, type Chip, type Entry, type Place, type T } from './activity-entries';
import { hasFilters, NO_FILTERS, rangeProblem, type ActivityFilters } from './activity-filter';
import { activityDeskCopy } from './activity-desk-copy';
import { activityPageCopy } from './activity-page-copy';
import type { ActivityVisit } from './activity-return';
import type { Covered } from './wallet-transfers';
import { dayOf, monthName, monthOf, whenOf, zoneWord } from './activity-time';
import { assetFromSearch, entryFromSearch, fillFromSearch, ledgerEmpty, tabFromSearch, tabHref, type Tab } from './activity-view';
import { moneyCopy } from './copy';
import { dec, navigate, refusalCopy, roundScaled, toFixedString, type ActivityFeed } from './deps';
import { lastFullMonth } from './statement-model';
import { NO_FIGURE } from '../../../shared/money';
import { PracticeMark } from '../../../shared/PracticeMark';

const PAGE = 50;
const WANT_ROWS = 10;
const AUTO_PAGES = 4;
const MONTH_PAGES = 10;

export type BoardRead = {
  readonly entries: readonly Entry[];
  readonly state: 'reading' | 'ready' | 'unread' | { readonly refused: Refused };
  /** The accounts that couldn't be read in full. One that isn't open yet is not among them. */
  readonly unread: readonly Place[];
  /** The networks of the wallet that failed to answer, when the wallet is among `unread` and others did answer. */
  readonly unreadNetworks?: readonly string[];
  /** The networks of the wallet nothing here reads. */
  readonly elsewhere?: readonly string[];
  /** The networks of the wallet where only some coins were looked for, and only since a day. */
  readonly covered?: readonly Covered[];
  readonly part: boolean;
  readonly retry: () => void;
  readonly feed: ActivityFeed | null;
  readonly asOf: string | null;
  readonly narrowed: boolean;
  readonly fees?: readonly Entry[];
  readonly connect: boolean;
  readonly refused?: Refused | null;
};

const CHIP_WORD = { all: 'All', trades: 'Trades', orders: 'Orders', deposits: 'Deposits', transfers: 'Transfers', fees: 'Fees' } as const;
const chipOf = (tab: Tab): Chip => (tab === 'ledger' ? 'all' : tab);

const EFFECTS = ['income', 'disposal', 'neutral'] as const;
const EFFECT_WORD = { income: 'Income', disposal: 'Disposal', neutral: 'Neutral' } as const;
const EFFECT_WORDS = { income: 'Income words', disposal: 'Disposal words', neutral: 'Neutral words' } as const;
type Effect = (typeof EFFECTS)[number];

function effectOf(entry: Entry, effects: Readonly<Record<string, string>> | null): string | null {
  const effect = entry.taxKind === null ? null : effects?.[entry.taxKind]?.trim() || null;
  const detail = entry.line?.detail;
  const bought = detail?.kind === 'trade' ? detail.side === 'buy' : entry.sign === '−';
  const buys = (entry.kind === 'trade' || entry.kind === 'convert') && bought && isMoney(entry.money.asset);
  return effect === 'disposal' && buys ? 'neutral' : effect;
}
const effectName = (effect: string | null, t: T): string =>
  effect === null ? t('Not set') : (EFFECTS as readonly string[]).includes(effect) ? t(EFFECT_WORD[effect as Effect]) : effect;

function sectionsOf(rows: readonly Entry[], effects: Readonly<Record<string, string>>, t: T): Section[] {
  const by = new Map<string | null, Entry[]>();
  for (const entry of rows) {
    const effect = effectOf(entry, effects);
    by.set(effect, [...(by.get(effect) ?? []), entry]);
  }
  const order = [...EFFECTS, ...[...by.keys()].filter((one) => one !== null && !(EFFECTS as readonly string[]).includes(one)), null];
  return order.flatMap((effect) => {
    const entries = by.get(effect);
    if (!entries) return [];
    const known = effect !== null && (EFFECTS as readonly string[]).includes(effect) ? (effect as Effect) : null;
    return [
      {
        id: effect ?? 'unset',
        name: effectName(effect, t),
        words: known ? t(EFFECT_WORDS[known]) : effect === null ? t('Not set words') : null,
        entries,
      },
    ];
  });
}

/** With an account unread, only money that was seen is known: a zero may just be what is missing. */
function knownPart(figures: ReturnType<typeof monthFigures>): ReturnType<typeof monthFigures> {
  const seen = (value: string | null) => (value !== null && /[1-9]/.test(value) ? value : null);
  return { in: seen(figures.in), out: seen(figures.out), fees: seen(figures.fees) };
}

export function ActivityBoard({
  search,
  read,
  filters,
  onFilters,
  bySource,
  test,
  unit,
  csv,
  onNote,
  returning = null,
  remember,
  notice = null,
}: {
  search: string;
  read: BoardRead;
  filters: ActivityFilters;
  onFilters: (next: ActivityFilters) => void;
  bySource: boolean;
  test: boolean;
  unit: string;
  csv: (rows: readonly Entry[]) => { count: number; make: () => string };
  onNote: (id: string, text: string) => void;
  returning?: ActivityVisit | null;
  remember?: (visit: ActivityVisit) => void;
  notice?: ReactNode;
}) {
  const { t } = activityPageCopy.useCopy();
  const { t: d } = activityDeskCopy.useCopy();
  const { api } = useSession();
  const { hideBalances: hidden, timeZone } = usePreferences();
  const wide = useAppProduct() === 'desktop';
  const [sheet, setSheet] = useState<'filters' | 'export' | 'statement' | null>(null);
  const [byTax, setByTax] = useState(returning?.byTax ?? false);
  const [limit, setLimit] = useState(returning?.limit ?? PAGE);
  const [picked, setPicked] = useState<string | null>(returning?.entry ?? null);
  const focus = useRef(returning?.href);
  const searchField = useRef<HTMLInputElement | null>(null);
  useSlashSearch(searchField);

  const chip = chipOf(tabFromSearch(search));
  const asset = assetFromSearch(search);
  const fill = fillFromSearch(search);
  const linked = entryFromSearch(search);
  const { entries, feed } = read;
  const bad = rangeProblem(filters, timeZone) !== null;
  const asked = bad ? { ...filters, from: '', to: '' } : filters;
  const matching = entries.filter((entry) => keepEntry(entry, asked, timeZone, asset));
  const inKind = (id: Chip) =>
    id === 'fees' && read.fees
      ? read.fees.filter((entry) => keepEntry(entry, asked, timeZone, asset))
      : matching.filter((entry) => inChip(entry, id));
  const rows = inKind(chip);
  const narrowed = chip !== 'all' || asset !== null || hasFilters({ ...filters, sort: 'desc' });

  const key = JSON.stringify([chip, asset, filters]);
  const [was, setWas] = useState(key);
  const pages = useRef(0);
  if (was !== key) {
    setWas(key);
    setLimit(PAGE);
    setPicked(null);
    focus.current = undefined;
    pages.current = 0;
  }
  useEventListener(typeof window === 'undefined' ? null : window, 'popstate', () => {
    if (location.pathname !== '/money/activity' || !entryFromSearch(location.search)) return;
    setPicked(null);
    onFilters(NO_FILTERS);
  });
  const now = Date.now();
  const month = monthOf(new Date(now).toISOString(), timeZone);
  const oldest = feed?.items.at(-1)?.postedAt ?? null;
  const monthOpen = feed !== null && feed.hasMore && (oldest === null || monthOf(oldest, timeZone) >= month);
  const partial = read.unread.length > 0;
  const everything = read.state === 'ready' && !partial && !read.connect;
  const whole = everything && !read.narrowed && !monthOpen;
  const monthPages = useRef(0);
  const lookedFor = useRef(0);
  useWhenSet(useRestart([key, rows.length, feed]), (generation) => {
    if (lookedFor.current === generation || !feed) return;
    lookedFor.current = generation;
    if (!feed.hasMore || feed.loadingMore || feed.moreFailed) return;
    if (monthOpen && !read.narrowed && monthPages.current < MONTH_PAGES) {
      monthPages.current += 1;
      feed.loadMore();
      return;
    }
    if (!narrowed || rows.length >= WANT_ROWS || pages.current >= AUTO_PAGES) return;
    pages.current += 1;
    feed.loadMore();
  });

  const filled =
    fill || linked ? (rows.find((entry) => (fill !== null && entry.fills.includes(fill)) || entry.id === linked)?.id ?? null) : null;
  const target = (wide && picked) || filled;
  const reach = target ? Math.max(limit, rows.findIndex((entry) => entry.id === target) + 1) : limit;
  const shown = rows.slice(0, reach);
  const open = picked ?? filled ?? (wide ? (shown[0]?.id ?? null) : null);
  const entry = open === '' ? null : (shown.find((one) => one.id === open) ?? null);

  const taxRead = useResource((signal) => api.call(BANK_ACTIVITY_TAX_EFFECTS, {}, { signal }), 'activity-tax-effects');
  const effects = taxRead.resource.status === 'ready' ? taxRead.resource.data.effects : null;

  const words = { today: t('Today'), yesterday: t('Yesterday') };
  const when = (iso: string) => whenOf(iso, timeZone, words, now);
  const money = (value: string | null | undefined, sign: '+' | '−') =>
    value === null || value === undefined
      ? NO_FIGURE
      : hidden
        ? '••••'
        : `${/^0*(\.0*)?$/.test(value) ? '' : sign}${moneyText(toFixedString(roundScaled(dec(value) ?? 0n, 2), 2))}`;
  const zone = zoneWord(timeZone, now);
  const monthTitle = t('so far', { month: monthName(month) });
  const kept = useRef<ReturnType<typeof monthFigures> | null>(null);
  const thisMonth = (at: string) => monthOf(at, timeZone) === month;
  if (whole) kept.current = monthFigures(entries, unit, thisMonth);
  const readMonth = partial && !read.narrowed && !read.connect && !monthOpen && read.state === 'ready';
  const figures = kept.current ?? (readMonth ? knownPart(monthFigures(entries, unit, thisMonth)) : null);
  const unreadPlace = (place: Place) =>
    place === 'wallet' && read.unreadNetworks?.length ? `${placeWord(place, t)} (${read.unreadNetworks.join(', ')})` : placeWord(place, t);
  const unreadWords = partial ? d('Some sources unread', { places: read.unread.map(unreadPlace).join(', ') }) : null;
  const elsewhere = (
    <>
      {read.elsewhere?.length ? (
        <p className="app-pline" data-testid="money-wallet-elsewhere">
          {t('Wallet unlisted', { networks: read.elsewhere.join(', ') })}
        </p>
      ) : null}
      {read.covered?.map(({ network, coins, since, partly }) => (
        <p key={network} className="app-pline" data-testid="money-wallet-covered">
          {t('Wallet coins since', { network, coins, day: dayOf(since, timeZone, now) })}
          {partly ? ` ${t('Wallet coin partly', { asset: partly })}` : null}
        </p>
      ))}
    </>
  );

  const onAsset = (next: string | null) => navigate(tabHref(chip, next));
  const clear = () => {
    onFilters(NO_FILTERS);
    if (narrowed) navigate(tabHref('all'));
  };
  const narrow: Narrow = { filters, asset, onFilters, onAsset, onClear: clear };
  const accounts = useAccountOptions(bySource, t);
  const assets = useMemo(() => {
    const seen = new Map<string, number>();
    for (const one of entries) for (const name of one.assets) seen.set(name, (seen.get(name) ?? 0) + 1);
    if (asset) seen.set(asset, seen.get(asset) ?? 0);
    const rank = (name: string) => (name === unit ? Infinity : (seen.get(name) ?? 0));
    return [...seen.keys()].sort((a, b) => rank(b) - rank(a) || a.localeCompare(b));
  }, [entries, asset, unit]);
  const nothing = ledgerEmpty(hasFilters(filters) ? 'filtered' : chip, asset, feed?.hasMore ?? false);
  const unseen = (feed?.hasMore ?? false) || read.narrowed;
  const years = useMemo(() => {
    const found = new Set([String(new Date().getUTCFullYear()), ...entries.map((one) => String(new Date(one.at).getUTCFullYear()))]);
    if (/^\d{4}$/.test(filters.year)) found.add(filters.year);
    if (unseen) for (let back = 1; back < 6; back += 1) found.add(String(new Date().getUTCFullYear() - back));
    return [...found].sort().reverse();
  }, [entries, filters.year, unseen]);

  const plus = feed?.hasMore ? '+' : '';
  const chipAndCounts = `${chip}:${CHIPS.map((id) => inKind(id).length).join()}${plus}`;
  const reveal = useReveal<HTMLElement>(chipAndCounts, { onMount: true, along: true });
  const file = csv(rows);
  const exporter = useActivityExport({ feed, count: file.count, make: file.make });
  const empty = read.state === 'ready' && entries.length === 0 && !read.part && !narrowed && !read.narrowed && !feed?.hasMore;
  const arriving = useArriving(empty);
  const coming = entries.filter((one) => one.source === 'venue' && one.kind === 'deposit' && one.state === 'confirming');

  const head = (
    <PageHead
      title={t('Activity')}
      words={bySource ? t('Words') : t('Words ledger')}
      lede={empty ? undefined : t('Lede')}
      aside={empty ? undefined : read.asOf ? t('Times in', { zone, time: when(read.asOf).time }) : t('Times only', { zone })}
    />
  );
  if (empty && wide)
    return (
      <DeskEmpty
        bySource={bySource}
        connect={read.connect}
        unit={unit}
        arriving={arriving}
        hidden={hidden}
        notice={notice}
        summary={
          <DeskSummary
            title={t('Activity')}
            words={bySource ? t('Words') : t('Words ledger')}
            aside={t('Times only', { zone })}
            monthTitle={monthTitle}
            figures={figures}
            unit={unit}
            money={money}
            counts={{ all: '0', trades: '0', orders: '0', deposits: '0', transfers: '0', fees: '0' }}
            entries={entries}
            dayOf={when}
            now={now}
            zone={timeZone}
            connect={read.connect}
            unread={null}
            older={false}
          />
        }
      />
    );
  if (empty)
    return (
      <>
        {head}
        {notice}
        <ActivityEmpty bySource={bySource} connect={read.connect} unit={unit} arriving={arriving} hidden={hidden} />
      </>
    );

  const paging =
    feed !== null && (feed.loadingMore || (narrowed && pages.current < AUTO_PAGES) || (monthOpen && monthPages.current < MONTH_PAGES));
  const searching =
    rows.length === 0 && feed !== null && feed.hasMore && pages.current < AUTO_PAGES && !feed.moreFailed && (!wide || paging);
  const view = entry
    ? { entry, when: when(entry.at), zone, tax: effects ? effectName(effectOf(entry, effects), t) : null, test, hidden, onNote }
    : null;

  let list: ReactNode;
  if (rows.length > 0)
    list = (
      <ActivityTable
        entries={shown}
        sections={byTax && effects ? sectionsOf(shown, effects, t) : null}
        chosen={wide ? (entry?.id ?? null) : null}
        show={focus.current && picked ? picked : filled}
        unit={unit}
        hidden={hidden}
        whenOf={when}
        onOpen={(id) => {
          focus.current = undefined;
          setPicked(id);
        }}
      />
    );
  else if (read.state === 'reading' || searching)
    list = (
      <div data-testid="money-reading" className="app-actreading">
        <Skel rows={8} label={t('Reading')} />
      </div>
    );
  else if (read.state === 'unread' || read.part)
    list = <StateNote kind="error" testId="money-state" title={t('Couldn’t load')} onRetry={read.retry} retryLabel={t('Try again')} />;
  else if (typeof read.state === 'object') {
    const refusal = refusalCopy(read.state.refused.code, read.state.refused);
    list = (
      <StateNote
        kind="refused"
        testId="money-state"
        title={refusal.title}
        body={
          refusal.reference ? (
            <>
              {refusal.body} <SupportRef reference={refusal.reference} />
            </>
          ) : (
            refusal.body
          )
        }
        action={refusal.action}
      />
    );
  } else if (read.connect && !narrowed) list = null;
  else
    list = (
      <div data-testid="money-state" data-kind="empty">
        <Note
          center
          tight
          name={t(nothing === 'more' ? 'Nothing so far' : 'Nothing matches')}
          keys={<LinkKey onPress={clear}>{t('Clear filters')}</LinkKey>}
        />
      </div>
    );

  const more = reach < rows.length || (feed?.hasMore ?? false);
  const loadMore = () => {
    if (feed?.loadingMore) return;
    if (rows.length <= reach) feed?.loadMore();
    setLimit(reach + PAGE);
  };
  const last = entries.reduce<string | null>((low, one) => (low === null || one.at < low ? one.at : low), null);
  const again = (onPress: () => void) => (
    <Key variant="quiet" onClick={onPress}>
      {t('Try again')}
    </Key>
  );
  const foot = feed?.moreFailed ? (
    <div data-testid="money-more">
      <ErrLine icon="refresh" action={again(loadMore)}>
        <span data-testid="money-more__note">{t('Load more failed')}</span>
      </ErrLine>
    </div>
  ) : read.part && rows.length > 0 ? (
    <ErrLine icon="refresh" action={again(read.retry)}>
      <span data-testid="money-unread">{t('Some unread')}</span>
    </ErrLine>
  ) : searching ? null : more ? (
    <div data-testid="money-more" className="app-errline app-errline--center">
      <LinkKey onPress={loadMore}>{t('Load more')}</LinkKey>
    </div>
  ) : rows.length > 0 && last && everything ? (
    <div data-testid="money-end" className="app-errline app-errline--center">
      <span className="app-label app-t2">{t('That’s everything', { day: dayOf(last, timeZone, now) })}</span>
    </div>
  ) : null;

  const sheets = (
    <>
      {!wide && view ? <EntrySheet {...view} onClose={() => setPicked('')} /> : null}
      {sheet === 'filters' ? (
        <FiltersSheet
          narrow={narrow}
          accounts={accounts}
          assets={assets}
          years={years}
          count={`${rows.length}${plus}`}
          trading={bySource}
          onClose={() => setSheet(null)}
        />
      ) : null}
      {sheet === 'export' ? (
        <ExportSheet
          filters={filters}
          onFilters={onFilters}
          count={`${file.count}${plus}`}
          named={[chip === 'all' ? null : t(CHIP_WORD[chip]), asset].filter((one) => one !== null)}
          exporter={exporter}
          lines={feed?.items.length ?? file.count}
          onClose={() => {
            exporter.cancel();
            setSheet(null);
          }}
        />
      ) : null}
      {sheet === 'statement' ? <StatementSheet onClose={() => setSheet(null)} /> : null}
    </>
  );
  const onFollow = (id: string, href: string) => remember?.({ entry: id, href, filters, byTax, limit: reach });
  const onReady = (panel: HTMLElement) => {
    if (!focus.current || panel.closest('[hidden], [inert]')) return;
    const link = Array.from(panel.querySelectorAll('a')).find((one) => one.getAttribute('href') === focus.current);
    if (!link) return;
    focus.current = undefined;
    if (document.activeElement === document.body || document.activeElement === document.getElementById('main')) link.focus();
  };
  if (wide) {
    const counted = read.state === 'ready';
    const counts = Object.fromEntries(CHIPS.map((id) => [id, counted ? String(inKind(id).length) : NO_FIGURE])) as Record<Chip, string>;
    const before = (chip === 'fees' && read.fees ? read.fees : entries.filter((one) => inChip(one, chip))).length;
    const statement = monthName(lastFullMonth(new Date(now)));
    const deskList =
      rows.length > 0 ? (
        <DeskTable
          entries={shown}
          sections={byTax && effects ? sectionsOf(shown, effects, t) : null}
          chosen={entry?.id ?? null}
          show={focus.current && picked ? picked : filled}
          unit={unit}
          hidden={hidden}
          whenOf={when}
          money={money}
          partial={partial || read.connect}
          more={more}
          onOpen={(id) => {
            focus.current = undefined;
            setPicked(id);
          }}
        />
      ) : (
        list
      );
    const record = view ? (
      <RecordPane
        key={keyOf(api)}
        view={view}
        related={relatedOf(view.entry, rows)}
        whenOf={when}
        unit={unit}
        onOpen={(id) => {
          focus.current = undefined;
          setPicked(id);
        }}
        onFollow={(href) => onFollow(view.entry.id, href)}
        onReady={onReady}
      />
    ) : picked && read.state !== 'reading' ? (
      <PaneEmpty>
        <span role="status">{t('Entry missing')}</span>
      </PaneEmpty>
    ) : null;
    return (
      <>
        <DeskFrame
          label={t('Activity')}
          side={
            <>
              {record}
              <DeskExports month={statement} onExport={() => setSheet('export')} onStatement={() => setSheet('statement')} />
              <TaxSwitch read={taxRead.resource} on={byTax} onChange={setByTax} />
            </>
          }
        >
          <DeskSummary
            title={t('Activity')}
            words={bySource ? t('Words') : t('Words ledger')}
            aside={read.asOf ? t('Times in', { zone, time: when(read.asOf).time }) : t('Times only', { zone })}
            monthTitle={monthTitle}
            figures={figures}
            unit={unit}
            money={money}
            counts={counts}
            entries={entries}
            counted={counted ? 'ready' : read.state === 'reading' ? 'reading' : 'unread'}
            dayOf={when}
            now={now}
            zone={timeZone}
            connect={read.connect}
            unread={unreadWords}
            older={plus !== ''}
          />
          {notice}
          {coming.map((one) => (
            <OnItsWay key={one.id} entry={one} hidden={hidden} />
          ))}
          <DeskLedger
            read={everything ? 'all' : 'some'}
            keys={rows.length > 0}
            foot={foot}
            head={
              <>
                <DeskKinds
                  chip={chip}
                  counts={counts}
                  onChoose={(next) => navigate(tabHref(next, asset))}
                  reveal={(strip) => reveal(strip?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? null)}
                  tools={
                    <>
                      <span className="app-num" data-testid="money-count">
                        {!counted ? NO_FIGURE : plus ? d('Read count', { count: String(rows.length) }) : rows.length}
                      </span>
                      <LinkKey onPress={() => setSheet('export')}>
                        <Icon name="deposit" small />
                        {t('Export CSV')}
                      </LinkKey>
                    </>
                  }
                />
                <DeskFilters
                  narrow={narrow}
                  accounts={accounts}
                  assets={assets}
                  years={years}
                  onMore={() => setSheet('filters')}
                  field={searchField}
                  shown={counted ? rows.length : null}
                  before={before}
                  chosen={<FilterChips narrow={narrow} accounts={accounts} />}
                />
              </>
            }
          >
            {deskList}
            {read.refused && typeof read.state !== 'object' ? <RefusedPart {...read.refused} /> : null}
            {elsewhere}
            {read.connect && read.state === 'ready' ? <ConnectNote /> : null}
          </DeskLedger>
        </DeskFrame>
        {sheets}
      </>
    );
  }

  return (
    <>
      {head}
      {notice}
      {coming.map((one) => (
        <OnItsWay key={one.id} entry={one} hidden={hidden} />
      ))}
      <Col>
        <section className="app-panel" aria-label={monthTitle} data-testid="money-month">
          <div className="app-panel__head">
            <h2 className="app-head">{monthTitle}</h2>
          </div>
          <Figures
            big
            label={monthTitle}
            items={[
              {
                label: t('Money in, {unit}', { unit }),
                value: (
                  <span className={figures?.in && !/^0*(\.0*)?$/.test(figures.in) ? 'app-mask app-gain' : 'app-mask'}>
                    {money(figures?.in, '+')}
                  </span>
                ),
              },
              { label: t('Money out, {unit}', { unit }), value: <span className="app-mask">{money(figures?.out, '−')}</span> },
              { label: t('Fees, {unit}', { unit }), value: <span className="app-mask">{money(figures?.fees, '−')}</span> },
            ]}
          />
          {unreadWords ? <PLine>{unreadWords}</PLine> : null}
        </section>
      </Col>
      <Col span={8}>
        <section className="app-panel" aria-label={t('All activity')} data-testid="money-card" data-read={everything ? 'all' : 'some'}>
          <div className="app-panel__head">
            <h2 className="app-head">
              {t('All activity')}
              <span className="app-panel__count" data-testid="money-count">
                {rows.length}
                {plus}
              </span>
              <OnlyOn on="phone">
                <span className="app-panel__count">{unit}</span>
              </OnlyOn>
              <PracticeMark />
            </h2>
            <OnlyOn on="desktop">
              <span>
                <LinkKey onPress={() => setSheet('export')}>
                  <Icon name="deposit" small />
                  {t('Export CSV')}
                </LinkKey>
              </span>
            </OnlyOn>
          </div>
          <div
            ref={(strip) => reveal(strip?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? null)}
            className="app-filters"
            data-testid="money-tabs"
          >
            <ChipGroup
              scroll
              label={t('Kind')}
              options={CHIPS.map((id) => ({
                id,
                label: t(CHIP_WORD[id]),
                name: t(CHIP_WORD[id]),
                count: `${inKind(id).length}${plus}`,
              }))}
              chosen={chip}
              onChoose={(next) => navigate(tabHref(next, asset))}
            />
          </div>
          <FilterRow narrow={narrow} accounts={accounts} assets={assets} years={years} onMore={() => setSheet('filters')} />
          <FilterChips narrow={narrow} accounts={accounts} />
          {list}
          {foot}
          {read.refused && typeof read.state !== 'object' ? <RefusedPart {...read.refused} /> : null}
          {elsewhere}
          {read.connect && read.state === 'ready' ? <ConnectNote /> : null}
        </section>
      </Col>
      <Col span={4} stack="col">
        {wide && view ? (
          <EntryPanel
            key={keyOf(api)}
            {...view}
            onFollow={(href) => remember?.({ entry: view.entry.id, href, filters, byTax, limit: reach })}
            onReady={(panel) => {
              if (!focus.current || panel.closest('[hidden], [inert]')) return;
              const link = Array.from(panel.querySelectorAll('a')).find((one) => one.getAttribute('href') === focus.current);
              if (!link) return;
              focus.current = undefined;
              if (document.activeElement === document.body || document.activeElement === document.getElementById('main')) link.focus();
            }}
          />
        ) : wide && picked && read.state !== 'reading' ? (
          <p role="status">{t('Entry missing')}</p>
        ) : null}
        <div className="app-actone">
          <Panel surface="ledger" title={t('Statements and exports')} testId="money-exports">
            <Rows>
              <li>
                <Row
                  lead={<Icon name="deposit" small />}
                  name={t('Export CSV')}
                  sub={t('Export words')}
                  onPress={() => setSheet('export')}
                  chevron
                />
              </li>
              <li>
                <Row
                  lead={<Icon name="receipt" small />}
                  name={t('Statement, {month}', { month: monthName(lastFullMonth(new Date(now))) })}
                  sub={t('Statement words')}
                  onPress={() => setSheet('statement')}
                  chevron
                />
              </li>
            </Rows>
          </Panel>
        </div>
        <TaxSwitch read={taxRead.resource} on={byTax} onChange={setByTax} />
      </Col>
      {sheets}
    </>
  );
}

function RefusedPart({ code, gap }: Refused) {
  const { t } = activityPageCopy.useCopy();
  const ui = uiCopy.useCopy().t;
  const refusal = refusalCopy(code, { gap });
  const waits = classifyRefusal(code) === 'verify';
  const held = gap && heldLevelWords(ui, gap.held);
  return (
    <div data-testid="money-refused-part">
      <ErrLine
        icon="lock"
        action={
          refusal.action ? (
            <Key variant="quiet" href={refusal.action.href}>
              {refusal.action.label}
            </Key>
          ) : undefined
        }
      >
        {!waits ? refusal.title : held ? `${t('Spending not open')} ${refusal.title}. ${held}` : t('Spending waits')}
        {refusal.reference && !waits ? (
          <>
            {' '}
            <SupportRef reference={refusal.reference} />
          </>
        ) : null}
      </ErrLine>
    </div>
  );
}

function SupportRef({ reference }: { reference: string }) {
  const { t } = activityPageCopy.useCopy();
  const [shown, setShown] = useState(false);
  return shown ? (
    <span className="app-t3" data-testid="money-state-ref">
      {reference}
    </span>
  ) : (
    <LinkKey onPress={() => setShown(true)}>{t('For support')}</LinkKey>
  );
}

type TaxRead = Resource<ProcedureOutput<typeof BANK_ACTIVITY_TAX_EFFECTS>>;

function TaxSwitch({ read, on, onChange }: { read: TaxRead; on: boolean; onChange: (on: boolean) => void }) {
  const { t } = activityPageCopy.useCopy();
  const { t: bank } = moneyCopy.useCopy();
  const label = t('Group by tax effect');
  const code = read.status === 'failed' ? (read.failure.code ?? null) : null;
  const refusal = code ? refusalCopy(code) : null;
  return (
    <section className="app-panel" aria-label={label} data-testid="money-tax-effects" data-code={code ?? undefined}>
      <Row size="one" lead={<Icon name="fees" small />} name={label} trailing={<Switch checked={on} onChange={onChange} label={label} />} />
      {on && read.status === 'failed' ? (
        <PLine>
          {refusal ? (code === 'portfolio.tax_effect_map_unset' ? bank('Tax effect unset body') : refusal.title) : t('Tax unread')}
        </PLine>
      ) : on && read.status === 'ready' && read.data.label === 'TEST' ? (
        <PLine>{t('Tax TEST')}</PLine>
      ) : null}
    </section>
  );
}

function ExportSheet({
  filters,
  onFilters,
  count,
  named,
  exporter,
  lines,
  onClose,
}: {
  filters: ActivityFilters;
  onFilters: (next: ActivityFilters) => void;
  count: string;
  named: readonly string[];
  exporter: Exporter;
  lines: number;
  onClose: () => void;
}) {
  const { t } = activityPageCopy.useCopy();
  const { t: bank } = moneyCopy.useCopy();
  const { state, count: saved } = exporter.said;
  const others = hasFilters({ ...filters, from: '', to: '', sort: 'desc' });
  return (
    <Sheet
      title={t('Export CSV')}
      onClose={onClose}
      test={false}
      foot={
        <div className="app-actfoot">
          <span className="app-label app-t2 app-grow">{t('One file')}</span>
          {state === 'loading' ? (
            <Key variant="quiet" onClick={exporter.cancel}>
              {bank('Export cancel')}
            </Key>
          ) : null}
          <Key variant="lime" aria-disabled={state === 'loading' || undefined} onClick={exporter.press}>
            <Icon name="deposit" small />
            {t('Export CSV')}
          </Key>
        </div>
      }
    >
      <p className="app-label app-t2">{t('Export sheet words')}</p>
      <RangeFields filters={filters} onFilters={onFilters} />
      <Lines
        lines={[
          { label: t('Lines'), value: count },
          { label: t('Filters'), value: [...named, ...(others ? [t('Filters')] : [])].join(', ') || t('Filters none') },
        ]}
      />
      <p className="app-label app-t2" role="status" aria-live="polite" data-testid="money-export-said">
        {state === 'loading'
          ? bank('Exporting', { count: lines })
          : state === 'done'
            ? bank('Export done', { count: saved })
            : state === 'nothing'
              ? bank('Export nothing')
              : state === 'failed'
                ? bank('Export failed')
                : ''}
      </p>
    </Sheet>
  );
}
