import { expect, it } from 'vitest';
import { uiMessage } from './ui-copy';

it('keeps the reason for a stopped sign-in and the required verification level in the requested language', () => {
  expect(uiMessage({ key: 'passkeySignInStopped' }, 'es')).toBe('El inicio de sesión con clave de acceso se canceló o agotó el tiempo.');
  const message = { key: 'verifyFirst', gap: { needs: 'full', held: 'basic' } } as const;
  expect(uiMessage(message, 'fr')).toBe('Niveau Complet nécessaire. Vous avez le niveau Basique.');
  expect(uiMessage(message, 'de')).toBe('Needs Full verification. You have Basic.');
});
