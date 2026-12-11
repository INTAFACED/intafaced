import { useLayoutEffect } from 'react';

export type RootView = { theme: string; upColor: string; phoneChart: string; lang: string; dir: string };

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
