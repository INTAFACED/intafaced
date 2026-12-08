import { useState } from 'react';
import type { SavedScreen } from '@intafaced/contracts/watchlists-preferences';
import { Button, Field, Select } from '@intafaced/ui/lit';
import { useSavedScreens } from '../../watchlists';
import { findByName, kindOf, screenId, withScreen, type ScreenKind } from './model';
import { screenerCopy } from './screener-copy';

type RefusalWords = 'capUnset' | 'capExceeded' | 'versionConflict' | 'notSaved';
function refusalWords(code: string): RefusalWords {
  if (code === 'identity.saved_screen_cap_unset') return 'capUnset';
  if (code === 'identity.saved_screen_cap_exceeded') return 'capExceeded';
  if (code === 'preferences.version_conflict') return 'versionConflict';
  return 'notSaved';
}

/**
 * The account's saved screens, the one open, and saving `current` under a name. `kept.openId` is the screen open at the
 * start; `kept.opened` hears each screen a save opens, so a panel can keep it.
 */
export function useScreenSaves(
  current: () => Omit<SavedScreen, 'id' | 'name'>,
  kept?: { openId?: string | null; opened?: (id: string) => void },
) {
  const { t } = screenerCopy.useCopy();
  const screens = useSavedScreens();
  const [openId, setOpenId] = useState<string | null>(kept?.openId ?? null);
  const [name, setName] = useState('');
  const [replacing, setReplacing] = useState<SavedScreen | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const store = async (id: string, as: string, done: 'savedDone' | 'updatedDone') => {
    const record: SavedScreen = { id, name: as.trim(), ...current() };
    const outcome = await screens.commit((held) => withScreen(held ?? [], record));
    if (outcome.ok) {
      setOpenId(record.id);
      kept?.opened?.(record.id);
      setNotice(t(done, { name: record.name }));
    } else setNotice(t(refusalWords(outcome.code)));
  };
  return {
    screens,
    openId,
    openScreen: screens.value.find((item) => item.id === openId) ?? null,
    name,
    setName,
    replacing,
    notice,
    keep: () => setReplacing(null),
    replace: (target: SavedScreen) => {
      setReplacing(null);
      void store(target.id, target.name, 'savedDone');
    },
    update: (target: SavedScreen) => void store(target.id, target.name, 'updatedDone'),
    save: () => {
      setNotice(null);
      const trimmed = name.trim();
      const existing = findByName(screens.value, trimmed);
      if (!trimmed) setNotice(t('nameNeeded'));
      else if (existing) setReplacing(existing);
      else void store(screenId(trimmed), trimmed, 'savedDone');
    },
    open: (id: string): SavedScreen | null => {
      const saved = screens.value.find((item) => item.id === id) ?? null;
      setNotice(null);
      setReplacing(null);
      setOpenId(saved?.id ?? null);
      if (saved) setName(saved.name);
      return saved;
    },
  };
}

/** The saved screens to open, and the keys that save and update one. `only` lists the screens over one kind of market. */
export function SavedScreens({
  saves,
  open,
  only,
}: {
  saves: ReturnType<typeof useScreenSaves>;
  open: (id: string) => void;
  only?: ScreenKind;
}) {
  const { t } = screenerCopy.useCopy();
  const { screens, openScreen, replacing } = saves;
  const listed = only ? screens.value.filter((item) => kindOf(item.filters) === only) : screens.value;
  const off = screens.status !== 'ready';
  return (
    <div>
      <Select
        label={t('saved')}
        value={openScreen?.id ?? ''}
        onChange={open}
        disabled={off}
        options={[
          { value: '', label: listed.length === 0 ? t('savedNone') : t('savedPick') },
          ...listed.map((item) => ({ value: item.id, label: item.name })),
        ]}
      />
      {screens.status === 'error' ? (
        <p role="alert">
          {t('savedLoadFailed')}{' '}
          <Button type="button" tone="secondary" onClick={screens.reload}>
            {t('retry')}
          </Button>
        </p>
      ) : null}
      <Field
        label={t('screenName')}
        aria-label={t('screenName')}
        value={saves.name}
        maxLength={60}
        onChange={(event) => saves.setName(event.currentTarget.value)}
      />
      <Button type="button" tone="secondary" onClick={saves.save} disabled={off || screens.busy}>
        {t('save')}
      </Button>
      {openScreen ? (
        <Button tone="secondary" type="button" onClick={() => saves.update(openScreen)} disabled={off || screens.busy}>
          {t('update', { name: openScreen.name })}
        </Button>
      ) : null}
      {replacing ? (
        <div role="alertdialog" aria-label={t('replaceAsk', { name: replacing.name })}>
          <p>{t('replaceAsk', { name: replacing.name })}</p>
          <Button tone="secondary" type="button" onClick={() => saves.replace(replacing)}>
            {t('replace')}
          </Button>
          <Button type="button" tone="secondary" onClick={saves.keep}>
            {t('keep')}
          </Button>
        </div>
      ) : null}
      {saves.notice ? <p role="status">{saves.notice}</p> : null}
    </div>
  );
}
