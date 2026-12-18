import { z } from 'zod';
import { Icon, Key } from '@intafaced/ui/app';
import { sessionSchema } from '../session';
import { recoveryCodeCopy } from './recovery-code-copy';

export const signInAnswerSchema = sessionSchema.extend({ recoveryCodesLeft: z.number().int().min(0).optional() });
export type SignInAnswer = z.infer<typeof signInAnswerSchema>;

export function RecoveryCodeUsed({
  left,
  onContinue,
  onSecurity,
  heading = 'h1',
}: {
  left: number;
  onContinue: () => void;
  onSecurity: () => void;
  heading?: 'h1' | 'h2' | 'none';
}) {
  const { t, languageFor } = recoveryCodeCopy.useCopy();
  const Heading = heading === 'none' ? null : heading;
  return (
    <section
      data-testid={Heading ? 'recovery-code-used' : undefined}
      className="app-wi__form"
      role={Heading ? 'status' : undefined}
      aria-labelledby={Heading ? 'recovery-used-title' : undefined}
    >
      <div className="app-receipt">
        <span className="app-receipt__mark" data-obsidian-check="true" aria-hidden="true">
          <Icon name="check" />
        </span>
        {Heading && (
          <Heading id="recovery-used-title" className="app-title" lang={languageFor('title')}>
            {t('title')}
          </Heading>
        )}
      </div>
      <p className="app-label app-t2" lang={languageFor('spent')}>
        {t('spent')}
      </p>
      <p className="app-body" lang={languageFor('left')}>
        <strong>{t('left', { count: left })}</strong>
      </p>
      {left === 0 && (
        <p className="app-label app-t2" lang={languageFor('none')}>
          {t('none')}
        </p>
      )}
      <div className="app-keys">
        <Key variant={left === 0 ? 'grey' : 'lime'} onClick={onContinue}>
          {t('continue')}
        </Key>
        <Key variant={left === 0 ? 'lime' : 'grey'} onClick={onSecurity}>
          {t('security')}
        </Key>
      </div>
    </section>
  );
}
