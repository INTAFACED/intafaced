import { Key, Note, PLine } from '@intafaced/ui/app';
import { aboutFor } from './about';
import { coinCopy } from './copy';

export function AboutSection({ asset, name, onDetails }: { asset: string; name: string; onDetails: () => void }) {
  const { t } = coinCopy.useCopy();
  const paragraphs = aboutFor(asset);
  return (
    <section id="coin-about" className="app-panel" aria-labelledby="coin-about-title" data-testid="about">
      <div className="app-panel__head">
        <h2 className="app-head" id="coin-about-title" data-testid="coin-h2">
          <Key variant="head" onPress={onDetails} data-testid="coin-details-open" aria-haspopup="dialog">
            {t('About {name}', { name })}
          </Key>
        </h2>
      </div>
      {paragraphs ? <PLine>{paragraphs[0]}</PLine> : <Note name={t('No description of {name}', { name })} />}
    </section>
  );
}
