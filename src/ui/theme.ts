import { useLayoutEffect, useState } from 'react';

export type Theme = 'light' | 'dark';

const STORAGE_KEY = 'workshop-theme';
const PAGE_COLOR: Record<Theme, string> = { light: '#FFFFFF', dark: '#0E1117' };

/**
 * The theme of the page, light unless the user chose dark. `index.html` reads the last choice before anything is
 * drawn, so that a dark page does not flash white; from there on it is kept here.
 */
export function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'));

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', PAGE_COLOR[theme]);
  }, [theme]);

  const toggle = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Some frames have no storage: the choice then lasts as long as the page.
    }
  };
  return [theme, toggle];
}
