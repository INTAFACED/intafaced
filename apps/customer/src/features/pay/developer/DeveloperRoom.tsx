import { Store } from 'lucide-react';
import { useId } from 'react';
import { Button } from '@intafaced/ui/lit';
import { FirstState } from '@intafaced/ui/lit/templates';
import { developerCopy } from './copy';
import './room.css';

export function DeveloperRoom() {
  const { t } = developerCopy.useCopy();
  const reason = useId();
  return (
    <div className="plo pfo-tabs pay-portal plo--list">
      <div className="plo-navigation">
        <nav data-testid="plo-tabs" className="plo-tabs" aria-label={t('businessNavigation')} />
      </div>
      <div data-testid="pp" className="plo-content pp">
        <header data-testid="plo-heading" className="plo-heading">
          <div>
            <h1>{t('keysTitle')}</h1>
            <p>{t('keysPurpose')}</p>
          </div>
          <div className="pfo-action-off">
            <Button tone="secondary" disabled aria-describedby={reason}>
              {t('createKeyAction')}
            </Button>
            <small id={reason}>{t('noBusinessActionOff')}</small>
          </div>
        </header>
        <section className="pfo-nobiz">
          <FirstState
            level={2}
            icon={<Store size={24} />}
            title={t('noBusinessTitle')}
            body={t('noBusinessBody')}
            points={[t('noBusinessPointLinks'), t('noBusinessPointPayments'), t('noBusinessPointTeam')]}
          />
        </section>
      </div>
    </div>
  );
}
