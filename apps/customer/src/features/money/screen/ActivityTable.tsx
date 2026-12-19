import { Fragment, useRef } from 'react';
import { Icon, RowName, OnlyOn } from '@intafaced/ui/app';
import { useWhenSet } from '../../../shared/outside';
import { AmountText, KindMark } from './activity-app';
import { placeWord } from './ActivityEntry';
import type { Entry } from './activity-entries';
import { activityPageCopy } from './activity-page-copy';
import type { When } from './activity-time';

export type Section = { readonly id: string; readonly name: string; readonly words: string | null; readonly entries: readonly Entry[] };

export function ActivityTable({
  entries,
  sections,
  chosen,
  show,
  unit,
  hidden,
  whenOf,
  onOpen,
}: {
  entries: readonly Entry[];
  sections: readonly Section[] | null;
  chosen: string | null;
  show: string | null;
  unit: string;
  hidden: boolean;
  whenOf: (iso: string) => When;
  onOpen: (id: string) => void;
}) {
  const { t } = activityPageCopy.useCopy();
  const days = entries.map((entry) => whenOf(entry.at).day);
  const row = (entry: Entry) => (
    <EntryRow
      key={entry.id}
      entry={entry}
      when={whenOf(entry.at)}
      hidden={hidden}
      unit={unit}
      chosen={entry.id === chosen}
      show={entry.id === show}
      onOpen={onOpen}
    />
  );
  return (
    <table data-testid="money-table" className="app-table app-actlist">
      <thead>
        <tr>
          <th scope="col" className="app-table__l">
            {t('What')}
          </th>
          <th scope="col" className="app-table__l">
            {t('When')}
          </th>
          <th scope="col">{t('Amount, {unit}', { unit })}</th>
          <th scope="col">{t('Status')}</th>
        </tr>
      </thead>
      <tbody>
        {sections
          ? sections.map((section) => (
              <Fragment key={section.id}>
                <tr className="app-actgroup" data-testid="money-tax-group" data-effect={section.id}>
                  <th colSpan={4} scope="rowgroup" className="app-actgroup__h">
                    <span className="app-daylabel">
                      <b>{section.name}</b>
                      {section.words ? <span>{section.words}</span> : null}
                    </span>
                  </th>
                </tr>
                {section.entries.map(row)}
              </Fragment>
            ))
          : entries.map((entry, at) => (
              <Fragment key={entry.id}>
                {days[at] === days[at - 1] ? null : (
                  <OnlyOn on="phone">
                    <tr className="app-actgroup">
                      <th colSpan={4} scope="rowgroup" className="app-actgroup__h">
                        <span className="app-daylabel">
                          <b>{days[at]}</b>
                        </span>
                      </th>
                    </tr>
                  </OnlyOn>
                )}
                {row(entry)}
              </Fragment>
            ))}
      </tbody>
    </table>
  );
}

function EntryRow({
  entry,
  when,
  hidden,
  unit,
  chosen,
  show,
  onOpen,
}: {
  entry: Entry;
  when: When;
  hidden: boolean;
  unit: string;
  chosen: boolean;
  show: boolean;
  onOpen: (id: string) => void;
}) {
  const { t } = activityPageCopy.useCopy();
  const at = useRef<HTMLTableRowElement>(null);
  useWhenSet(show || null, () => at.current?.scrollIntoView({ block: 'center' }));
  const tail = ` ${unit}`;
  const settled = entry.state === 'completed' || entry.state === 'pending';
  const amount = settled && entry.said.endsWith(tail) ? entry.said.slice(0, -tail.length) : entry.said;
  const { detail } = entry.line ?? {};
  const order = detail?.kind === 'trade' || detail?.kind === 'order' ? detail.order : entry.group?.main.orderId;
  return (
    <tr
      ref={at}
      data-testid="money-act"
      data-entry={entry.id}
      data-kind={entry.kind}
      data-type={entry.chip ?? 'other'}
      data-source={entry.source}
      data-ref={entry.ref}
      data-order={order ?? undefined}
      data-state={entry.state}
      className={chosen ? 'app-table__sel' : undefined}
      onClick={() => onOpen(entry.id)}
    >
      <td className="app-table__l app-actwhat">
        <span className="app-table__mk">
          <KindMark icon={entry.icon} />
          <span className="app-table__two">
            <RowName testId="money-act__title" current={chosen} onPress={() => onOpen(entry.id)}>
              {entry.title}
            </RowName>
            <span data-testid="money-act__sub" className="app-label app-t2 app-actsub">
              <span data-testid="money-act__source" data-source={entry.source} className="app-src">
                {placeWord(entry.place, t)}
              </span>
              <OnlyOn on="phone">
                <span> · {when.time}</span>
              </OnlyOn>
              {entry.also ? (
                <OnlyOn on="phone">
                  <span className="app-num"> · {hidden ? '••••' : entry.also}</span>
                </OnlyOn>
              ) : null}
              {entry.detail ? (
                <OnlyOn on="desktop">
                  <span> · {hidden ? '••••' : entry.detail}</span>
                </OnlyOn>
              ) : null}
            </span>
          </span>
        </span>
      </td>
      <OnlyOn on="desktop">
        <td data-testid="money-act__time" className="app-table__l app-t2">
          <time dateTime={entry.at}>
            {when.day}, {when.time}
          </time>
        </td>
      </OnlyOn>
      <td data-testid="money-act__amount" className={settled ? undefined : 'app-actheld'}>
        <AmountText
          value={amount}
          hidden={hidden}
          gain={entry.sign === '+'}
          direction={entry.sign === '+' ? 'in' : entry.sign === '−' ? 'out' : undefined}
        />
      </td>
      <td data-testid="money-act__status" className="app-t2">
        <span data-testid={entry.state === 'set_aside' ? 'money-act__hold' : entry.state === 'completed' ? 'money-act__done' : undefined}>
          {entry.status}
        </span>
        {entry.note ? (
          <span className="app-actnotemark" role="img" aria-label={t('Has a note')}>
            {' · '}
            <Icon name="note" small />
          </span>
        ) : null}
      </td>
    </tr>
  );
}
