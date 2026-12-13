import { useEffect } from 'react';

export function useBannerOffset() {
  useEffect(() => {
    const apply = () => {
      const banner = document.getElementById('local-test-stack-banner');
      if (banner && !banner.hasAttribute('data-obscures')) banner.setAttribute('data-obscures', 'top');
      const offset = banner ? `${Math.round(banner.getBoundingClientRect().height)}px` : '0px';
      document.documentElement.style.setProperty('--if-banner-offset', offset);
      document.documentElement.style.setProperty('--app-banner-offset', offset);
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.body, { childList: true });
    return () => observer.disconnect();
  }, []);
}
