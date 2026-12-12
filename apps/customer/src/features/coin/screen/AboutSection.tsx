import { aboutFor } from './about';
import { coinCopy } from './copy';

export function AboutSection({ asset, name }: { asset: string; name: string }) {
  const { t } = coinCopy.useCopy();
  const paragraphs = aboutFor(asset);
  if (!paragraphs) return null;
  return (
    <section id="coin-about" className="app-panel coin-about" aria-labelledby="coin-about-title" data-testid="about">
      <div className="app-panel__head">
        <h2 className="app-head" id="coin-about-title" data-testid="coin-h2">
          {t('About {name}', { name })}
        </h2>
      </div>
      <div className="coin-words">
        {paragraphs.map((text) => (
          <p key={text}>{text}</p>
        ))}
      </div>
    </section>
  );
}
