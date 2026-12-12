import { useState } from 'react';
import { ChipGroup, Coin, Key } from '@intafaced/ui/app';
import { useIntersecting } from '../../../shared/intersection';
import { coinCopy } from './copy';

const STAR = 'm12 3.8 2.5 5.1 5.6.8-4 3.9.9 5.6-5-2.6-5 2.6.9-5.6-4-3.9 5.6-.8z';

const behavior = (): ScrollBehavior =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';

export function CoinBar({
  asset,
  name = null,
  pair = null,
  hasAbout,
  star,
}: {
  asset: string;
  name?: string | null;
  pair?: string | null;
  hasAbout: boolean;
  star: { on: boolean; toggle: () => void } | null;
}) {
  const { t } = coinCopy.useCopy();
  const [section, setSection] = useState<'overview' | 'about'>('overview');

  useIntersecting(
    () => document.getElementById('coin-about'),
    hasAbout,
    '-30% 0px -50% 0px',
    (inView) => setSection(inView ? 'about' : 'overview'),
  );

  const go = (target: 'overview' | 'about') => {
    if (target === 'overview') window.scrollTo({ top: 0, behavior: behavior() });
    else document.getElementById('coin-about')?.scrollIntoView({ behavior: behavior(), block: 'start' });
  };

  return (
    <div className="app-c12 coin-bar" data-testid="coin-bar">
      <Coin>{asset.slice(0, 1)}</Coin>
      <h1 className="coin-said">{t('{name} price', { name: name ?? asset })}</h1>
      <div className="coin-bar__name">
        <span data-testid="coin-name">{name ?? asset}</span>
        <span className="coin-bar__sub">
          {name ? <span data-testid="coin-bar__ticker">{asset}</span> : null}
          {name && pair ? ', ' : null}
          {pair ? <span data-testid="pair">{pair}</span> : null}
        </span>
      </div>
      {star ? (
        <span className="coin-star">
          <Key
            variant="quiet"
            aria-pressed={star.on}
            aria-label={star.on ? t('Remove {asset} from watchlist', { asset }) : t('Add {asset} to watchlist', { asset })}
            onClick={star.toggle}
          >
            <svg className="app-ic app-ic--s" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d={STAR} />
            </svg>
          </Key>
        </span>
      ) : null}
      {hasAbout ? (
        <div data-testid="coin-bar__tabs">
          <ChipGroup
            label={t('Coin sections')}
            options={[
              { id: 'overview', label: t('Overview') },
              { id: 'about', label: t('About') },
            ]}
            chosen={section}
            onChoose={(target) => {
              setSection(target);
              go(target);
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
