export const HOMEPAGE_CLICK_EVENT = 'homepage_nav_click' as const;

export interface HomepageClickPayload {
  slot: string;
  item: string;
  targetPath: string;
  variant: string;
  locale: string;
}

export interface HomepageAnalyticsTarget {
  __awAnalyticsReady?: boolean;
  gtag?: (...args: unknown[]) => void;
  pvuv?: (...args: unknown[]) => void;
}

declare global {
  interface Window extends HomepageAnalyticsTarget {}
}

/** Send a homepage navigation event to GA (when consented) and GeFeiSites PVUV (when present). */
export function trackHomepageClick(
  target: HomepageAnalyticsTarget,
  payload: HomepageClickPayload,
): boolean {
  const data = {
    slot: payload.slot,
    item: payload.item,
    target_path: payload.targetPath,
    variant: payload.variant,
    locale: payload.locale,
  };
  let sent = false;

  if (target.__awAnalyticsReady && typeof target.gtag === 'function') {
    target.gtag('event', HOMEPAGE_CLICK_EVENT, data);
    sent = true;
  }
  if (typeof target.pvuv === 'function') {
    target.pvuv('event', HOMEPAGE_CLICK_EVENT, data);
    sent = true;
  }

  return sent;
}
