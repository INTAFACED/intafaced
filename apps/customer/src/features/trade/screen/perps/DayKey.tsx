import { useRef, useState, type KeyboardEvent } from 'react';
import { localeNumber } from '@intafaced/i18n/display';
import { Button } from '@intafaced/ui/lit';
import { utcDay } from '../../../../shared/time';
import type { DayResult } from './day-results';
import { closedOn, type ClosedByDay } from './how-traded';
import { tradedCopy } from './traded-copy';

const DAY_MS = 86_400_000;
const STEPS: Readonly<Record<string, number>> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

function stepOf(e: KeyboardEvent<HTMLElement>): number | null {
  const step = STEPS[e.key];
  if (step === undefined || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return null;
  const across = Math.abs(step) === 1;
  return across && getComputedStyle(e.currentTarget).direction === 'rtl' ? -step : step;
}

export interface DayKeys {
  readonly at: (day: string) => boolean;
  readonly keep: (day: string) => void;
  readonly focus: (day: string) => void;
  readonly holds: (day: string, key: HTMLButtonElement | null) => void;
}

export function useDayKeys(month: string, today: string, picked: string | null, show: (month: string) => void): DayKeys {
  const [kept, setKept] = useState<string | null>(null);
  const wanted = useRef<string | null>(null);
  const here = [kept, picked, today].find((day) => day?.startsWith(month)) ?? `${month}-01`;
  return {
    at: (day) => day === here,
    keep: setKept,
    focus: (day) => {
      wanted.current = day;
      setKept(day);
      show(day.slice(0, 7));
    },
    holds: (day, key) => {
      if (key === null || wanted.current !== day) return;
      wanted.current = null;
      key.focus();
    },
  };
}

export function DayKey({
  one,
  name,
  result,
  closed,
  today,
  picked,
  keys,
  pick,
}: {
  one: DayResult;
  name: string;
  result: React.ReactNode;
  closed: ClosedByDay | null;
  today: string;
  picked: string | null;
  keys: DayKeys;
  pick: (day: string | null) => void;
}) {
  const { t } = tradedCopy.useCopy();
  const { day } = one;
  const trades = closed && closedOn(closed, day);
  const count = trades?.length ?? 0;
  const opens = trades !== null && (count > 0 || one.state === 'result');
  return (
    <Button
      ref={(key) => keys.holds(day, key)}
      tone="bare"
      className="pdl-day-key"
      aria-label={count > 0 ? t('Day name', { day: name, count }) : name}
      aria-pressed={opens ? day === picked : undefined}
      aria-disabled={!opens}
      tabIndex={keys.at(day) ? 0 : -1}
      onFocus={() => keys.keep(day)}
      onClick={() => (opens ? pick(day === picked ? null : day) : undefined)}
      onKeyDown={(e) => {
        const step = stepOf(e);
        if (step === null) return;
        e.preventDefault();
        const next = utcDay(Date.parse(day) + step * DAY_MS);
        if (next <= today) keys.focus(next);
      }}
    >
      <span className="pdl-day-top">
        <span className="pdl-day-n">{Number(day.slice(8))}</span>
        {count > 0 ? (
          <span className="pdl-day-closed" data-testid="perps-day-closed">
            <span>{localeNumber(count)}</span>
            <span>{t('Day closed', { count })}</span>
          </span>
        ) : null}
      </span>
      {result}
    </Button>
  );
}
