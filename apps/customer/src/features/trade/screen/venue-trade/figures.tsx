import { useEffect, useRef, useState } from 'react';
import { Amount, Icon, IconKey, ShortAddress } from '@intafaced/ui/app';
import { marketName, num } from '../../../../data';
import { usePreferences } from '../../../../shared/preferences';
import { stamp } from '../../../../shared/time';
import { coinNameOf, venueTradeCopy } from './copy';
import { PAY, placesOf } from './math';

/** An amount kept to its last digit: a review, a receipt and an order never round. */
export const inUnit = (value: string, asset: string): string =>
  `${asset === PAY ? num.exactPrice(value) : num.exact(value)} ${marketName(asset)}`;

export function CoinWords({ asset }: { asset: string }) {
  const { t } = venueTradeCopy.useCopy();
  const name = coinNameOf(asset, t);
  return (
    <>
      {name ? `${name} · ` : null}
      {marketName(asset)}
    </>
  );
}

export function useStamp(): (iso: string, seconds?: boolean) => string {
  const { timeZone } = usePreferences();
  return (iso, seconds = false) => stamp(iso, timeZone, undefined, seconds);
}

export function HeroAmount({ value, asset }: { value: string; asset: string }) {
  return (
    <div className="app-hero">
      <Amount value={value} decimals={Math.max(asset === PAY ? 2 : 0, placesOf(value))} currency={marketName(asset)} />
    </div>
  );
}

/** A venue order's id, shortened on screen and whole when copied. */
export function Reference({ id }: { id: string | null }) {
  const { t } = venueTradeCopy.useCopy();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!id) return <>—</>;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(id);
    } catch {
      return;
    }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 2_000);
  };
  return (
    <>
      <ShortAddress address={id} />
      <IconKey icon={copied ? 'check' : 'copy'} label={copied ? t('Copied') : t('Copy reference')} onPress={() => void copy()} />
    </>
  );
}

export const Chosen = () => (
  <span className="app-row__chev">
    <Icon name="check" small />
  </span>
);
