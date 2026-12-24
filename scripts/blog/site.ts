import { resolveAppUrl } from '../../src/utils/siteRouting.ts';
import { MARKETING_ORIGIN } from '../../src/utils/siteUrls.ts';

export const DEFAULT_SITE_ORIGIN = MARKETING_ORIGIN;
export let CANONICAL_ORIGIN = DEFAULT_SITE_ORIGIN;
export let APP_ENTRY_URL = '/app';

/** Configured once by Vite, shared by blog HTML, sitemap and robots.txt. */
export function configurePublicSite(siteUrl?: string, appUrl?: string): void {
  const url = new URL(siteUrl?.trim() || DEFAULT_SITE_ORIGIN);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('VITE_SITE_URL must be an HTTP(S) origin without a path, query or credentials.');
  }
  CANONICAL_ORIGIN = url.origin;
  APP_ENTRY_URL = resolveAppUrl(appUrl);
}
export const SITE_NAME = 'SteadyRenew';
export const BLOG_PATH = '/blog';
export const ZH_BLOG_PATH = '/zh/blog';
export const BLOG_INDEX_TITLE = 'Subscription Guides: Audits & Renewal Tracking';
export const BLOG_INDEX_DESCRIPTION =
  'Practical guides to finding recurring charges, canceling unused subscriptions and free trials, and tracking renewal dates without bank logins.';
export const ZH_BLOG_INDEX_TITLE = '订阅管理指南：自动续费排查、退款与到期提醒';
export const ZH_BLOG_INDEX_DESCRIPTION =
  '覆盖微信、支付宝、Apple、Google Play 与海外 AI 订阅的实用指南：一步步查找隐性自动扣费、关闭不需要的续费、申请试用误扣退款，并提前记录下次续费日期。';

export function isZhLang(lang?: string | null): boolean {
  return Boolean(lang && lang.trim().toLowerCase().startsWith('zh'));
}

export function blogPath(lang?: string | null): string {
  return isZhLang(lang) ? ZH_BLOG_PATH : BLOG_PATH;
}

/** Public HTML URLs use a trailing slash, matching the server's 301. */
export function publicPath(pathname: string): string {
  if (pathname === '/' || pathname === '') return '/';
  const normalized = pathname.startsWith('/') ? pathname : `/${pathname}`;
  return normalized.endsWith('/') ? normalized : `${normalized}/`;
}

export function canonicalUrl(pathname: string): string {
  return `${CANONICAL_ORIGIN}${publicPath(pathname)}`;
}

export function postPath(slug: string, lang?: string | null): string {
  return `${blogPath(lang)}/${slug}`;
}

export function postCanonicalUrl(slug: string, lang?: string | null): string {
  return canonicalUrl(postPath(slug, lang));
}

export function postOutputPath(slug: string, lang?: string | null): string {
  return `${postPath(slug, lang).replace(/^\//, '')}/index.html`;
}

export function isCanonicalHost(url: string): boolean {
  return url.startsWith(`${CANONICAL_ORIGIN}/`) || url === CANONICAL_ORIGIN;
}
