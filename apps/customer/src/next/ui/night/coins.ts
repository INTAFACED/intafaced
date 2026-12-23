/** Every coin picture in one piece. Asked for one by one, they would tell our host what an account holds. */
const FILES = import.meta.glob<string>('./coins/*', { eager: true, query: '?inline', import: 'default' });
export const COINS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(FILES).map(([path, picture]) => [path.replace(/^.*\/|\.\w+$/g, ''), picture]),
);
