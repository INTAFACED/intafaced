import { Key, TextField, type IconName } from '@intafaced/ui/app';
import { DESK_WORDS_MAX, type DeskSettingsValue, type DeskWord } from '@intafaced/contracts/desk-settings-preferences';
import { useRef, useState, type ReactNode } from 'react';
import { keptSettings, notSavedKey, type Kept } from '../features/trade/screen/perps/desk-settings';
import { perpsSettingsCopy } from '../features/trade/screen/perps/settings-copy';
import { useDeskSettings } from '../features/trade';
import { useWhenSet } from '../shared/outside';
import { changesIn, lineReads, withoutWord, withWord, wordRefusal, type Expansion, type WordDraft } from './saved-words';
import { MOD_KEY, type RowAction } from './search-menu';
import type { CoinWords } from './search-pieces';
import { searchWordCopy } from './search-word-copy';
import type { TypedLine } from './search-trade';

export type KeptWords = Kept<DeskSettingsValue>;
const NONE: readonly DeskWord[] = [];
export const savedIn = (kept: KeptWords | null): readonly DeskWord[] => (kept && keptSettings(kept.record).words) ?? NONE;

export function WithSavedWords({ children }: { children: (kept: KeptWords) => ReactNode }) {
  return children(useDeskSettings());
}

type Asks = 'name' | 'line';
type Page = { readonly on: string } & (
  | { readonly show: 'form'; readonly draft: WordDraft; readonly asks: Asks }
  | { readonly show: 'remove'; readonly word: string }
  | { readonly show: 'said'; readonly text: string }
);
interface WordRow {
  readonly key: string;
  readonly label: string;
  readonly hint: string;
  readonly icon: IconName;
  readonly go: string;
  readonly run: () => void;
  readonly actions?: readonly RowAction[];
}

const LIST = '/words';
const SAVE_KEYS: readonly string[] = [MOD_KEY, 'S'];

export function useSavedWords({
  kept,
  coins,
  query,
  type,
  focus,
}: {
  kept: KeptWords | null;
  coins: CoinWords;
  query: string;
  type: (text: string) => void;
  focus: () => void;
}) {
  const { t } = searchWordCopy.useCopy();
  const settings = perpsSettingsCopy.useCopy();
  const [held, setPage] = useState<Page | null>(null);
  const page = held?.on === query ? held : null;
  const saved = savedIn(kept);
  const turnTo = (next: Omit<Extract<Page, { show: 'form' }>, 'on'> | Omit<Extract<Page, { show: 'remove' }>, 'on'>) =>
    setPage({ ...next, on: query });
  const say = (text: string | null) => {
    setPage(text === null ? null : { on: query, show: 'said', text });
    focus();
  };
  const back = () => say(null);
  const write = async (update: (value: DeskSettingsValue) => DeskSettingsValue): Promise<string | null> => {
    const written = await kept?.change(update);
    return !written || written.ok ? null : settings.t(notSavedKey(written.code));
  };
  const save = async (draft: WordDraft, example: string): Promise<string | null> => {
    let taken = false;
    const failed = await write((value) => {
      taken = (value.words ?? []).some((one) => one.word === draft.word && draft.word !== draft.was);
      return taken ? value : withWord(value, draft);
    });
    if (taken) return t('Refused saved', { word: draft.word });
    if (failed === null) say(t('Word saved', { line: example }));
    return failed;
  };
  const edit = (word: string, line: string, asks: Asks) => turnTo({ show: 'form', draft: { word, line, was: word }, asks });

  const listing = kept !== null && query.trim().toLowerCase().startsWith(LIST);
  const needle = query.trim().toLowerCase().slice(LIST.length).trim();
  const listed = listing ? saved.filter((one) => `${one.word} ${one.line}`.toLowerCase().includes(needle)) : [];
  const rowOf = ({ word, line }: { word: string; line: string }): WordRow => ({
    key: `word:${word}`,
    label: word,
    hint: line,
    icon: 'spark',
    go: t('Use'),
    run: () => type(`${word} `),
    actions: [
      { key: 'edit', label: t('Edit line'), icon: 'note', run: () => edit(word, line, 'line') },
      { key: 'rename', label: t('Rename'), icon: 'repeat', run: () => edit(word, line, 'name') },
      { key: 'remove', label: t('Remove'), icon: 'ban', run: () => turnTo({ show: 'remove', word }) },
    ],
  });
  const removing = page?.show === 'remove' ? page.word : null;
  const listNote =
    kept?.record.status === 'loading'
      ? t('Words loading')
      : kept?.record.status === 'failed'
        ? t('Words failed')
        : saved.length
          ? null
          : t('No words', { keys: SAVE_KEYS.join('+') });

  return {
    note: removing ? t('Remove word', { word: removing }) : page?.show === 'said' ? page.text : listing ? listNote : null,
    rows: ((): WordRow[] | null =>
      removing
        ? [
            { key: 'word:keep', label: t('Keep'), hint: '', icon: 'back', go: t('Keep'), run: back },
            {
              key: 'word:remove',
              label: t('Remove'),
              hint: '',
              icon: 'ban',
              go: t('Remove'),
              run: () => void write((value) => withoutWord(value, removing)).then(say),
            },
          ]
        : listing
          ? listed.map(rowOf)
          : null)(),
    matching: (typed: string): WordRow[] =>
      typed.length < 2 ? [] : saved.filter((one) => one.word.startsWith(typed.toLowerCase())).map(rowOf),
    command: { key: LIST, label: LIST, hint: t('Your words'), icon: 'spark', go: t('Open'), run: () => type(LIST) } satisfies WordRow,
    savable: (line: TypedLine): RowAction[] =>
      (kept?.record.status === 'ready' || kept?.record.status === 'signed-out') && lineReads(line.text, coins)
        ? [
            {
              key: 'save-word',
              label: t('Save as word'),
              icon: 'spark',
              keys: SAVE_KEYS,
              run: () => turnTo({ show: 'form', draft: { word: '', line: line.text.trim(), was: null }, asks: 'name' }),
            },
            { key: 'words', label: t('Saved words'), icon: 'layers', run: () => type(LIST) },
          ]
        : [],
    trouble: ({ word, text, refused }: Expansion): { note: string; detail: string; rows: WordRow[] } => ({
      note:
        refused?.why === 'extra'
          ? t('Not in word', { said: refused.said, word })
          : refused?.why === 'prices'
            ? t('Word has prices', { word, market: refused.market.toUpperCase() })
            : t('Needs edit', { word }),
      detail: refused?.why === 'extra' ? t('Word takes') : refused ? text : t('Needs edit more', { line: text }),
      rows:
        refused?.why === 'extra'
          ? []
          : [{ key: 'word:edit', label: t('Edit line'), hint: '', icon: 'note', go: t('Open'), run: () => edit(word, text, 'line') }],
    }),
    means: ({ word, text }: Expansion) => (
      <p className="finder-say finder-means" data-testid="finder-means">
        {t('Means', { word })} <b>{text}</b>
      </p>
    ),
    form:
      page?.show === 'form' ? (
        <WordForm
          key={`${page.draft.was}:${page.asks}`}
          draft={page.draft}
          asks={page.asks}
          coins={coins}
          back={back}
          refusalOf={(draft) => wordRefusal(draft, saved, coins)}
          save={save}
        />
      ) : null,
  };
}

function exampleOf({ word, line }: WordDraft, coins: CoinWords): string {
  const said = changesIn(line, coins).map(({ from, to }) => line.slice(from, to).replace(/^\$/, ''));
  return [word, ...said].join(' ');
}

function WordForm({
  draft,
  asks,
  coins,
  back,
  refusalOf,
  save,
}: {
  draft: WordDraft;
  asks: Asks;
  coins: CoinWords;
  back: () => void;
  refusalOf: (draft: WordDraft) => ReturnType<typeof wordRefusal>;
  save: (draft: WordDraft, example: string) => Promise<string | null>;
}) {
  const { t } = searchWordCopy.useCopy();
  const [word, setWord] = useState(draft.word);
  const [line, setLine] = useState(draft.line);
  const [pressed, setPressed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const box = useRef<HTMLFormElement>(null);
  useWhenSet(box, (form) => form.current?.querySelector('input')?.select());
  const typed = { ...draft, word: word.trim().toLowerCase(), line: line.trim() };
  const refused = typed.word || pressed ? refusalOf(typed) : null;
  const reads = lineReads(typed.line, coins);
  const says = refused && !(refused === 'shape' && !pressed) ? refused : null;
  const problem = says ? t(`Refused ${says}`, { word: typed.word, most: String(DESK_WORDS_MAX) }) : reads ? failed : t('Line unread');
  const parts = changesIn(typed.line, coins);
  const example = exampleOf({ ...typed, word: typed.word || 'scalp' }, coins);
  return (
    <form
      ref={box}
      className="finder-word"
      data-testid="finder-word-form"
      aria-label={t(draft.was === null ? 'Save as word' : asks === 'line' ? 'Edit line' : 'Rename')}
      onSubmit={(event) => {
        event.preventDefault();
        setPressed(true);
        if (saving || refusalOf(typed) || !reads) return;
        setSaving(true);
        void save(typed, example).then((problem) => {
          setFailed(problem);
          setSaving(false);
        });
      }}
    >
      {asks === 'name' ? (
        <TextField
          label={t('Name')}
          value={word}
          placeholder="scalp"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          bad={says !== null}
          onChange={(event) => setWord(event.target.value)}
        />
      ) : (
        <TextField
          label={t('Line')}
          value={line}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          bad={!reads}
          onChange={(event) => setLine(event.target.value)}
        />
      )}
      <p className="finder-word__line">{marked(typed.line, parts)}</p>
      <p className="finder-word__note">
        {parts.length ? `${t('Changes in it')} ` : ''}
        {t('Try it', { line: example })}
      </p>
      <p className="finder-word__problem" role="alert">
        {problem}
      </p>
      <div className="finder-word__keys">
        <Key variant="quiet" data-finder-back="" onPress={back}>
          {t('Back')}
        </Key>
        <Key variant="lime" type="submit" disabled={saving}>
          {t('Save word')} <kbd className="finder-kbd">↵</kbd>
        </Key>
      </div>
    </form>
  );
}

function marked(line: string, parts: ReturnType<typeof changesIn>): ReactNode[] {
  let at = 0;
  const out = parts.flatMap(({ from, to }) => {
    const before = line.slice(at, from);
    at = to;
    return [before, <u key={from}>{line.slice(from, to)}</u>];
  });
  return [...out, line.slice(at)];
}
