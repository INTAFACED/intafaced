'use client';

import Link from 'next/link';
import { useCallback, useRef, useState } from 'react';
import { ReadFailed, ListView } from '@/components/ops-desk';
import { fetchDesk } from '@/lib/ops-desk/browser';
import { SHOP_ALARMS, SHOP_SECTION } from '@/lib/ops-desk/catalog';
import type { DeskView } from '@/lib/ops-desk/types';
import { formatAsOf } from '@/lib/as-of';
import './desk.css';

/** What a founder's phone opens when it rang: this one alarm, open, and the others below it. */
export function ShopAlarmPage({ id, initial, userId }: { id: string; initial: DeskView; userId: string }) {
  const [view, setView] = useState(initial);
  const [stale, setStale] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(`${SHOP_ALARMS.id}:${id}`);
  const sequence = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++sequence.current;
    const next = await fetchDesk('bank', undefined, [SHOP_SECTION]);
    if (mine !== sequence.current) return;
    if (next) setView(next);
    setStale(next === null);
  }, []);
  const outcome = view.reads[SHOP_ALARMS.id];
  const data = outcome?.part.kind === 'ok' && outcome.part.data.shape === 'list' ? outcome.part.data : null;
  const named = data?.rows.find((row) => row.id === id);
  return (
    <div className="dk" data-testid="shop-alarm-page">
      <h1>Shop alarm</h1>
      {stale && (
        <p className="dk-why" role="alert">
          The console’s server did not answer, so this is the earlier read.
        </p>
      )}
      {outcome?.part.kind === 'failed' && <ReadFailed title={SHOP_ALARMS.title} part={outcome.part} asOf={outcome.asOf} />}
      {data && !named && <p className="dk-why">This alarm isn’t among the newest. Here is what stands there now.</p>}
      {data && (
        <ListView
          spec={SHOP_ALARMS}
          data={named ? { ...data, rows: [named, ...data.rows.filter((row) => row !== named)] } : data}
          ctx={{ userId, onChanged: () => void reload() }}
          openKey={openKey}
          onOpen={setOpenKey}
        />
      )}
      <p className="dk-asof">{outcome ? `As of ${formatAsOf(outcome.asOf)}` : 'Not read yet'}</p>
      <div className="dk-row">
        <button type="button" className="adm-btn dk-thumb" onClick={() => void reload()}>
          Refresh
        </button>
        <Link href="/bank-ops#shops">All of paying shops</Link>
      </div>
    </div>
  );
}
