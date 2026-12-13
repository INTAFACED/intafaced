import { z } from 'zod';
import { Button } from '@intafaced/ui/lit';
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
      className="lt-stack"
      role={Heading ? 'status' : undefined}
      aria-labelledby={Heading ? 'recovery-used-title' : undefined}
    >
      {Heading && (
        <Heading id="recovery-used-title" lang={languageFor('title')}>
          {t('title')}
        </Heading>
      )}
      <p lang={languageFor('spent')}>{t('spent')}</p>
      <p lang={languageFor('left')}>
        <strong>{t('left', { count: left })}</strong>
      </p>
      {left === 0 && <p lang={languageFor('none')}>{t('none')}</p>}
      <div className="lt-actions">
        <Button tone={left === 0 ? 'secondary' : 'primary'} onClick={onContinue}>
          {t('continue')}
        </Button>
        <Button tone={left === 0 ? 'primary' : 'secondary'} onClick={onSecurity}>
          {t('security')}
        </Button>
      </div>
    </section>
  );
}
