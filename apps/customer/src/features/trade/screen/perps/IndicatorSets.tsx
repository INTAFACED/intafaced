import { useState } from 'react';
import { Button, DateOrInput, Menu } from '@intafaced/ui/lit';
import { CHART_TEMPLATE_NAME_MAX, findTemplate, useChartTemplates, useStudyChips, type StudyStore } from '../../../charts';
import { useWhenSet } from '../../../../shared/outside';
import { perpsChartCopy } from './chart-copy';
import { DeskIcon } from './desk-icons';
import { indicatorsOf, sameIndicators, withoutSet, withSet, withSetBack, withSetName, type IndicatorSet } from './indicator-sets';
import { RdMark } from './redesign/icons';
import './indicator-sets.css';

type Naming = { id: string | null; text: string; replacing: boolean };
type Said = { text: string; undo?: () => void };

export function IndicatorSets({
  open,
  studies,
  start,
  onChart,
  onStart,
}: {
  open: boolean;
  studies: StudyStore;
  start: StudyStore;
  onChart: (next: (now: StudyStore) => StudyStore) => void;
  onStart?: (start: StudyStore | null) => Promise<boolean>;
}) {
  const { t } = perpsChartCopy.useCopy();
  const chips = useStudyChips();
  const { record, change, refresh } = useChartTemplates();
  useWhenSet(open || null, () => void refresh());
  const [naming, setNaming] = useState<Naming | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const sets = record.status === 'ready' ? record.value.templates : [];

  const keep = async (update: Parameters<typeof change>[0], done: Said) => {
    const written = await change(update);
    setSaid(written.ok ? done : { text: t(written.code === 'identity.preferences_value_invalid' ? 'Sets full' : 'Set not saved') });
    return written.ok;
  };
  const apply = (set: IndicatorSet) => {
    const before = studies;
    const next = indicatorsOf(set, before);
    if (!next) return setSaid({ text: t('Set not drawable') });
    onChart(() => next);
    setSaid({
      text: t('Set applied', { name: set.name }),
      undo: () => onChart((now) => ({ ...before, remembered: now.remembered })),
    });
  };
  const startWith = async (set: IndicatorSet, on: boolean) => {
    const next = on ? indicatorsOf(set, studies) : null;
    const kept = await onStart?.(next);
    setSaid({ text: !kept ? t('Set not saved') : on ? t('Set starts', { name: set.name }) : t('Set starts none') });
  };
  const remove = (set: IndicatorSet) => {
    const at = sets.indexOf(set);
    void keep((value) => withoutSet(value, set.id), {
      text: t('Set removed', { name: set.name }),
      undo: () => void keep((value) => withSetBack(value, set, at), { text: t('Set back', { name: set.name }) }),
    });
  };
  const submit = () => {
    const name = naming?.text.trim() ?? '';
    if (!naming || name === '') return;
    const taken = record.status === 'ready' ? findTemplate(record.value, name) : undefined;
    if (naming.id !== null) {
      if (taken && taken.id !== naming.id) return setSaid({ text: t('Set name taken', { name: taken.name }) });
      const { id } = naming;
      setNaming(null);
      return void keep((value) => withSetName(value, id, name), { text: t('Set renamed', { name }) });
    }
    if (taken && !naming.replacing) {
      setNaming({ ...naming, replacing: true });
      return setSaid({ text: t('Set replaces', { name: taken.name }) });
    }
    setNaming(null);
    void keep((value) => withSet(value, name, studies, new Date()), { text: t('Set saved', { name }) });
  };

  const nameField = naming ? (
    <form
      className="is-name"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        setNaming(null);
        setSaid(null);
      }}
    >
      <DateOrInput
        type="text"
        className="cc-comp-input"
        autoFocus
        autoComplete="off"
        spellCheck={false}
        maxLength={CHART_TEMPLATE_NAME_MAX}
        aria-label={t('Set name')}
        placeholder={t('Set name')}
        value={naming.text}
        onChange={(event) => setNaming({ ...naming, text: event.target.value, replacing: false })}
      />
      <Button type="submit" tone="secondary" size="sm" disabled={naming.text.trim() === ''}>
        {t(naming.replacing ? 'Replace set' : 'Save set')}
      </Button>
    </form>
  ) : null;

  return (
    <section className="is-sets" aria-label={t('Indicator sets')} data-testid="indicator-sets">
      <h3 className="is-title">{t('Indicator sets')}</h3>
      {record.status === 'loading' ? (
        <p className="lt-note is-note" role="status">
          {t('Sets loading')}
        </p>
      ) : record.status === 'signed-out' ? (
        <p className="lt-note is-note">{t('Sets signed out')}</p>
      ) : record.status === 'failed' ? (
        <p className="lt-note is-note" role="status">
          {t('Sets not read')}{' '}
          <Button tone="quiet" size="sm" onClick={record.reload}>
            {t('Try again')}
          </Button>
        </p>
      ) : (
        <>
          {sets.map((set) => {
            const here = sameIndicators(set, studies);
            const starts = onStart !== undefined && sameIndicators(set, start);
            if (naming?.id === set.id) return <div key={set.id}>{nameField}</div>;
            return (
              <div key={set.id} className="is-row" data-set={set.name} data-here={here || undefined}>
                <Button tone="bare" className="is-apply" aria-pressed={here} onClick={() => apply(set)}>
                  <span className="is-words">
                    <span className="is-set-name">{set.name}</span>
                    <span className="is-facts">{chips(set.studies).join(', ') || t('Set empty')}</span>
                  </span>
                  {starts ? <span className="is-mark">{t('Set start mark')}</span> : null}
                </Button>
                <Menu
                  align="end"
                  triggerLabel={t('Set more', { name: set.name })}
                  label={<DeskIcon name="kebab" />}
                  tone="bare"
                  className="icon-btn is-more"
                  items={[
                    ...(onStart
                      ? [
                          {
                            key: 'start',
                            label: t('Set start'),
                            checked: starts,
                            onSelect: (on?: boolean) => void startWith(set, on ?? !starts),
                          },
                        ]
                      : []),
                    {
                      key: 'update',
                      label: t('Set update'),
                      disabled: here,
                      onSelect: () =>
                        void keep((value) => withSet(value, set.name, studies, new Date()), { text: t('Set saved', { name: set.name }) }),
                    },
                    { key: 'rename', label: t('Set rename'), onSelect: () => setNaming({ id: set.id, text: set.name, replacing: false }) },
                    { key: 'remove', label: t('Set remove'), onSelect: () => remove(set) },
                  ]}
                />
              </div>
            );
          })}
          {naming?.id === null ? (
            nameField
          ) : (
            <Button
              tone="bare"
              className="lo-fly-row"
              data-action="save-indicator-set"
              onClick={() => {
                setSaid(null);
                setNaming({ id: null, text: '', replacing: false });
              }}
            >
              <RdMark name="folder" size={14} />
              <span className="lo-fly-label">{t('Set save')}</span>
            </Button>
          )}
        </>
      )}
      {said ? (
        <p className="lt-note is-note" role="status" data-testid="indicator-set-said">
          {said.text}{' '}
          {said.undo ? (
            <Button
              tone="quiet"
              size="sm"
              onClick={() => {
                said.undo?.();
                setSaid(null);
              }}
            >
              {t('Set undo')}
            </Button>
          ) : null}
        </p>
      ) : null}
    </section>
  );
}
