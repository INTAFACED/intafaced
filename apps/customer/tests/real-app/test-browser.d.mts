import type { Browser, BrowserType } from '@playwright/test';

export declare const BROWSER_HOOK_TIMEOUT: number;
export declare const BROWSER_TEST_TIMEOUT: number;
export declare function testBrowserArgs(platform?: string): string[];
export declare function launchTestBrowser(options?: {
  type?: BrowserType;
  timeout?: number;
}): Promise<{ browser: Browser | null; why: string }>;
