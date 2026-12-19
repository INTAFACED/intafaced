import { useState } from 'react';
import {
  ChipGroup,
  DayField,
  Door,
  Field,
  Fields,
  Icon,
  Key,
  Pick,
  PickSelect,
  RemoveChip,
  Row,
  Rows,
  SearchBox,
  Sheet,
  Switch,
  TextField,
  OnlyOn,
} from '@intafaced/ui/app';
import { usePreferences } from '../../../shared/preferences';
import { useNamedAccounts } from './portfolio-source';
import { PeriodTotals } from './PeriodTotals';
import { ADDRESS_MAX, ADDRESS_MIN, rangeProblem, type ActivityFilters } from './activity-filter';
import { VENUE_ACCOUNT, WALLET_ACCOUNT } from './activity-sources';
import type { T } from './activity-entries';
import { activityPageCopy } from './activity-page-copy';
import { dayOf } from './activity-time';
import { viewHref } from './activity-view';

type Option = { readonly value: string; readonly label: string; readonly disabled?: boolean };
export type Narrow = {
  readonly filters: ActivityFilters;
  readonly asset: string | null;
  readonly onFilters: (next: ActivityFilters) => void;
  readonly onAsset: (asset: string | null) => void;
  readonly onClear: () => void;
};

const TAX_YEAR_UNSET = 'portfolio.tax_year_start_unset';
const dayWords = (date: string): string => dayOf(`${date}T12:00:00Z`, 'UTC');
const dayAndYear = (date: string): string => (/^\d{4}-\d\d-\d\d$/.test(date) ? `${dayWords(date)} ${date.slice(0, 4)}` : '');

export function useAccountOptions(bySource: boolean, t: T): readonly Option[] {
  const accounts = useNamedAccounts();
  const named = accounts.status === 'ready' ? accounts.data.map((account) => ({ value: account.id, label: account.name })) : [];
  return bySource
    ? [
        { value: '', label: t('All') },
        { value: WALLET_ACCOUNT, label: t('Wallet') },
        { value: VENUE_ACCOUNT, label: t('Trading') },
        { value: 'main', label: t('Spending') },
        ...named,
      ]
    : [{ value: '', label: t('All') }, { value: 'main', label: t('Main') }, ...named];
}

const directions = (t: T): readonly Option[] => [
  { value: 'all', label: t('All') },
  { value: 'in', label: t('Money in') },
  { value: 'out', label: t('Money out') },
];

export function FilterRow({
  narrow,
  accounts,
  assets,
  years,
  onMore,
}: {
  narrow: Narrow;
  accounts: readonly Option[];
  assets: readonly string[];
  years: readonly string[];
  onMore: () => void;
}) {
  const { t } = activityPageCopy.useCopy();
  const { filters, asset, onFilters, onAsset } = narrow;
  return (
    <form className="app-filters" role="search" aria-label={t('Search activity')} onSubmit={(event) => event.preventDefault()}>
      <SearchBox label={t('Search activity')} value={filters.q} onChange={(q) => onFilters({ ...filters, q })} />
      <OnlyOn on="desktop">
        <span className="app-actpicks">
          <PickSelect
            label={t('In or out')}
            value={filters.dir}
            options={directions(t)}
            onChange={(value) => onFilters({ ...filters, dir: value as ActivityFilters['dir'] })}
          />
          <PickSelect
            label={t('Account')}
            value={filters.accountId}
            options={accounts}
            onChange={(accountId) => onFilters({ ...filters, accountId })}
          />
          <PickSelect
            label={t('Asset')}
            value={asset ?? ''}
            options={[{ value: '', label: t('Any') }, ...assets.map((value) => ({ value, label: value }))]}
            onChange={(value) => onAsset(value || null)}
          />
          <PickSelect
            label={t('Year')}
            value={filters.year}
            options={[
              { value: '', label: t('Any') },
              ...years.map((value) => ({ value, label: value })),
              { value: 'tax-year', label: t('Tax year option'), disabled: true },
            ]}
            onChange={(year) => onFilters({ ...filters, year })}
          />
          <Pick icon="filter" value={t('More')} onPress={onMore} />
        </span>
      </OnlyOn>
      <OnlyOn on="phone">
        <span>
          <Pick icon="filter" value={t('Filters')} onPress={onMore} />
        </span>
      </OnlyOn>
    </form>
  );
}

export function FilterChips({ narrow, accounts }: { narrow: Narrow; accounts: readonly Option[] }) {
  const { t } = activityPageCopy.useCopy();
  const { filters, asset, onFilters, onAsset } = narrow;
  const on: { id: string; label: string; off: () => void }[] = [];
  const add = (id: string, label: string, off: () => void) => on.push({ id, label, off });
  if (asset) add('asset', asset, () => onAsset(null));
  if (filters.accountId)
    add('account', accounts.find((one) => one.value === filters.accountId)?.label ?? t('Account'), () =>
      onFilters({ ...filters, accountId: '' }),
    );
  if (filters.dir !== 'all') add('dir', t(filters.dir === 'in' ? 'Money in' : 'Money out'), () => onFilters({ ...filters, dir: 'all' }));
  if (filters.from) add('from', t('From day', { day: dayWords(filters.from) }), () => onFilters({ ...filters, from: '' }));
  if (filters.to) add('to', t('To day', { day: dayWords(filters.to) }), () => onFilters({ ...filters, to: '' }));
  if (filters.year) add('year', filters.year, () => onFilters({ ...filters, year: '' }));
  if (filters.address.trim()) add('address', filters.address.trim(), () => onFilters({ ...filters, address: '' }));
  if (filters.hasNote) add('note', t('With a note'), () => onFilters({ ...filters, hasNote: false }));
  if (filters.sort === 'asc') add('sort', t('Oldest first'), () => onFilters({ ...filters, sort: 'desc' }));
  if (on.length === 0) return null;
  return (
    <div className="app-filters app-actchosen" data-testid="money-chosen-filters">
      {on.map(({ id, label, off }) => (
        <RemoveChip key={id} label={t('Remove {filter}', { filter: label })} onRemove={off}>
          {label}
        </RemoveChip>
      ))}
    </div>
  );
}

export function RangeFields({ filters, onFilters }: Pick2) {
  const { t } = activityPageCopy.useCopy();
  const { timeZone } = usePreferences();
  const problem = rangeProblem(filters, timeZone);
  return (
    <>
      <Fields two>
        <DayField
          label={t('From')}
          value={filters.from}
          words={dayAndYear(filters.from)}
          empty={t('Any date')}
          onChange={(from) => onFilters({ ...filters, from })}
        />
        <DayField
          label={t('To')}
          value={filters.to}
          words={dayAndYear(filters.to)}
          empty={t('Any date')}
          onChange={(to) => onFilters({ ...filters, to })}
        />
      </Fields>
      {problem ? (
        <span className="app-label app-t2" role="alert">
          {problem === 'order' ? t('Range order') : t('Range bad')}
        </span>
      ) : null}
    </>
  );
}

type Pick2 = { filters: ActivityFilters; onFilters: (next: ActivityFilters) => void };

export function FiltersSheet({
  narrow,
  accounts,
  assets,
  years,
  count,
  trading,
  onClose,
}: {
  narrow: Narrow;
  accounts: readonly Option[];
  assets: readonly string[];
  years: readonly string[];
  count: string;
  trading: boolean;
  onClose: () => void;
}) {
  const { t } = activityPageCopy.useCopy();
  const { filters, asset, onFilters, onAsset, onClear } = narrow;
  const [address, setAddress] = useState(filters.address);
  const short = address.trim() !== '' && address.trim().length < ADDRESS_MIN;
  const year = (value: string, name: string, words?: string) => (
    <li key={value || 'any'}>
      <Row
        size="one"
        name={name}
        onPress={() => onFilters({ ...filters, year: value })}
        trailing={
          <>
            {words ? <span className="app-label app-t2">{words}</span> : null}
            {filters.year === value ? <Icon name="check" small /> : null}
          </>
        }
      />
    </li>
  );
  return (
    <Sheet
      title={t('Filters')}
      onClose={onClose}
      test={false}
      foot={
        <div className="app-actfoot">
          <Key
            variant="grey"
            onClick={() => {
              setAddress('');
              onClear();
              onClose();
            }}
          >
            {t('Clear')}
          </Key>
          <span className="app-grow" />
          <Key variant="lime" onClick={onClose}>
            {t('Show results', { count })}
          </Key>
        </div>
      }
    >
      <Field label={t('Money in or out')}>
        <ChipGroup
          label={t('Money in or out')}
          options={directions(t).map(({ value, label }) => ({ id: value, label }))}
          chosen={filters.dir}
          onChoose={(dir) => onFilters({ ...filters, dir: dir as ActivityFilters['dir'] })}
        />
      </Field>
      <Field label={t('Account')}>
        <ChipGroup
          scroll
          label={t('Account')}
          options={accounts.map(({ value, label }) => ({ id: value, label }))}
          chosen={filters.accountId}
          onChoose={(accountId) => onFilters({ ...filters, accountId })}
        />
      </Field>
      <Field label={t('Asset')}>
        <ChipGroup
          scroll
          label={t('Asset')}
          options={[{ id: '', label: t('Any') }, ...assets.map((id) => ({ id, label: id }))]}
          chosen={asset ?? ''}
          onChoose={(value) => onAsset(value || null)}
        />
      </Field>
      <RangeFields filters={filters} onFilters={onFilters} />
      {filters.from && filters.to ? <PeriodTotals filters={filters} /> : null}
      <Field label={t('Year')}>
        <div className="app-box app-actone">
          <Rows label={t('Year')}>
            {year('', t('Any year'))}
            {years.map((value) => year(value, value, t('Calendar year, UTC')))}
            <li>
              <Row name={t('Tax year')} sub={t('Tax year unset')} trailing={<span className="app-actmono app-t3">{TAX_YEAR_UNSET}</span>} />
            </li>
          </Rows>
        </div>
      </Field>
      <TextField
        label={t('Withdrawal address')}
        type="search"
        value={address}
        placeholder={t('Any address')}
        autoComplete="off"
        spellCheck={false}
        maxLength={ADDRESS_MAX}
        hint={short ? t('Address short', { min: String(ADDRESS_MIN) }) : undefined}
        onChange={(event) => {
          setAddress(event.target.value);
          onFilters({ ...filters, address: event.target.value });
        }}
      />
      <div className="app-box">
        <Rows>
          <li>
            <Row
              size="one"
              name={t('Only lines with a note')}
              trailing={
                <Switch
                  checked={filters.hasNote}
                  label={t('Only lines with a note')}
                  onChange={(hasNote) => onFilters({ ...filters, hasNote })}
                />
              }
            />
          </li>
          <li>
            <Row
              size="one"
              name={t('Newest first')}
              trailing={
                <Switch
                  checked={filters.sort === 'desc'}
                  label={t('Newest first')}
                  onChange={(newest) => onFilters({ ...filters, sort: newest ? 'desc' : 'asc' })}
                />
              }
            />
          </li>
        </Rows>
      </div>
      <Field label={t('Look closer')}>
        <div className="app-box">
          <Rows label={t('Look closer')}>
            <li>
              <Row name={t('Every trade')} sub={t('Every trade words')} href={viewHref('trades', asset)} chevron />
            </li>
            <li>
              <Row name={t('Every order')} sub={t('Every order words')} href={viewHref('orders')} chevron />
            </li>
            {trading ? (
              <li>
                <Row name={t('Where from')} sub={t('Where from words')} href={viewHref('sources')} chevron />
              </li>
            ) : null}
          </Rows>
        </div>
      </Field>
    </Sheet>
  );
}

export function BackToActivity() {
  const { t } = activityPageCopy.useCopy();
  return (
    <div className="app-c12">
      <Door href="/money/activity">{t('Back to activity')}</Door>
    </div>
  );
}
