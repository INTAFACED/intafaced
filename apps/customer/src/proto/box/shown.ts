export const isShown = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

export function whenShown(): Promise<void> {
  if (isShown()) return Promise.resolve();
  return new Promise((resolve) => {
    const look = () => {
      if (!isShown()) return;
      document.removeEventListener('visibilitychange', look);
      resolve();
    };
    document.addEventListener('visibilitychange', look);
  });
}
