import { supportKbParagraphs } from '@intafaced/contracts/support-kb-library';
import { publishedCopy, publishedLanguageFor } from '../../shared/copy';
import type { UiLocale } from '../../shared/i18n';

type KbTextSource = { id?: string; titleKey: string; bodyKey: string; title?: string; body?: string; language?: string };

/** The published articles say "test network" and "TEST USDC"; no screen may, so the beta's own words are drawn. */
export const betaWords = (text: string) =>
  text
    .replace(/\bTEST USDC\b/g, 'beta USDC')
    .replace(/\bon (?:a|the) test network\b/gi, (said) =>
      said.startsWith('O') ? 'On the beta' : 'on a network made for trying things out',
    )
    .replace(/\b([Tt])est money\b/g, (_, first: string) => (first === 'T' ? 'Beta money' : 'beta money'));

function publishedBody(id: string | undefined, body: string) {
  if (id !== 'kb-test-money' && id !== 'kb-beta-guide') return betaWords(body);
  return betaWords(
    body.replace(
      /, cannot be sold or sent to a bank, and every screen that shows it says TEST\./,
      ' and cannot be sold or sent to a bank.',
    ),
  );
}

export function kbArticleText(article: KbTextSource, locale?: UiLocale) {
  if (article.title && article.body)
    return {
      title: betaWords(article.title),
      body: publishedBody(article.id, article.body),
      titleLanguage: article.language,
      bodyLanguage: article.language,
      stored: true,
    };
  return {
    title: publishedCopy(article.titleKey, locale),
    body: publishedCopy(article.bodyKey, locale),
    titleLanguage: publishedLanguageFor(article.titleKey, locale),
    bodyLanguage: publishedLanguageFor(article.bodyKey, locale),
    stored: false,
  };
}

export type KbBlock =
  | { kind: 'text' | 'heading'; text: string }
  | { kind: 'steps'; steps: string[] }
  | { kind: 'facts'; facts: { label: string; value: string }[] }
  | { kind: 'note'; name: string; sub: string };

const STEP = /^\d+\.\s+(?=\S)/;
const FACT = /^-\s+([^:]+):\s+(\S.*)$/;

export function kbBlocks({ body, stored }: { body: string; stored: boolean }): KbBlock[] {
  if (!stored) return body.split(/(?<=[.!?])\s+/).map((text) => ({ kind: 'text', text }));
  return supportKbParagraphs(body).map((text): KbBlock => {
    const lines = text.split('\n').map((line) => line.trim());
    if (lines.length === 1 && text.startsWith('## ')) return { kind: 'heading', text: text.slice(3).trim() };
    if (text.startsWith('! ')) return { kind: 'note', name: lines[0]!.slice(2).trim(), sub: lines.slice(1).join(' ') };
    if (lines.every((line) => STEP.test(line))) return { kind: 'steps', steps: lines.map((line) => line.replace(STEP, '')) };
    const facts = lines.map((line) => FACT.exec(line));
    if (facts.every((fact) => fact !== null)) return { kind: 'facts', facts: facts.map((f) => ({ label: f[1]!.trim(), value: f[2]! })) };
    return { kind: 'text', text };
  });
}

export const kbPlainText = (body: string) => body.replace(/^(?:## |! |- )/gm, '');

const WORDS_A_MINUTE = 200;
export const kbMinutes = (body: string) => Math.max(1, Math.round(kbPlainText(body).split(/\s+/).filter(Boolean).length / WORDS_A_MINUTE));
