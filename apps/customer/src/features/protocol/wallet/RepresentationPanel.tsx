import { useState } from 'react';
import { Button, Checkbox } from '@intafaced/ui/lit';
import { Panel } from '../volt/parts';
import { useMounted } from '../../../shared/outside';
import { usePreferences } from '../../../shared/preferences';
import type { ProtocolApi, RepresentationStatus } from '../api';
import { isRegionBlocked } from '../region';
import { walletCopy } from './copy';
import { useWallet } from './WalletProvider';

export type RepresentationEnd = { kind: 'accepted' } | { kind: 'rejected' } | { kind: 'region' } | { kind: 'failed'; message: string };

export function RepresentationPanel({
  address,
  status,
  api,
  onEnd,
}: {
  address: string;
  status: RepresentationStatus;
  api: ProtocolApi;
  onEnd: (end: RepresentationEnd) => void;
}) {
  const { language } = usePreferences();
  const { t } = walletCopy.forLocale(language);
  const wallet = useWallet();
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const mounted = useMounted();
  const end = (result: RepresentationEnd) => {
    if (mounted.current) onEnd(result);
  };

  const accept = async () => {
    if (!wallet.address || wallet.address.toLowerCase() !== address.toLowerCase())
      return end({ kind: 'failed', message: t('reprWalletChanged') });
    setBusy(true);
    try {
      const signed = await wallet.sign({ kind: 'message', message: status.message });
      if (signed.status === 'rejected') return end({ kind: 'rejected' });
      if (signed.status !== 'signed')
        return end({ kind: 'failed', message: signed.status === 'failed' ? signed.message : t('reprFailed') });
      const stored = await api.representationAccept({ address, version: status.version, signature: signed.signature });
      if (stored.ok) return end({ kind: 'accepted' });
      if (isRegionBlocked(stored.code)) return end({ kind: 'region' });
      if (stored.code === 'compliance.representation_version_stale') return end({ kind: 'failed', message: t('reprStale') });
      if (stored.code === 'compliance.representation_signature_not_owner') return end({ kind: 'failed', message: t('reprNotOwner') });
      end({ kind: 'failed', message: t('reprNotRecorded') });
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <Panel title={t('reprTitle')}>
      <div data-panel="representation" data-version={status.version}>
        <p className="lt-hint">{t('reprNote')}</p>
        <blockquote data-representation-text>{status.text}</blockquote>
        <p className="lt-hint">{t('reprVersion', { version: status.version })}</p>
        <Checkbox checked={agreed} onCheckedChange={(checked) => setAgreed(checked)}>
          {t('reprAgree')}
        </Checkbox>
        <Button tone="primary" disabled={!agreed || busy} onClick={() => void accept()}>
          {t('reprAccept')}
        </Button>
      </div>
    </Panel>
  );
}
