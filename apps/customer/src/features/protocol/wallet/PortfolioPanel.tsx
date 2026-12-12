import { useMemo, type ReactNode } from 'react';
import { PRICE_SETTINGS_UNSET } from '@intafaced/contracts/protocol-swap';
import { Failure, Loading } from '../volt/parts';
import { useApi } from '../../session';
import { createProtocolApi } from '../api';
import type { PortfolioTranslate } from './portfolio-copy';
import { usePolled } from './use-polled';
import { useWalletAddress } from './use-wallet-address';

const READ_EVERY_MS = 3_000;

export function usePortfolio() {
  const wallet = useWalletAddress();
  const transport = useApi();
  const api = useMemo(() => createProtocolApi(transport), [transport]);
  const connected = wallet.readable ? wallet.address : null;
  const read = usePolled(
    (signal) => (connected ? api.portfolio(connected, signal) : Promise.resolve(null)),
    `wallet:portfolio:${connected?.toLowerCase() ?? 'none'}`,
    READ_EVERY_MS,
  );
  return { connected, ...read };
}

export function ReadState({
  failure,
  retry,
  t,
}: {
  failure: Parameters<typeof Failure>[0]['result'] | null;
  retry: () => void;
  t: PortfolioTranslate;
}): ReactNode {
  if (!failure) return <Loading />;
  if (failure.code === PRICE_SETTINGS_UNSET)
    return (
      <p role="note" data-blocker="price_feed" data-code={PRICE_SETTINGS_UNSET}>
        {failure.message}
      </p>
    );
  return (
    <>
      <p className="lt-hint">{t('readFailed')}</p>
      <Failure result={failure} retry={retry} />
    </>
  );
}
