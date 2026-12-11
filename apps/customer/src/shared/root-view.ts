import { useLayoutEffect } from 'react';

/** What the page's root element says about the view: its theme, colours, phone chart, language and direction. */
export type RootView = { theme: string; upColor: string; phoneChart: string; lang: string; dir: string };

/**
 * The page's root element (`<html>`) kept in step with the person's view choices (garden/no-effect-in-product): its
 * `data-theme`, `data-up-color`, `data-phone-chart`, `lang` and `dir` are set before paint whenever one changes.
 */
export function useRootView({ theme, upColor, phoneChart, lang, dir }: RootView): void {
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.dataset.upColor = upColor;
    root.dataset.phoneChart = phoneChart;
    root.lang = lang;
    root.dir = dir;
  }, [theme, upColor, phoneChart, lang, dir]);
}
