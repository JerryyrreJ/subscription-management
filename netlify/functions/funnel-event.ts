import type { Config, Handler, HandlerEvent } from '@netlify/functions';
import { sanitizeAttributionRef } from '../../src/utils/attribution';
import { isSeoFunnelEvent, SEO_FUNNEL_EVENTS, type SeoFunnelEvent } from '../../src/utils/funnel';
import { getOptionalSupabaseAdminConfig } from './_shared/env';
import { jsonResponse, parseJsonObject } from './_shared/http';
import { createSupabaseAdminClient } from './_shared/supabase';
import { runtimeEnvironment, webHandler } from './_shared/webHandler';

export { SEO_FUNNEL_EVENTS };

const MAX_BODY_BYTES = 1024;
const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };

export interface FunnelEventRecorder {
  record(ref: string, event: SeoFunnelEvent): Promise<void>;
}

export interface FunnelEventDependencies {
  recorder: FunnelEventRecorder | null;
  allowedOrigins: Set<string>;
}

function normalizeOrigin(value?: string): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

export function buildAllowedOrigins(env: Record<string, string | undefined>): Set<string> {
  const origins = new Set<string>(['https://steadyrenew.com']);
  for (const candidate of [env.URL, env.DEPLOY_PRIME_URL, env.SITE_URL, env.VITE_SITE_URL]) {
    const normalized = normalizeOrigin(candidate);
    if (normalized) origins.add(normalized);
  }
  return origins;
}

export function isOriginAllowed(origin: string | undefined, allowedOrigins: Set<string>): boolean {
  if (!origin) return true;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (allowedOrigins.has(parsed.origin)) return true;
  if (
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
  ) {
    return true;
  }
  return false;
}

function getHeader(headers: HandlerEvent['headers'], target: string): string | undefined {
  const lower = target.toLowerCase();
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === lower) return value;
  }
  return undefined;
}

function createDefaultDependencies(): FunnelEventDependencies {
  const allowedOrigins = buildAllowedOrigins(runtimeEnvironment);
  const config = getOptionalSupabaseAdminConfig(runtimeEnvironment);
  if (!config) {
    return { recorder: null, allowedOrigins };
  }
  const database = createSupabaseAdminClient(config);
  return {
    allowedOrigins,
    recorder: {
      async record(ref: string, event: SeoFunnelEvent): Promise<void> {
        const { error } = await database.rpc('record_seo_funnel_event', {
          p_ref: ref,
          p_event: event,
        });
        if (error) throw error;
      },
    },
  };
}

export const createFunnelEventHandler = (
  dependenciesFactory: () => FunnelEventDependencies = createDefaultDependencies
): Handler => async event => {
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: {
        ...NO_STORE_HEADERS,
        Allow: 'POST, OPTIONS',
      },
      body: '',
    };
  }

  if (event.httpMethod !== 'POST') {
    return jsonResponse(
      405,
      { error: { code: 'method_not_allowed', message: 'Use POST' } },
      { ...NO_STORE_HEADERS, Allow: 'POST, OPTIONS' }
    );
  }

  let deps: FunnelEventDependencies;
  try {
    deps = dependenciesFactory();
  } catch (error) {
    console.error('[Funnel Event] Configuration error:', error instanceof Error ? error.message : 'unknown');
    return jsonResponse(500, { error: { code: 'config_error', message: 'Server configuration error' } }, NO_STORE_HEADERS);
  }

  const origin = getHeader(event.headers, 'origin');
  if (!isOriginAllowed(origin, deps.allowedOrigins)) {
    return jsonResponse(403, { error: { code: 'forbidden_origin', message: 'Origin not allowed' } }, NO_STORE_HEADERS);
  }

  const rawBody = event.body ?? '';
  if (Buffer.byteLength(rawBody, 'utf8') > MAX_BODY_BYTES) {
    return jsonResponse(413, { error: { code: 'payload_too_large', message: 'Payload exceeds 1024 bytes' } }, NO_STORE_HEADERS);
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = parseJsonObject(rawBody);
  } catch {
    return jsonResponse(400, { error: { code: 'invalid_json', message: 'Body must be a JSON object' } }, NO_STORE_HEADERS);
  }

  const ref = sanitizeAttributionRef(typeof parsed.ref === 'string' ? parsed.ref : null);
  const funnelEvent = parsed.event;
  if (!ref || !isSeoFunnelEvent(funnelEvent)) {
    return jsonResponse(
      400,
      { error: { code: 'invalid_payload', message: 'Valid ref and event are required' } },
      NO_STORE_HEADERS
    );
  }

  if (!deps.recorder) {
    return jsonResponse(202, { ok: true, skipped: true }, NO_STORE_HEADERS);
  }

  try {
    await deps.recorder.record(ref, funnelEvent);
    return {
      statusCode: 204,
      headers: NO_STORE_HEADERS,
      body: '',
    };
  } catch (error) {
    console.error(
      '[Funnel Event] Failed to record event:',
      error instanceof Error ? error.message : 'unknown'
    );
    return jsonResponse(500, { error: { code: 'internal_error', message: 'Unable to record event' } }, NO_STORE_HEADERS);
  }
};

export const handler = createFunnelEventHandler();
export default webHandler(handler);
export const config: Config = {};
