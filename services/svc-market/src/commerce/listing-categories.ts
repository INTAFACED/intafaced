import type { MarketListingCategory } from '@intafaced/contracts';
import { isMarketListingCategory, MARKET_LISTING_CATEGORIES } from '@intafaced/contracts/market-listing-categories';
import { MarketError } from '../vendor-service.js';

export const MARKET_CATEGORY_INVALID = 'market.category_invalid' as const;

const MARKET_LISTING_CATEGORY_UNSET = 'market.listing_category_unset' as const;

export const MARKET_CATEGORY_REASON_SHORT = 'market.category_reason_short' as const;

export const MARKET_CATEGORY_BUSINESS_KEY_REQUIRED = 'market.category_business_key_required' as const;

export const MARKET_CATEGORY_NOT_WRITTEN = 'market.category_not_written' as const;

export function listingCategoryEnum(): readonly MarketListingCategory[] {
  return [...MARKET_LISTING_CATEGORIES];
}

export function requireListingCategory(category: string | null | undefined): MarketListingCategory {
  if (category == null || category.trim() === '') {
    throw new MarketError(MARKET_LISTING_CATEGORY_UNSET, MARKET_LISTING_CATEGORY_UNSET);
  }
  const slug = category.trim();
  if (!isMarketListingCategory(slug)) {
    throw new MarketError(MARKET_CATEGORY_INVALID, MARKET_CATEGORY_INVALID);
  }
  return slug;
}

export function optionalListingCategory(category: string | null | undefined): MarketListingCategory | null {
  if (category == null || category.trim() === '') return null;
  return requireListingCategory(category);
}
