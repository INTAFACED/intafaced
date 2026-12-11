import { studiesCopy, isWord } from './copy';

type StudiesTranslate = ReturnType<typeof studiesCopy.useCopy>['t'];
export interface StudiesWords {
  t: StudiesTranslate;
  word: (text: string) => string;
}

export function useWords(): StudiesWords {
  const { t } = studiesCopy.useCopy();
  const plain = t as unknown as (key: string) => string;
  const word = (text: string): string => (isWord(text) ? plain(text) : text);
  return { t, word };
}
