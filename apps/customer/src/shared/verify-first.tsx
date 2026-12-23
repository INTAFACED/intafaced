import type { Refusal } from '@intafaced/ui/lit/templates';
import { currentPreferences } from './preferences';
import { uiCopy, verifyWords, type UiMessage } from './ui-copy';

/** A refusal by a verification gate, or anything that carries its words. */
export type VerifyRefusal = { code?: string | null; messageCopy?: UiMessage };

export function VerifyFirstNote({ failure }: { failure?: VerifyRefusal }) {
  const { t, languageFor, directionFor } = uiCopy.useCopy();
  const words = verifyWords(t, failure?.messageCopy?.gap);
  const written = { lang: languageFor('verifyFirstTitle'), dir: directionFor('verifyFirstTitle') };
  return (
    <div data-testid="failure" className="lt-refusal" data-refusal="verify" data-code={failure?.code ?? undefined} role="status">
      <h3 className="lt-refusal-title" data-level={words.short ? undefined : ''} {...written}>
        {words.title}
      </h3>
      <p className="lt-refusal-body" {...written}>
        {words.body}
      </p>
      <a className="lt-link" href="/verification" {...written}>
        {t('verifyNow')}
      </a>
    </div>
  );
}

export function verifyFirstRefusal(failure?: VerifyRefusal): Refusal {
  const { t } = uiCopy.forLocale(currentPreferences().language);
  const words = verifyWords(t, failure?.messageCopy?.gap);
  return {
    variant: 'refused',
    title: words.title,
    body: words.body,
    action: { label: t('verifyNow'), href: '/verification' },
  };
}
