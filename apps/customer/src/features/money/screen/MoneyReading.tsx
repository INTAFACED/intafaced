import { Col, Grid, HeroBalance, PageHead, Pane, PaneRow, Skel, useAppProduct, Workspace } from '@intafaced/ui/app';
import { VenueReconnecting, type VenueMode } from '../../trade';
import { AppFrame } from './activity-app';
import { whereCopy } from './where-it-sits-copy';
import '@intafaced/ui/app/rooms/money.css';

function TotalReading({ mode, labelled }: { mode: VenueMode; labelled: string }) {
  const { t } = whereCopy.useCopy();
  return (
    <div className="app-balance-stack">
      <h2 className={labelled}>{t('Total title')}</h2>
      <span aria-hidden="true" className="app-hero app-skel__bar" />
      <span aria-hidden="true" className="app-skel__bar" />
      <VenueReconnecting mode={mode} />
    </div>
  );
}

export function MoneyReading({ mode }: { mode: VenueMode }) {
  const { t } = whereCopy.useCopy();
  const desktop = useAppProduct() === 'desktop';
  const reading = t('Reading');
  return (
    <AppFrame>
      <div data-testid="money-reading" className="money-where" aria-busy="true">
        {desktop ? (
          <Workspace
            label={t('Desk label')}
            side={
              <>
                <Pane title={t('Desk move title')} sub={t('Desk move sub')}>
                  <Skel rows={4} label={reading} />
                </Pane>
                <Pane title={t('Activity title')}>
                  <Skel rows={6} label={reading} />
                </Pane>
              </>
            }
            sideLabel={t('Desk side')}
          >
            <PaneRow cols="minmax(0,1.25fr) minmax(0,1fr)">
              <Pane title={t('Title')} level={1}>
                <TotalReading mode={mode} labelled="money-desk__label" />
              </Pane>
              <Pane title={t('Liquidity')}>
                <Skel rows={3} label={reading} />
              </Pane>
            </PaneRow>
            <Pane title={t('Desk holdings title')} sub={t('Desk holdings foot')}>
              <Skel rows={8} label={reading} />
            </Pane>
          </Workspace>
        ) : (
          <Grid>
            <PageHead title={t('Title')} />
            <Col span={12} stack>
              <HeroBalance label={t('Total title')}>
                <TotalReading mode={mode} labelled="app-label app-t2" />
              </HeroBalance>
              <Skel rows={6} label={reading} />
            </Col>
          </Grid>
        )}
      </div>
    </AppFrame>
  );
}
