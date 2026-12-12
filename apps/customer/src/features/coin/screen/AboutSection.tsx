import { Note } from '@intafaced/ui/app';
import { aboutFor } from './about';
import { coinCopy } from './copy';

/**
 * "About Bitcoin", as drawn: one paragraph. Its head's "Details" opens the coin's details sheet, which holds the rest of
 * the words and what the page itself no longer shows.
 */
export function AboutSection({ asset, name, onDetails }: { asset: string; name: string; onDetails: () => void }) {
  const { t } = coinCopy.useCopy();
  const paragraphs = aboutFor(asset);
  return (
    <section id="coin-about" className="app-panel coin-about" aria-labelledby="coin-about-title" data-testid="about">
      <div className="app-panel__head">
        <h2 className="app-head" id="coin-about-title" data-testid="coin-h2">
          {t('About {name}', { name })}
        </h2>
        <button type="button" className="app-link" onClick={onDetails} data-testid="coin-details-open">
          <span>{t('Details')}</span>
        </button>
      </div>
      {paragraphs ? (
        <div className="coin-words">
          <p>{paragraphs[0]}</p>
        </div>
      ) : (
        <Note name={t('No description of {name}', { name })} />
      )}
    </section>
  );
}
