import { useState } from 'react';
import type { SavedScreen } from '@intafaced/contracts/watchlists-preferences';
import { Button, Field, Select } from '@intafaced/ui/lit';
import { useSavedScreens } from '../../watchlists';
import { SCREEN_NAME_MAX, copyName, findByName, kindOf, screenId, withScreen, withoutScreen, type ScreenKind } from './model';
import { screenerCopy } from './screener-copy';

type RefusalWords = 'capUnset' | 'capExceeded' | 'versionConflict' | 'notSaved';
function refusalWords(code: string): RefusalWords {
  if (code === 'identity.saved_screen_cap_unset') return 'capUnset';
  if (code === 'identity.saved_screen_cap_exceeded') return 'capExceeded';
  if (code === 'preferences.version_conflict') return 'versionConflict';
  return 'notSaved';
}

export function useScreenSaves(
  current: () => Omit<SavedScreen, 'id' | 'name'>,
  kept?: { openId?: string | null; opened?: (id: string | null) => void },
) {
  const { t } = screenerCopy.useCopy();
  const screens = useSavedScreens();
  const [openId, setOpenId] = useState<string | null>(kept?.openId ?? null);
  const [name, setName] = useState('');
  const [replacing, setReplacing] = useState<SavedScreen | null>(null);
  const [deleting, setDeleting] = useState<SavedScreen | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const opened = (id: string | null) => {
    setOpenId(id);
    kept?.opened?.(id);
  };
  const store = async (record: SavedScreen, done: string, show: boolean) => {
    const outcome = await screens.commit((held) => withScreen(held ?? [], record));
    if (outcome.ok) {
      if (show) opened(record.id);
      setNotice(done);
    } else setNotice(t(refusalWords(outcome.code)));
    return outcome.ok;
  };
  const saveAs = (id: string, as: string, done: 'savedDone' | 'updatedDone') =>
    void store({ id, name: as.trim(), ...current() }, t(done, { name: as.trim() }), true);
  const freeName = (wanted: string, own: SavedScreen | null): string | null => {
    const trimmed = wanted.trim();
    const other = findByName(screens.value, trimmed);
    if (!trimmed) setNotice(t('nameNeeded'));
    else if (other && other.id !== own?.id) setNotice(t('nameTaken', { name: other.name }));
    else return trimmed;
    return null;
  };
  return {
    screens,
    openId,
    openScreen: screens.value.find((item) => item.id === openId) ?? null,
    name,
    setName,
    replacing,
    deleting,
    notice,
    fresh: () => {
      setNotice(null);
      setReplacing(null);
      setDeleting(null);
    },
    keep: () => setReplacing(null),
    replace: (target: SavedScreen) => {
      setReplacing(null);
      saveAs(target.id, target.name, 'savedDone');
    },
    update: (target: SavedScreen) => saveAs(target.id, target.name, 'updatedDone'),
    save: () => {
      setNotice(null);
      const trimmed = name.trim();
      const existing = findByName(screens.value, trimmed);
      if (!trimmed) setNotice(t('nameNeeded'));
      else if (existing) setReplacing(existing);
      else saveAs(screenId(trimmed, screens.value), trimmed, 'savedDone');
    },
    rename: (target: SavedScreen) => {
      setNotice(null);
      const as = freeName(name, target);
      if (as === null) return;
      void store({ ...target, name: as }, t('renamedDone', { from: target.name, name: as }), false);
    },
    copy: async (target: SavedScreen): Promise<SavedScreen | null> => {
      setNotice(null);
      const as = copyName(screens.value, target.name, t('copyWord'));
      const record: SavedScreen = { ...target, id: screenId(as, screens.value), name: as };
      if (!(await store(record, t('copiedDone', { name: as }), true))) return null;
      setName(as);
      return record;
    },
    askDelete: (target: SavedScreen) => {
      setNotice(null);
      setReplacing(null);
      setDeleting(target);
    },
    keepSaved: () => setDeleting(null),
    remove: async (target: SavedScreen) => {
      setDeleting(null);
      const outcome = await screens.commit((held) => withoutScreen(held ?? [], target.id));
      if (!outcome.ok) return setNotice(t(refusalWords(outcome.code)));
      if (openId === target.id) opened(null);
      setNotice(t('deletedDone', { name: target.name }));
    },
    open: (id: string): SavedScreen | null => {
      const saved = screens.value.find((item) => item.id === id) ?? null;
      setNotice(null);
      setReplacing(null);
      setDeleting(null);
      setOpenId(saved?.id ?? null);
      if (saved) setName(saved.name);
      return saved;
    },
  };
}

export function SavedScreens({
  saves,
  open,
  only,
  edit,
}: {
  saves: ReturnType<typeof useScreenSaves>;
  open: (id: string) => void;
  only?: ScreenKind;
  edit?: { changed: boolean; show: (saved: SavedScreen) => void };
}) {
  const { t } = screenerCopy.useCopy();
  const { screens, openScreen, replacing, deleting } = saves;
  const listed = only ? screens.value.filter((item) => kindOf(item.filters) === only) : screens.value;
  const off = screens.status !== 'ready';
  const typed = saves.name.trim();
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
        maxLength={SCREEN_NAME_MAX}
        onChange={(event) => saves.setName(event.currentTarget.value)}
      />
      <Button type="button" tone="secondary" onClick={saves.save} disabled={off || screens.busy}>
        {t('save')}
      </Button>
      {openScreen ? (
        <Button
          tone="secondary"
          type="button"
          onClick={() => saves.update(openScreen)}
          disabled={off || screens.busy || edit?.changed === false}
        >
          {t('update', { name: openScreen.name })}
        </Button>
      ) : null}
      {openScreen && edit ? (
        <div className="scan-manage">
          {edit.changed ? (
            <Button tone="secondary" type="button" onClick={() => edit.show(openScreen)}>
              {t('revert')}
            </Button>
          ) : null}
          <Button
            tone="secondary"
            type="button"
            aria-label={t('renameAsk', { name: openScreen.name, to: typed })}
            onClick={() => saves.rename(openScreen)}
            disabled={off || screens.busy || typed === '' || typed === openScreen.name}
          >
            {t('rename')}
          </Button>
          <Button
            tone="secondary"
            type="button"
            aria-label={t('copyAsk', { name: openScreen.name })}
            onClick={() =>
              void saves.copy(openScreen).then((made) => {
                if (made) edit.show(made);
              })
            }
            disabled={off || screens.busy}
          >
            {t('copy')}
          </Button>
          <Button
            tone="secondary"
            type="button"
            aria-label={t('deleteAsk', { name: openScreen.name })}
            onClick={() => saves.askDelete(openScreen)}
            disabled={off || screens.busy}
          >
            {t('delete')}
          </Button>
        </div>
      ) : null}
      {replacing ? (
        <div role="alertdialog" className={edit ? 'scan-ask' : undefined} aria-label={t('replaceAsk', { name: replacing.name })}>
          <p>{t('replaceAsk', { name: replacing.name })}</p>
          <Button tone="secondary" type="button" onClick={() => saves.replace(replacing)}>
            {t('replace')}
          </Button>
          <Button type="button" tone="secondary" onClick={saves.keep}>
            {t('keep')}
          </Button>
        </div>
      ) : null}
      {deleting ? (
        <div role="alertdialog" className={edit ? 'scan-ask' : undefined} aria-label={t('deleteSure', { name: deleting.name })}>
          <p>{t('deleteSure', { name: deleting.name })}</p>
          <Button tone="secondary" type="button" onClick={() => void saves.remove(deleting)}>
            {t('deleteIt')}
          </Button>
          <Button type="button" tone="secondary" onClick={saves.keepSaved}>
            {t('keep')}
          </Button>
        </div>
      ) : null}
      {saves.notice ? <p role="status">{saves.notice}</p> : null}
    </div>
  );
}
