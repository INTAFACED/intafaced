import { useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { historyCopy } from './history-copy';

const STEP = 100;

export function useRowsInSteps<Row>(rows: readonly Row[], list: string) {
  const [asked, setAsked] = useState({ list, count: STEP });
  const count = asked.list === list ? asked.count : STEP;
  return {
    drawn: rows.length > count ? rows.slice(0, count) : rows,
    total: rows.length,
    more: () => setAsked({ list, count: count + STEP * 2 }),
  };
}

export function MoreRows({ drawn, total, more }: { drawn: readonly unknown[]; total: number; more: () => void }) {
  const { t } = historyCopy.useCopy();
  const left = total - drawn.length;
  if (left <= 0) return null;
  return (
    <p className="pd-more-rows" data-lit-keys="small">
      <span role="status">{t('Rows drawn', { shown: String(drawn.length), total: String(total) })}</span>
      <Button tone="secondary" size="sm" onClick={more}>
        {t('Show more', { count: String(Math.min(left, STEP * 2)) })}
      </Button>
    </p>
  );
}
