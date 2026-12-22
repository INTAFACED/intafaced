import { useMemo, useState } from 'react';
import { Button, Checkbox, Dialog, Field, SearchField, Select } from '../deps';
import { ALL_INTERVALS, intervalLabel } from '../workbench';
import type { ChartInterval } from '../../../trade';
import {
  COLOUR_NAMES,
  colourVar,
  RATING_SIGNALS,
  weightKey,
  groupByCategory,
  searchStudies,
  studyDef,
  type Category,
  type PaletteToken,
  type StudyKind,
} from './catalogue';
import { SOURCES } from './math';
import { readPeriod, readValue } from './plans';
import type { StudyInstance } from './model';
import { type StudiesWord } from './copy';
import { useWords } from './words';

const CATEGORY_KEY: Record<Category, StudiesWord> = {
  trend: 'Trend',
  oscillators: 'Oscillators',
  volume: 'Volume',
  volatility: 'Volatility',
  levels: 'Levels',
  analytics: 'Analytics',
  'higher-timeframe': 'Higher timeframe',
  derivatives: 'Derivatives',
  'on-chain': 'On-chain',
};

export function IndicatorDialog({
  open,
  onOpenChange,
  onAdd,
  groupSize = 0,
  leftOut,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: (kind: StudyKind, toGroup: boolean) => void;
  groupSize?: number;
  leftOut?: readonly StudyKind[];
}) {
  const { t, word } = useWords();
  const [query, setQuery] = useState('');
  const [toGroup, setToGroup] = useState(false);
  const groups = useMemo(
    () => groupByCategory(searchStudies(query).filter((def) => !(leftOut ?? []).includes(def.kind))),
    [query, leftOut],
  );
  const add = (kind: StudyKind) => {
    onAdd(kind, toGroup && groupSize > 1);
    onOpenChange(false);
  };
  return open ? (
    <Dialog title={t('Add an indicator')} closeLabel={t('Cancel')} onClose={() => onOpenChange(false)}>
      <div className="st-dialog">
        <SearchField
          className="st-search"
          role="searchbox"
          label={t('Search indicators')}
          placeholder={t('Search indicators')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            const best = groups[0]?.defs[0];
            if (event.key !== 'Enter' || query.trim() === '' || !best) return;
            event.preventDefault();
            add(best.kind);
          }}
        />
        {groupSize > 1 && (
          <Checkbox className="st-check" checked={toGroup} onCheckedChange={setToGroup}>
            {t('Add to every chart in this sync group ({n})', { n: String(groupSize) })}
          </Checkbox>
        )}
        {groups.length === 0 && <p className="st-note">{t('No indicator matches {query}.', { query })}</p>}
        {groups.map((group) => (
          <section key={group.category} className="st-group" aria-label={word(CATEGORY_KEY[group.category])}>
            <h3>{word(CATEGORY_KEY[group.category])}</h3>
            <ul>
              {group.defs.map((def) => (
                <li key={def.kind}>
                  <span>{word(def.name)}</span>
                  <Button
                    type="button"
                    tone="secondary"
                    aria-label={t('Add {name}', { name: word(def.name) })}
                    onClick={() => add(def.kind)}
                  >
                    {t('Add')}
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Dialog>
  ) : null;
}

export interface StudyChanges {
  inputs: Record<string, string>;
  color: PaletteToken;
  hiddenOn: ChartInterval[];
}

export function StudySettings({
  study,
  onApply,
  onRemove,
  onClose,
}: {
  study: StudyInstance;
  onApply: (changes: StudyChanges) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const { t, word } = useWords();
  const def = studyDef(study.kind);
  const [inputs, setInputs] = useState<Record<string, string>>({ ...study.inputs });
  const [color, setColor] = useState<PaletteToken>(study.color);
  const [hidden, setHidden] = useState<ChartInterval[]>([...study.hiddenOn]);

  const blankPeriod = def.inputs.some((input) => input.kind === 'period' && readPeriod(inputs[input.key]) === null);
  const badValue = def.inputs.some((input) => input.kind === 'number' && readValue(inputs[input.key]) === null);
  const refusal = blankPeriod ? t('Enter a period') : badValue ? t('Enter a value') : null;

  const toggle = (interval: ChartInterval) =>
    setHidden((now) => (now.includes(interval) ? now.filter((i) => i !== interval) : [...now, interval]));

  const fieldLabel = (input: { key: string; label: string }) => {
    const signal = RATING_SIGNALS.find((s) => weightKey(s.id) === input.key);
    return signal ? t('Weight for {signal}', { signal: signal.label }) : word(input.label);
  };

  return (
    <Dialog title={word(def.name)} closeLabel={t('Cancel')} onClose={onClose}>
      <div className="st-dialog">
        {def.about ? <p className="st-note">{word(def.about)}</p> : null}
        <form
          className="lt-stack"
          onSubmit={(event) => {
            event.preventDefault();
            if (refusal !== null) return;
            onApply({ inputs, color, hiddenOn: hidden });
          }}
        >
          {def.inputs.map((input) => {
            if (input.kind === 'source')
              return (
                <Select
                  key={input.key}
                  className="st-field"
                  label={t('Source')}
                  value={inputs[input.key] ?? ''}
                  onChange={(value) => setInputs({ ...inputs, [input.key]: value })}
                  options={SOURCES.map((name) => ({ value: name, label: word(name) }))}
                />
              );
            if (input.kind === 'interval')
              return (
                <Select
                  key={input.key}
                  className="st-field"
                  label={t('Interval')}
                  value={inputs[input.key] ?? ''}
                  onChange={(value) => setInputs({ ...inputs, [input.key]: value })}
                  options={ALL_INTERVALS.map((id) => ({ value: id, label: intervalLabel(id) }))}
                />
              );
            const invalid =
              input.kind === 'period'
                ? readPeriod(inputs[input.key]) === null
                : input.kind === 'number'
                  ? readValue(inputs[input.key]) === null
                  : false;
            return (
              <Field
                key={input.key}
                className="st-field"
                label={fieldLabel(input)}
                type="text"
                inputMode="decimal"
                value={inputs[input.key] ?? ''}
                aria-invalid={invalid || undefined}
                onChange={(event) => setInputs({ ...inputs, [input.key]: event.target.value })}
              />
            );
          })}
          <Select
            className="st-field st-colours"
            label={t('Colour')}
            style={{ color: `var(${colourVar(color)})` }}
            value={color === 'lime' ? 'fg' : color}
            onChange={(value) => setColor(value as PaletteToken)}
            options={Object.entries(COLOUR_NAMES).map(([token, name]) => ({
              value: token,
              label: t(name),
              style: { color: `var(${colourVar(token)})` },
            }))}
          />
          <fieldset className="st-shown">
            <legend>{t('Shown on')}</legend>
            {ALL_INTERVALS.map((id) => (
              <Checkbox
                key={id}
                className="st-check"
                checked={!hidden.includes(id)}
                onCheckedChange={() => toggle(id)}
                aria-label={t('Shown on {interval}', { interval: intervalLabel(id) })}
              >
                {intervalLabel(id)}
              </Checkbox>
            ))}
          </fieldset>
          {refusal !== null && (
            <p className="st-note" role="alert">
              {refusal}
            </p>
          )}
          <div className="st-actions">
            <Button type="button" tone="quiet" onClick={onRemove}>
              {t('Remove study')}
            </Button>
            <Button type="submit" tone="primary" disabled={refusal !== null}>
              {t('Apply')}
            </Button>
          </div>
        </form>
      </div>
    </Dialog>
  );
}
