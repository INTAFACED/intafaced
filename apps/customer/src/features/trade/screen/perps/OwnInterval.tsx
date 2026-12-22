import { useState, type FormEvent, type RefObject } from 'react';
import { Button, Field, Popover, PopoverContent } from '@intafaced/ui/lit';
import { CHART_INTERVALS, intervalFrom, MORE_INTERVALS, type ChartInterval, type ListedInterval } from '../../../../shared/chart-intervals';
import { perpsChartCopy } from './chart-copy';

type Say = ReturnType<typeof perpsChartCopy.useCopy>['t'];
const isListed = (interval: ChartInterval): interval is ListedInterval =>
  ([...CHART_INTERVALS, ...MORE_INTERVALS] as readonly string[]).includes(interval);

export function intervalName(t: Say, interval: ChartInterval): string {
  if (isListed(interval)) return t(`Interval ${interval}`);
  const count = String(Number.parseInt(interval, 10));
  if (interval === '1M') return t('Interval month');
  if (interval.endsWith('m')) return t('Interval minutes', { count });
  if (interval.endsWith('h')) return t('Interval hours', { count });
  if (interval.endsWith('d')) return t('Interval days', { count });
  return t(interval.endsWith('w') ? 'Interval weeks' : 'Interval months', { count });
}

export function OwnInterval({
  open,
  close,
  anchor,
  pick,
}: {
  open: boolean;
  close: () => void;
  anchor: RefObject<HTMLElement | null>;
  pick: (interval: ChartInterval) => void;
}) {
  const { t } = perpsChartCopy.useCopy();
  const [refused, setRefused] = useState(false);
  const shut = () => {
    setRefused(false);
    close();
  };
  const send = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const own = intervalFrom(String(new FormData(event.currentTarget).get('interval') ?? ''));
    if (own === null) return setRefused(true);
    pick(own);
    shut();
  };
  return (
    <Popover open={open} onOpenChange={(next) => (next ? undefined : shut())}>
      <PopoverContent
        anchor={anchor}
        side="top"
        align="start"
        sideOffset={4}
        className="pdc-own-interval"
        aria-label={t('Own interval')}
        finalFocus={anchor}
        data-testid="perps-chart-own-interval"
      >
        <form onSubmit={send} data-lit-keys="small">
          <Field
            label={t('Own interval name')}
            name="interval"
            type="text"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={8}
            placeholder="7m"
            hint={t('Own interval hint')}
            error={refused ? t('Own interval refused') : undefined}
            onChange={() => setRefused(false)}
          />
          <Button tone="secondary" size="sm" type="submit">
            {t('Show interval')}
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
