import { sanitizeAttributionRef } from './attribution';

export const SEO_FUNNEL_EVENTS = [
  'blog_view',
  'blog_nav_click',
  'blog_mid_click',
  'blog_cta_click',
  'blog_footer_click',
  'app_entry_attributed',
  'first_sub_created',
  'signup_completed',
] as const;

export type SeoFunnelEvent = typeof SEO_FUNNEL_EVENTS[number];

export const FUNNEL_ENDPOINT = '/api/funnel';
export const FUNNEL_SENT_STORAGE_KEY = 'steadyrenew:funnel-sent';
const MAX_SENT_KEYS = 50;

const FUNNEL_EVENT_SET = new Set<string>(SEO_FUNNEL_EVENTS);

type StorageReadWriter = Pick<Storage, 'getItem' | 'setItem'>;

export function isSeoFunnelEvent(value: unknown): value is SeoFunnelEvent {
  return typeof value === 'string' && FUNNEL_EVENT_SET.has(value);
}

function defaultStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function defaultSendBeacon(url: string, payload: string): boolean {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.sendBeacon !== 'function') {
      return false;
    }
    const blob = new Blob([payload], { type: 'application/json' });
    return navigator.sendBeacon(url, blob);
  } catch {
    return false;
  }
}

export function sendFunnelEvent(
  event: SeoFunnelEvent,
  ref?: string | null,
  options?: {
    sendBeacon?: (url: string, payload: string) => boolean;
    fetchImpl?: typeof fetch;
    endpoint?: string;
  }
): boolean {
  if (!isSeoFunnelEvent(event)) return false;
  const cleanRef = sanitizeAttributionRef(ref);
  if (!cleanRef) return false;

  const endpoint = options?.endpoint ?? FUNNEL_ENDPOINT;
  const payload = JSON.stringify({ ref: cleanRef, event });
  const beacon = options?.sendBeacon ?? defaultSendBeacon;

  if (beacon(endpoint, payload)) {
    return true;
  }

  const fetchImpl =
    options?.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!fetchImpl) return false;

  try {
    void fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true,
    }).catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}

function readSentKeys(storage: StorageReadWriter | null): string[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(FUNNEL_SENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

export function sendFunnelEventOncePerRef(
  event: SeoFunnelEvent,
  ref?: string | null,
  options?: {
    storage?: StorageReadWriter | null;
    sendBeacon?: (url: string, payload: string) => boolean;
    fetchImpl?: typeof fetch;
    endpoint?: string;
  }
): boolean {
  if (!isSeoFunnelEvent(event)) return false;
  const cleanRef = sanitizeAttributionRef(ref);
  if (!cleanRef) return false;

  const storage =
    options && 'storage' in options ? (options.storage ?? null) : defaultStorage();
  const dedupeKey = `${cleanRef}:${event}`;
  const sentKeys = readSentKeys(storage);
  if (sentKeys.includes(dedupeKey)) {
    return false;
  }

  const dispatched = sendFunnelEvent(event, cleanRef, options);
  if (dispatched && storage) {
    try {
      const next = [...sentKeys, dedupeKey].slice(-MAX_SENT_KEYS);
      storage.setItem(FUNNEL_SENT_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage write failures (e.g. private browsing quota restrictions).
    }
  }
  return dispatched;
}
