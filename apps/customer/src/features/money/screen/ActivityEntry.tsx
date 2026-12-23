import { useState, type ReactNode } from 'react';
import { Door, Icon, Lines, PFig, Sheet, SmallIconKey, StatusWord, Tag } from '@intafaced/ui/app';
import { useInterval } from '../../../shared/outside';
import { ActivityNoteField } from './ActivityNoteField';
import { detailHref } from './activity-detail';
import { type Entry, type Place, shortRef, type T } from './activity-entries';
import { activityPageCopy } from './activity-page-copy';
import type { When } from './activity-time';
import { coinHref } from './deps';

const COIN_NAME: Readonly<Record<string, string>> = {
  BTC: 'Bitcoin',
  ETH: 'Ethereum',
  SOL: 'Solana',
  HYPE: 'Hyperliquid',
  LINK: 'Chainlink',
  AVAX: 'Avalanche',
  DOGE: 'Dogecoin',
};

export function placeWord(place: Place, t: T): string {
  switch (place) {
    case 'wallet':
      return t('Your wallet');
    case 'trading':
      return t('Trading account');
    case 'spending':
      return t('Spending account');
    case 'main':
      return t('Main account');
  }
}

function CopyRef({ value, what, t }: { value: string; what: string; t: T }) {
  const [done, setDone] = useState(false);
  useInterval(() => setDone(false), done ? 2_000 : null);
  return (
    <SmallIconKey
      icon={done ? 'check' : 'copy'}
      label={done ? t('Copied') : t('Copy {what}', { what: what.toLowerCase() })}
      onPress={() => {
        void navigator.clipboard?.writeText(value).then(
          () => setDone(true),
          () => undefined,
        );
      }}
    />
  );
}

export type EntryView = {
  entry: Entry;
  when: When;
  zone: string;
  tax: string | null;
  test: boolean;
  hidden: boolean;
  onNote: (id: string, text: string) => void;
};

const bankId = (entry: Entry): string | null => entry.line?.entry?.id ?? entry.group?.id ?? null;
const noteId = (entry: Entry): string => entry.line?.entry?.id ?? entry.group?.main.id ?? entry.id;

/** The account an entry is in. A coin that moved in the wallet itself also says on which network. */
export function accountOf(entry: Entry, t: T): string {
  const place = placeWord(entry.place, t);
  return entry.source === 'wallet' && entry.sourceName ? t('{place}, {venue}', { place, venue: entry.sourceName }) : place;
}

export function wherefrom({ entry }: EntryView, t: T): string {
  if (!entry.sourceName || entry.place === 'wallet') return accountOf(entry, t);
  const place = placeWord(entry.place, t);
  return t('{place}, {venue}', { place, venue: entry.sourceName });
}

export function factLines(view: EntryView, t: T, facts: readonly { label: string; value: ReactNode }[]) {
  const { entry, tax } = view;
  const id = bankId(entry);
  const label = t(entry.refLabel);
  const code = <code className="app-actmono">{shortRef(entry.ref)}</code>;
  return [
    ...facts,
    ...(tax ? [{ label: t('Tax effect'), value: tax }] : []),
    {
      label,
      value: (
        <span className="app-actref" data-testid="money-entry-ref" data-ref={entry.ref} title={entry.ref}>
          {id ? (
            <a href={detailHref({ id })} aria-label={`${t('Full record')} ${shortRef(entry.ref)}`}>
              {code}
            </a>
          ) : (
            code
          )}
          <CopyRef value={entry.ref} what={label} t={t} />
        </span>
      ),
    },
  ];
}

export function EntryAmount({ entry, hidden }: { entry: Entry; hidden: boolean }) {
  const { said } = entry;
  const cut = said.lastIndexOf(' ');
  return (
    <span data-testid="money-entry-amount" className={!hidden && entry.sign === '+' ? 'app-num app-mask app-gain' : 'app-num app-mask'}>
      {hidden ? (
        '••••'
      ) : entry.money.amount === null ? (
        said
      ) : (
        <>
          {said.slice(0, cut)} <span className="app-label app-t2">{said.slice(cut + 1)}</span>
        </>
      )}
    </span>
  );
}

function Tail({ view, t, desktop = false }: { view: EntryView; t: T; desktop?: boolean }) {
  const { entry, onNote } = view;
  return (
    <>
      {desktop && view.hidden ? null : (
        <ActivityNoteField key={entry.id} id={noteId(entry)} note={entry.note} onSaved={onNote} keepDraft={desktop} />
      )}
      {entry.coin ? <Door href={coinHref(entry.coin)}>{t('{coin}, its page', { coin: COIN_NAME[entry.coin] ?? entry.coin })}</Door> : null}
    </>
  );
}

export const factsOf = (entry: Entry, hidden: boolean) =>
  entry.facts.map((fact) => ({ label: fact.label, value: hidden ? '••••' : fact.value }));

export function EntryPanel(view: EntryView & { onFollow?: (href: string) => void; onReady?: (panel: HTMLElement) => void }) {
  const { t } = activityPageCopy.useCopy();
  const { entry, when, zone, hidden } = view;
  return (
    <section
      className="app-panel"
      aria-label={t('Entry')}
      data-testid="money-entry"
      data-entry={entry.id}
      ref={(el) => {
        if (el) view.onReady?.(el);
      }}
      onClickCapture={(event) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        const href = event.target instanceof Element ? event.target.closest('a')?.getAttribute('href') : null;
        if (href) view.onFollow?.(href);
      }}
    >
      <div className="app-panel__head">
        <h2 className="app-head">{entry.title}</h2>
        <Tag>{entry.status}</Tag>
      </div>
      <PFig>
        <span className="app-fig">
          <EntryAmount entry={entry} hidden={hidden} />
        </span>
        <span className="app-label app-t2">
          {when.day}, {when.time} {zone} · {wherefrom(view, t)}
        </span>
      </PFig>
      <Lines lines={factLines(view, t, factsOf(entry, hidden))} />
      <PFig top>
        <Tail view={view} t={t} desktop />
      </PFig>
    </section>
  );
}

function oneFee(facts: readonly { label: string; value: string }[], t: T) {
  const venue = facts.find((fact) => fact.label === t('Venue fee'));
  const ours = facts.find((fact) => fact.label === t('Our fee'));
  if (!venue || !ours) return facts;
  const both = {
    label: t('Fees'),
    value:
      ours.value === t('None on a buy')
        ? t('Both fees buy', { venue: venue.value })
        : t('Both fees', { venue: venue.value, ours: ours.value }),
  };
  return facts.flatMap((fact) => (fact === venue ? [both] : fact === ours ? [] : [fact]));
}

const DONE = new Set<Entry['state']>(['completed', 'cancelled']);

export function EntrySheet({ onClose, ...view }: EntryView & { onClose: () => void }) {
  const { t } = activityPageCopy.useCopy();
  const { entry, when, zone, hidden } = view;
  const account = { label: t('Account'), value: wherefrom(view, t) };
  const facts = oneFee(factsOf(entry, hidden), t);
  const at = facts.findIndex((fact) => fact.label === t('Detail'));
  const lines = at < 0 ? [account, ...facts] : [...facts.slice(0, at), account, ...facts.slice(at)];
  return (
    <Sheet title={entry.title} onClose={onClose} test={view.test}>
      <div data-testid="money-entry" data-entry={entry.id} className="app-actentry">
        <div className="app-receipt">
          <span className="app-receipt__mark" aria-hidden="true">
            <Icon name={entry.icon} />
          </span>
          <span className="app-title app-num">
            <EntryAmount entry={entry} hidden={hidden} />
          </span>
          <StatusWord tone={DONE.has(entry.state) ? 'done' : 'waiting'}>
            {entry.status}, {when.day} {when.time} {zone}
          </StatusWord>
        </div>
        <div className="app-box">
          <Lines lines={factLines(view, t, lines)} />
        </div>
        <Tail view={view} t={t} />
      </div>
    </Sheet>
  );
}
