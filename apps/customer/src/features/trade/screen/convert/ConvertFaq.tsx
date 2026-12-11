import { useId, useState } from 'react';
import { Icon, Key } from '@intafaced/ui/app';
import { convertCopy } from './copy';

const QUESTIONS = [
  ['Q price', 'A price'],
  ['Q expire', 'A expire'],
  ['Q where', 'A where'],
] as const;

/** Convert's questions: a panel of rows, each opening its answer in place. */
export function ConvertFaq() {
  const { t } = convertCopy.useCopy();
  const id = useId();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section data-testid="cvt-faq" className="app-panel app-tradefaq" aria-labelledby={`${id}-title`}>
      <div className="app-panel__head">
        <h2 className="app-head" id={`${id}-title`}>
          {t('Questions')}
        </h2>
      </div>
      <ul className="app-rows">
        {QUESTIONS.map(([question, answer], i) => {
          const shown = open === question;
          return (
            <li key={question}>
              <div className="app-tradepick">
                <Key
                  variant="quiet"
                  id={`${id}-q${i}`}
                  aria-expanded={shown}
                  aria-controls={`${id}-a${i}`}
                  onClick={() => setOpen(shown ? null : question)}
                >
                  <span className="app-row__main">
                    <span className="app-row__name">{t(question)}</span>
                  </span>
                  <span className="app-row__chev">
                    <Icon name="chevdown" small />
                  </span>
                </Key>
              </div>
              <div id={`${id}-a${i}`} role="region" aria-labelledby={`${id}-q${i}`} hidden={!shown}>
                <p className="app-tradefaq__a">{t(answer)}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
