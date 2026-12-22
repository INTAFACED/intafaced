import { Pane, Workspace } from '@intafaced/ui/app';
import { RoomDirectory as EveryRoom } from '../../app/products/desktop/room-directory';
import { ContactCard } from './ContactCard';
import { pagesCopy } from './public-pages-copy';
import { publicCopy } from './public-copy';

export function AboutDesk() {
  const { t } = publicCopy.useCopy();
  const copy = pagesCopy.useCopy();
  return (
      <Workspace
        scroll
        sideLabel={copy.t('reachTitle')}
        side={
          <div>
            <Pane title={t('Four doors. One account.')}>
              <p>
                {t(
                  'Money is your everyday starting point. Trade gives you the market and the order details. Pay keeps your payments in context. More brings together learning, research and the rest of the product.',
                )}
              </p>
            </Pane>
            <Pane title={t('Clear information comes first.')}>
              <p>
                {t(
                  'Available funds stay distinct from funds on hold. Missing prices stay blank instead of guessed. When a feature is unavailable, the page explains why before you act.',
                )}
              </p>
            </Pane>
            <Pane>
              <ContactCard />
            </Pane>
          </div>
        }
      >
        <Pane
          level={1}
          title={t('A connected view of your money.')}
          sub={t('Intafaced brings money, trading, payments and product tools into one account.')}
          flush
        />
        <EveryRoom />
      </Workspace>
    );
}
