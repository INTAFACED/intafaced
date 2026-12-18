import { useEffect } from 'react';

export function useBannerOffset() {
  useEffect(() => {
    const apply = () => {
      const banner = document.getElementById('local-test-stack-banner');
      const height = banner && !banner.hidden ? Math.round(banner.getBoundingClientRect().height) : 0;
      if (banner && height > 0 && !banner.hasAttribute('data-obscures')) banner.setAttribute('data-obscures', 'top');
      const offset = `${height}px`;
      document.documentElement.style.setProperty('--if-banner-offset', offset);
      document.documentElement.style.setProperty('--app-banner-offset', offset);
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.body, { childList: true });
    return () => observer.disconnect();
  }, []);
}
