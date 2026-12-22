import { Pane, useAppProduct, Workspace } from '@intafaced/ui/app';
import { ReadingTemplate } from '@intafaced/ui/lit/templates';
import { RoomDirectory as EveryRoom } from '../../app/products/desktop/room-directory';
import { ContactCard } from './ContactCard';
import { RoomDirectory } from './RoomDirectory';
import { pagesCopy } from './public-pages-copy';
import { publicCopy } from './public-copy';

export function AboutPage() {
  const { t } = publicCopy.useCopy();
  const copy = pagesCopy.useCopy();
  if (useAppProduct() === 'desktop')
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
  return (
    <ReadingTemplate
      title={t('A connected view of your money.')}
      description={t('Intafaced brings money, trading, payments and product tools into one account.')}
      state={{ kind: 'ready' }}
      body={
        <section>
          <h2>{t('Four doors. One account.')}</h2>
          <p>
            {t(
              'Money is your everyday starting point. Trade gives you the market and the order details. Pay keeps your payments in context. More brings together learning, research and the rest of the product.',
            )}
          </p>
          <h2>{t('Clear information comes first.')}</h2>
          <p>
            {t(
              'Available funds stay distinct from funds on hold. Missing prices stay blank instead of guessed. When a feature is unavailable, the page explains why before you act.',
            )}
          </p>
          <a className="lt-link lt-link-alone" href="/register">
            {t('Create an account')} <span className="lt-arrow lt-arrow-out" aria-hidden="true" />
          </a>
        </section>
      }
      related={
        <section aria-labelledby="about-inside">
          <h2 id="about-inside">{copy.t('insideTitle')}</h2>
          <p>{copy.t('insideIntro')}</p>
          <RoomDirectory />
        </section>
      }
      contact={
        <section aria-labelledby="about-reach">
          <h2 id="about-reach" className="lt-sr">
            {copy.t('reachTitle')}
          </h2>
          <ContactCard />
        </section>
      }
    />
  );
}
