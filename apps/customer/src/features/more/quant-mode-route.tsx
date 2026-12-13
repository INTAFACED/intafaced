import type { ReactNode } from 'react';
import { BacktestRoom, QuantRooms } from '../quant';
import { t as copyText } from './copy';
import { Quant } from './Quant';

const MODES = { '/quant/studio': 'studio', '/quant/backtest': 'backtest', '/quant/sandbox': 'sandbox' } as const;

export function quantModeRoute(
  pathname: string,
  paper: boolean,
  userId: string | null,
): { title: ReactNode; description: ReactNode; content: ReactNode } | null {
  const mode = MODES[pathname as keyof typeof MODES];
  if (!mode) return null;
  return {
    title:
      mode === 'sandbox'
        ? copyText('moreroutes.quant.sandbox')
        : mode === 'studio'
          ? copyText('moreroutes.quant.studio')
          : copyText('moreroutes.backtest'),
    description: copyText('moreroutes.simulated.strategy.research.with.explicit.historical.evidence'),
    content:
      mode === 'backtest' ? (
        <>
          <QuantRooms paper={paper} />
          <BacktestRoom key={`bars:${userId}`} />
          <Quant key={`${pathname}:${userId}`} paper={paper} mode={mode} />
        </>
      ) : (
        <Quant key={`${pathname}:${userId}`} paper={paper} mode={mode} />
      ),
  };
}
