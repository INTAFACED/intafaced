import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Icon, LinkKey, Pick, PickSelect, RowName, SearchInput, Stats, Tag, Workspace, type Stat, Press } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/activity.css';
import { useSearchField } from '../../../shared/search-entry';
import { dayIn } from '../../../shared/time';
import { dec, str } from '../../../data/decimal';
import { AmountText, KindMark } from './activity-app';
import { ActivityNoteField } from './ActivityNoteField';
import { EntryAmount, factLines, factsOf, placeWord, wherefrom, type EntryView } from './ActivityEntry';
import type { Narrow } from './ActivityFilters';
import { detailHref } from './activity-detail';
import { activityDeskCopy } from './activity-desk-copy';
import { amountIn, CHIPS, monthFigures, moneyText, type Chip, type Entry } from './activity-entries';
import type { ActivityFilters } from './activity-filter';
import { activityPageCopy } from './activity-page-copy';
import type { When } from './activity-time';
import { viewHref } from './activity-view';
import type { Section } from './ActivityTable';
import { coinHref } from './deps';
import { NO_FIGURE } from '../../../shared/money';
import { PracticeMark } from '../../../shared/PracticeMark';

const DAY = 86_400_000;
const DAYS = 30;
const RELATED = 6;
const ROW_STEP = new Map(Object.entries({ ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }));

type Money = (value: string | null | undefined, sign: '+' | '−') => string;
type Option = { readonly value: string; readonly label: string; readonly disabled?: boolean };

const CHIP_WORD = { all: 'All', trades: 'Trades', orders: 'Orders', deposits: 'Deposits', transfers: 'Transfers', fees: 'Fees' } as const;
const BAR_KIND = { trades: 'trade', orders: 'trade', deposits: 'move', transfers: 'pay', fees: 'fee' } as const;

export function useSlashSearch(field: { current: HTMLInputElement | null }) {
  useSearchField((by) => (by === 'slash' ? field.current : null));
}

const intoView = (row: HTMLTableRowElement | null) => row?.scrollIntoView({ block: 'center' });

function orderOf(entry: Entry): string | null {
  const detail = entry.line?.detail;
  return (detail?.kind === 'trade' || detail?.kind === 'order' ? detail.order : entry.group?.main.orderId) ?? null;
}

export function DeskSummary({
  title,
  words,
  aside,
  monthTitle,
  figures,
  unit,
  money,
  counts,
  entries,
  counted = 'ready',
  dayOf,
  now,
  zone,
  connect,
  partial,
  older,
}: {
  title: string;
  words: string;
  aside: string;
  monthTitle: string;
  figures: { in: string | null; out: string | null; fees: string | null } | null;
  unit: string;
  money: Money;
  counts: Readonly<Record<Chip, string>>;
  entries: readonly Entry[];
  counted?: 'ready' | 'reading' | 'unread';
  dayOf: (iso: string) => When;
  now: number;
  zone: Parameters<typeof dayIn>[1];
  connect: boolean;
  partial: boolean;
  older: boolean;
}) {
  const { t } = activityPageCopy.useCopy();
  const { t: d } = activityDeskCopy.useCopy();
  const known = figures !== null && figures.in !== null && figures.out !== null && figures.fees !== null;
  const net = known ? str((dec(figures.in) ?? 0n) - (dec(figures.out) ?? 0n) - (dec(figures.fees) ?? 0n)) : null;
  const items: Stat[] = [
    {
      key: 'in',
      label: t('Money in, {unit}', { unit }),
      value: <span className="app-mask">{money(figures?.in, '+')}</span>,
      trend: figures?.in && /[1-9]/.test(figures.in) ? 'gain' : undefined,
    },
    { key: 'out', label: t('Money out, {unit}', { unit }), value: <span className="app-mask">{money(figures?.out, '−')}</span> },
    { key: 'fees', label: t('Fees, {unit}', { unit }), value: <span className="app-mask">{money(figures?.fees, '−')}</span> },
    {
      key: 'net',
      label: d('Net', { unit }),
      value: <span className="app-mask">{net === null ? NO_FIGURE : money(net.replace(/^-/, ''), net.startsWith('-') ? '−' : '+')}</span>,
      trend: net === null || !/[1-9]/.test(net) ? undefined : net.startsWith('-') ? 'loss' : 'gain',
    },
    { key: 'records', label: d('Records read'), value: counts.all, sub: older ? d('Older unread') : undefined },
  ];
  return (
    <section className="ws-pane act-top" aria-labelledby="act-title">
      <header className="ws-head">
        <h1 className="app-title" id="act-title">
          {title}
          <PracticeMark />
        </h1>
        <span className="ws-sub">{words}</span>
        <div className="ws-tools">
          <span>{aside}</span>
        </div>
      </header>
      <div className="ws-body act-topbody">
        <section className="act-month" aria-label={monthTitle} data-testid="money-month">
          <h2 className="act-cap">{monthTitle}</h2>
          <Stats items={items} label={monthTitle} />
          {known && !partial ? null : (
            <p className="act-note">
              {connect
                ? d('Not connected')
                : partial
                  ? d('Some sources unread')
                  : figures !== null
                    ? d('Month unreported')
                    : d('Month words')}
            </p>
          )}
        </section>
        <DayBars entries={entries} counted={counted} dayOf={dayOf} now={now} zone={zone} />
      </div>
    </section>
  );
}

function DayBars({
  entries,
  counted,
  dayOf,
  now,
  zone,
}: {
  entries: readonly Entry[];
  counted: 'ready' | 'reading' | 'unread';
  dayOf: (iso: string) => When;
  now: number;
  zone: Parameters<typeof dayIn>[1];
}) {
  const { t } = activityPageCopy.useCopy();
  const { t: d } = activityDeskCopy.useCopy();
  const days = Array.from({ length: DAYS }, (_, back) => dayIn(new Date(now - (DAYS - 1 - back) * DAY).toISOString(), zone));
  const counts = new Map(days.map((day) => [day, { trade: 0, move: 0, pay: 0, fee: 0, other: 0 }]));
  for (const entry of entries) {
    const slot = counts.get(dayOf(entry.at).key);
    if (slot) slot[entry.chip ? BAR_KIND[entry.chip] : 'other'] += 1;
  }
  const totals = days.map((day) => Object.values(counts.get(day)!).reduce((a, b) => a + b, 0));
  const top = Math.max(1, ...totals);
  const sum = totals.reduce((a, b) => a + b, 0);
  const busiest = days[totals.indexOf(Math.max(...totals))]!;
  const busy = entries.find((entry) => dayOf(entry.at).key === busiest);
  const summary =
    counted === 'reading'
      ? t('Reading')
      : counted === 'unread'
        ? t('Couldn’t load')
        : sum === 0
          ? d('Days none')
          : d('Days chart words', { count: String(sum), day: busy ? dayOf(busy.at).day : busiest });
  return (
    <figure className="act-days" aria-label={d('Days chart')}>
      <figcaption>
        <span className="act-cap">{d('Days chart')}</span>
        <span className="act-note">{summary}</span>
      </figcaption>
      <div className="act-bars" role="img" aria-label={summary}>
        {days.map((day, index) => {
          const slot = counts.get(day)!;
          return (
            <span key={day} className="act-bar" data-today={index === DAYS - 1 || undefined}>
              {(['trade', 'move', 'pay', 'fee', 'other'] as const).map((kind) =>
                slot[kind] > 0 ? <i key={kind} data-kind={kind} style={{ blockSize: `${(slot[kind] / top) * 100}%` }} /> : null,
              )}
            </span>
          );
        })}
      </div>
      <ul className="act-legend" aria-hidden="true">
        <li data-kind="trade">{t('Trades')}</li>
        <li data-kind="move">{t('Deposits')}</li>
        <li data-kind="pay">{t('Transfers')}</li>
        <li data-kind="fee">{t('Fees')}</li>
        {[...counts.values()].some((slot) => slot.other > 0) ? <li data-kind="other">{d('Other kind')}</li> : null}
      </ul>
    </figure>
  );
}

export function DeskKinds({
  chip,
  counts,
  onChoose,
  tools,
  reveal,
}: {
  chip: Chip;
  counts: Readonly<Record<Chip, string>>;
  onChoose: (next: Chip) => void;
  tools: ReactNode;
  reveal: (strip: HTMLDivElement | null) => void;
}) {
  const { t } = activityPageCopy.useCopy();
  return (
    <div className="ws-tabs act-kinds" ref={reveal}>
      <div role="group" aria-label={t('Kind')} data-testid="money-tabs">
        {CHIPS.map((id) => (
          <Press key={id} aria-pressed={id === chip} aria-label={t(CHIP_WORD[id])} onClick={() => onChoose(id)}>
            {t(CHIP_WORD[id])}
            <small>{counts[id]}</small>
          </Press>
        ))}
      </div>
      <div className="ws-tools">{tools}</div>
    </div>
  );
}

export function DeskFilters({
  narrow,
  accounts,
  assets,
  years,
  onMore,
  field,
  shown,
  before,
  chosen,
}: {
  narrow: Narrow;
  accounts: readonly Option[];
  assets: readonly string[];
  years: readonly string[];
  onMore: () => void;
  field: { current: HTMLInputElement | null };
  shown: number | null;
  before: number;
  chosen: ReactNode;
}) {
  const { t } = activityPageCopy.useCopy();
  const { t: d } = activityDeskCopy.useCopy();
  const { filters, asset, onFilters, onAsset, onClear } = narrow;
  const left = shown === null ? 0 : Math.max(0, before - shown);
  const said =
    shown === null
      ? null
      : left > 0
        ? d('Shown of', { shown: String(shown), total: String(before) })
        : before === 0
          ? d('Kind none read')
          : d('All shown', { count: String(before) });
  const set = (next: Partial<ActivityFilters>) => onFilters({ ...filters, ...next });
  return (
    <div className="act-filters">
      <form role="search" aria-label={t('Search activity')} onSubmit={(event) => event.preventDefault()}>
        <label className="act-search">
          <Icon name="search" small />
          <SearchInput
            ref={(input) => {
              field.current = input;
            }}
            role="searchbox"
            aria-label={t('Search activity')}
            aria-keyshortcuts="/"
            value={filters.q}
            placeholder={t('Search activity')}
            onChange={(event) => set({ q: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && filters.q) {
                event.preventDefault();
                set({ q: '' });
              }
            }}
          />
          <kbd aria-hidden="true">/</kbd>
        </label>
        <PickSelect
          label={t('In or out')}
          value={filters.dir}
          set={filters.dir !== 'all'}
          options={[
            { value: 'all', label: t('All') },
            { value: 'in', label: t('Money in') },
            { value: 'out', label: t('Money out') },
          ]}
          onChange={(value) => set({ dir: value === 'in' || value === 'out' ? value : 'all' })}
        />
        <PickSelect
          label={t('Account')}
          value={filters.accountId}
          set={filters.accountId !== ''}
          options={accounts}
          onChange={(accountId) => set({ accountId })}
        />
        <PickSelect
          label={t('Asset')}
          value={asset ?? ''}
          set={asset !== null}
          options={[{ value: '', label: t('Any') }, ...assets.map((value) => ({ value, label: value }))]}
          onChange={(value) => onAsset(value || null)}
        />
        <PickSelect
          label={t('Year')}
          value={filters.year}
          set={filters.year !== ''}
          options={[
            { value: '', label: t('Any') },
            ...years.map((value) => ({ value, label: value })),
            { value: 'tax-year', label: t('Tax year option'), disabled: true },
          ]}
          onChange={(year) => set({ year })}
        />
        <Pick icon="filter" value={t('More')} onPress={onMore} />
      </form>
      <p className="act-left" role="status" aria-live="polite" data-testid="money-left-out" data-left={left}>
        {said === null ? null : <span className="app-num">{said}</span>}{' '}
        {shown !== null && left > 0 ? (
          <>
            <span>{d('Left out', { count: String(left) })}</span>
            <LinkKey onPress={onClear}>{d('Clear all')}</LinkKey>
          </>
        ) : null}
      </p>
      {chosen}
    </div>
  );
}

function feeText(entry: Entry, unit: string, t: (key: 'Fee none' | 'Fee unknown') => string): string {
  if (entry.fees === null) return t('Fee unknown');
  const shown = entry.fees.filter((fee) => (dec(fee.amount) ?? 0n) !== 0n);
  if (shown.length === 0) return t('Fee none');
  return shown.map((fee) => (fee.asset === unit ? moneyText(fee.amount) : amountIn(fee.amount, fee.asset))).join(' · ');
}

function dayTotals(entries: readonly Entry[], unit: string) {
  let incoming = 0n;
  let outgoing = 0n;
  let fees = 0n;
  let unreported = 0;
  for (const entry of entries) {
    const one = monthFigures([entry], unit);
    if (one.in === null || one.out === null || one.fees === null) unreported += 1;
    incoming += dec(one.in ?? '0') ?? 0n;
    outgoing += dec(one.out ?? '0') ?? 0n;
    fees += dec(one.fees ?? '0') ?? 0n;
  }
  return {
    in: str(incoming),
    out: str(outgoing),
    fees: str(fees),
    net: unreported > 0 ? null : str(incoming - outgoing - fees),
    unreported,
  };
}

export function DeskTable({
  entries,
  sections,
  chosen,
  show,
  unit,
  hidden,
  whenOf,
  money,
  partial,
  more,
  onOpen,
}: {
  entries: readonly Entry[];
  sections: readonly Section[] | null;
  chosen: string | null;
  show: string | null;
  unit: string;
  hidden: boolean;
  whenOf: (iso: string) => When;
  money: Money;
  partial: boolean;
  more: boolean;
  onOpen: (id: string) => void;
}) {
  const { t } = activityPageCopy.useCopy();
  const { t: d } = activityDeskCopy.useCopy();
  const table = useRef<HTMLTableElement>(null);
  const groups: { id: string; head: ReactNode; entries: readonly Entry[] }[] = sections
    ? sections.map((section) => ({
        id: section.id,
        head: (
          <span className="act-dayname">
            <b>{section.name}</b>
            {section.words ? <span>{section.words}</span> : null}
          </span>
        ),
        entries: section.entries,
      }))
    : [];
  if (!sections)
    for (const entry of entries) {
      const when = whenOf(entry.at);
      const last = groups.at(-1);
      if (last && last.id === when.key) (last.entries as Entry[]).push(entry);
      else groups.push({ id: when.key, head: null, entries: [entry] });
    }
  const step = (event: KeyboardEvent<HTMLTableElement>) => {
    const by = ROW_STEP.get(event.key);
    if (by === undefined || event.metaKey || event.ctrlKey || event.altKey) return;
    const order = groups.flatMap((group) => group.entries);
    if (order.length === 0) return;
    event.preventDefault();
    const at = order.findIndex((entry) => entry.id === chosen);
    const next = order[Math.min(order.length - 1, Math.max(0, at < 0 ? 0 : at + by))]!;
    onOpen(next.id);
    table.current?.querySelector<HTMLElement>(`tr[data-entry="${CSS.escape(next.id)}"] [data-testid="money-act__title"]`)?.focus();
  };
  const lastGroup = groups.at(-1)?.id;
  return (
    <table ref={table} data-testid="money-table" className="act-table" onKeyDown={step} aria-label={t('All activity')}>
      <thead>
        <tr>
          <th scope="col">{d('Time')}</th>
          <th scope="col">{t('What')}</th>
          <th scope="col">{t('Account')}</th>
          <th scope="col" data-num="">
            {t('Amount, {unit}', { unit })}
          </th>
          <th scope="col" data-num="">
            {d('Fee')}
          </th>
          <th scope="col">{t('Status')}</th>
          <th scope="col">{d('Ref')}</th>
        </tr>
      </thead>
      {groups.map((group) => {
        const totals = sections ? null : dayTotals(group.entries, unit);
        const first = whenOf(group.entries[0]!.at);
        const cut = !sections && more && group.id === lastGroup;
        return (
          <tbody key={group.id}>
            <tr className="act-day" data-testid={sections ? 'money-tax-group' : undefined} data-effect={sections ? group.id : undefined}>
              <th colSpan={7} scope="rowgroup">
                <span className="act-dayrow">
                  {group.head ?? (
                    <span className="act-dayname">
                      <b>{first.day}</b>
                      <span>{d('Day records', { count: String(group.entries.length) })}</span>
                    </span>
                  )}
                  {sections ? null : hidden ? (
                    <span className="act-daysum app-mask">••••</span>
                  ) : totals === null ? (
                    <span className="act-daysum">{d('Day unknown')}</span>
                  ) : (
                    <span className="act-daysum app-num">
                      {cut || partial ? <span>{d('Day so far')}</span> : null}
                      {totals.unreported > 0 ? <span>{d('Day unreported', { count: String(totals.unreported) })}</span> : null}
                      {/[1-9]/.test(totals.in) ? <span data-trend="gain">{d('Day in', { amount: money(totals.in, '+') })}</span> : null}
                      {/[1-9]/.test(totals.out) ? <span>{d('Day out', { amount: money(totals.out, '−') })}</span> : null}
                      {/[1-9]/.test(totals.fees) ? <span>{d('Day fees', { amount: money(totals.fees, '−') })}</span> : null}
                      {totals.net === null ? null : (
                        <b data-trend={!/[1-9]/.test(totals.net) ? undefined : totals.net.startsWith('-') ? 'loss' : 'gain'}>
                          {d('Day net', {
                            amount: money(totals.net.replace(/^-/, ''), totals.net.startsWith('-') ? '−' : '+'),
                            unit,
                          })}
                        </b>
                      )}
                    </span>
                  )}
                </span>
              </th>
            </tr>
            {group.entries.map((entry) => (
              <DeskRow
                key={entry.id}
                entry={entry}
                when={whenOf(entry.at)}
                unit={unit}
                hidden={hidden}
                chosen={entry.id === chosen}
                show={entry.id === show}
                withDay={sections !== null}
                onOpen={onOpen}
              />
            ))}
          </tbody>
        );
      })}
    </table>
  );
}

function DeskRow({
  entry,
  when,
  unit,
  hidden,
  chosen,
  show,
  withDay,
  onOpen,
}: {
  entry: Entry;
  when: When;
  unit: string;
  hidden: boolean;
  chosen: boolean;
  show: boolean;
  withDay: boolean;
  onOpen: (id: string) => void;
}) {
  const { t } = activityPageCopy.useCopy();
  const { t: d } = activityDeskCopy.useCopy();
  const tail = ` ${unit}`;
  const settled = entry.state === 'completed' || entry.state === 'pending';
  const amount = settled && entry.said.endsWith(tail) ? entry.said.slice(0, -tail.length) : entry.said;
  const order = orderOf(entry);
  const fee = feeText(entry, unit, d);
  return (
    <tr
      ref={show ? intoView : undefined}
      data-testid="money-act"
      data-entry={entry.id}
      data-kind={entry.kind}
      data-type={entry.chip ?? 'other'}
      data-source={entry.source}
      data-ref={entry.ref}
      data-order={order ?? undefined}
      data-state={entry.state}
      aria-selected={chosen}
      onClick={() => onOpen(entry.id)}
    >
      <td data-testid="money-act__time" className="act-time">
        <time dateTime={entry.at}>
          <span className={withDay ? undefined : 'app-sr'}>{when.day}, </span>
          {when.time}
        </time>
      </td>
      <td className="act-what">
        <KindMark icon={entry.icon} />
        <RowName testId="money-act__title" current={chosen} onPress={() => onOpen(entry.id)}>
          {entry.title}
        </RowName>
        <span data-testid="money-act__sub" className="act-sub">
          {entry.detail ? (hidden ? '••••' : entry.detail) : null}
        </span>
      </td>
      <td className="act-place">
        <span data-testid="money-act__source" data-source={entry.source}>
          {placeWord(entry.place, t)}
        </span>
      </td>
      <td data-testid="money-act__amount" data-num="" data-held={settled ? undefined : ''}>
        <AmountText
          value={amount}
          hidden={hidden}
          gain={entry.sign === '+'}
          direction={entry.sign === '+' ? 'in' : entry.sign === '−' ? 'out' : undefined}
        />
      </td>
      <td data-num="" className="act-fee" data-fee={entry.fees === null ? 'unknown' : undefined}>
        {hidden ? '••••' : fee}
      </td>
      <td data-testid="money-act__status" className="act-status">
        <span
          data-state={entry.state}
          data-testid={entry.state === 'set_aside' ? 'money-act__hold' : entry.state === 'completed' ? 'money-act__done' : undefined}
        >
          {entry.status}
        </span>
        {entry.note ? (
          <span className="act-notemark" role="img" aria-label={t('Has a note')}>
            <Icon name="note" small />
          </span>
        ) : null}
      </td>
      <td className="act-ref">
        <code>{entry.ref.length > 12 ? `${entry.ref.slice(0, 5)}…${entry.ref.slice(-4)}` : entry.ref}</code>
      </td>
    </tr>
  );
}

export function RecordPane({
  view,
  related,
  whenOf,
  unit,
  onOpen,
  onFollow,
  onReady,
}: {
  view: EntryView;
  related: readonly Entry[];
  whenOf: (iso: string) => When;
  unit: string;
  onOpen: (id: string) => void;
  onFollow?: (href: string) => void;
  onReady?: (panel: HTMLElement) => void;
}) {
  const { t } = activityPageCopy.useCopy();
  const { t: d } = activityDeskCopy.useCopy();
  const { entry, when, zone, hidden } = view;
  const order = orderOf(entry);
  const lines = factLines(view, t, factsOf(entry, hidden));
  const id = entry.line?.entry?.id ?? entry.group?.id ?? null;
  return (
    <section
      className="ws-pane act-record"
      aria-label={t('Entry')}
      data-testid="money-entry"
      data-entry={entry.id}
      ref={(el) => {
        if (el) onReady?.(el);
      }}
      onClickCapture={(event) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        const href = event.target instanceof Element ? event.target.closest('a')?.getAttribute('href') : null;
        if (href) onFollow?.(href);
      }}
    >
      <header className="ws-head">
        <span className="act-cap">{d('Record')}</span>
        <div className="ws-tools">
          <Tag>{entry.status}</Tag>
        </div>
      </header>
      <div className="ws-body">
        <div className="act-recordhead">
          <KindMark icon={entry.icon} />
          <h2 className="app-head">{entry.title}</h2>
        </div>
        <p className="act-recordfig">
          <EntryAmount entry={entry} hidden={hidden} />
        </p>
        <dl className="ws-pairs act-facts">
          <div>
            <dt>{d('When')}</dt>
            <dd>
              {when.day}, {when.time} {zone}
            </dd>
          </div>
          <div>
            <dt>{d('Where')}</dt>
            <dd>{wherefrom(view, t)}</dd>
          </div>
          {lines.map((line, index) => (
            <div key={index}>
              <dt>{line.label}</dt>
              <dd>{line.value}</dd>
            </div>
          ))}
        </dl>
        <div className="act-recordlinks">
          {id ? (
            <a href={detailHref({ id })}>
              {d('Open full record')}
              <Icon name="chev" small />
            </a>
          ) : null}
          {entry.coin ? (
            <a href={viewHref('trades', entry.coin)}>
              {d('Every trade in', { coin: entry.coin })}
              <Icon name="chev" small />
            </a>
          ) : null}
          {entry.coin ? (
            <a href={coinHref(entry.coin)}>
              {t('{coin}, its page', { coin: entry.coin })}
              <Icon name="chev" small />
            </a>
          ) : null}
        </div>
      </div>
      <section className="act-related" aria-label={d('Related')}>
        <h3 className="act-cap">{d('Related')}</h3>
        {related.length === 0 ? (
          <p className="act-note">{d('Related none')}</p>
        ) : (
          (['order', 'coin'] as const).map((why) => {
            const rows = related.filter((one) => (order !== null && orderOf(one) === order ? 'order' : 'coin') === why);
            if (rows.length === 0) return null;
            const name = why === 'order' ? d('Same order') : d('Same coin in', { coin: entry.coin ?? '' });
            return (
              <div key={why} className="act-relgroup">
                <span className="act-relwhy" aria-hidden="true">
                  {name}
                </span>
                <div role="list" aria-label={name}>
                  {rows.map((one) => {
                    const w = whenOf(one.at);
                    const tail = ` ${unit}`;
                    const said = one.said.endsWith(tail) ? one.said.slice(0, -tail.length) : one.said;
                    return (
                      <div role="listitem" key={one.id}>
                        <Press onClick={() => onOpen(one.id)} data-related={why}>
                          <span className="act-reltime">
                            {w.day}, {w.time}
                          </span>
                          <span className="act-relname">{one.title}</span>
                          <span className="app-num app-mask" data-trend={one.sign === '+' && !hidden ? 'gain' : undefined}>
                            {hidden ? '••••' : said}
                          </span>
                        </Press>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
      </section>
      {hidden ? null : (
        <div className="act-recordnote">
          <ActivityNoteField
            key={entry.id}
            id={entry.line?.entry?.id ?? entry.group?.main.id ?? entry.id}
            note={entry.note}
            onSaved={view.onNote}
            keepDraft
          />
        </div>
      )}
    </section>
  );
}

export function relatedOf(entry: Entry, rows: readonly Entry[]): Entry[] {
  const order = orderOf(entry);
  const others = rows.filter((one) => one.id !== entry.id);
  const sameOrder = order === null ? [] : others.filter((one) => orderOf(one) === order);
  const sameCoin = entry.coin === null ? [] : others.filter((one) => one.coin === entry.coin && !sameOrder.includes(one));
  const near = (one: Entry) => Math.abs(Date.parse(one.at) - Date.parse(entry.at));
  return [...sameOrder, ...sameCoin.sort((a, b) => near(a) - near(b))].slice(0, RELATED);
}

export function DeskExports({ month, onExport, onStatement }: { month: string; onExport: () => void; onStatement: () => void }) {
  const { t } = activityPageCopy.useCopy();
  return (
    <section className="ws-pane act-exports" aria-labelledby="act-exports" data-testid="money-exports">
      <header className="ws-head">
        <h2 className="app-head" id="act-exports">
          {t('Statements and exports')}
        </h2>
      </header>
      <ul className="ws-body">
        <li>
          <Press onClick={onExport}>
            <Icon name="deposit" small />
            <span>
              <b>{t('Export CSV')}</b>
              <small>{t('Export words')}</small>
            </span>
            <Icon name="chev" small />
          </Press>
        </li>
        <li>
          <Press onClick={onStatement}>
            <Icon name="receipt" small />
            <span>
              <b>{t('Statement, {month}', { month })}</b>
              <small>{t('Statement words')}</small>
            </span>
            <Icon name="chev" small />
          </Press>
        </li>
      </ul>
    </section>
  );
}

export function DeskFrame({ children, side, label }: { children: ReactNode; side: ReactNode; label: string }) {
  const { t: d } = activityDeskCopy.useCopy();
  return (
    <Workspace label={label} side={side} sideLabel={d('Record')} testId="if-money">
      {children}
    </Workspace>
  );
}

export function DeskLedger({
  head,
  children,
  foot,
  keys,
  read,
}: {
  head: ReactNode;
  children: ReactNode;
  foot: ReactNode;
  keys: boolean;
  read: 'all' | 'some';
}) {
  const { t } = activityPageCopy.useCopy();
  const { t: d } = activityDeskCopy.useCopy();
  return (
    <section
      className="ws-pane act-ledger"
      data-fill=""
      data-flush=""
      aria-label={t('All activity')}
      data-testid="money-card"
      data-read={read}
    >
      {head}
      <div className="ws-body">{children}</div>
      {foot || keys ? (
        <footer className="ws-foot act-foot">
          <span className="act-foothint">{keys ? d('Keys hint') : null}</span>
          {foot}
        </footer>
      ) : null}
    </section>
  );
}
