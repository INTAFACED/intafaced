import { usePreferences, useResolvedTheme } from '../../shared/preferences';
import { renderedUiLanguage, useCopyRevision } from '../../shared/i18n';
import { uiDirection } from '../../shared/locale';
import { useRootView } from '../../shared/root-view';

export function ApplyView() {
  const preferences = usePreferences();
  const theme = useResolvedTheme(preferences.theme);
  useCopyRevision();
  const rendered = renderedUiLanguage(preferences.language);
  useRootView({
    theme,
    upColor: preferences.upColor,
    phoneChart: preferences.phoneChart,
    lang: rendered,
    dir: uiDirection(rendered),
  });
  return null;
}
