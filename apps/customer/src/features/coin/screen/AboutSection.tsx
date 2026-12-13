import { Key, Note } from '@intafaced/ui/app';
import { aboutFor } from './about';
import { coinCopy } from './copy';

export function AboutSection({ asset, name, onDetails }: { asset: string; name: string; onDetails: () => void }) {
  const { t } = coinCopy.useCopy();
  const paragraphs = aboutFor(asset);
  return (
    <section id="coin-about" className="app-panel coin-about" aria-labelledby="coin-about-title" data-testid="about">
      <div className="app-panel__head">
        <h2 className="app-head" id="coin-about-title" data-testid="coin-h2">
          <Key variant="quiet" onPress={onDetails} data-testid="coin-details-open" aria-haspopup="dialog">
            {t('About {name}', { name })}
          </Key>
        </h2>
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
