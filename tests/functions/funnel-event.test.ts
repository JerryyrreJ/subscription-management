import test from 'node:test';
import assert from 'node:assert/strict';
import type { HandlerEvent } from '@netlify/functions';
import {
  createFunnelEventHandler,
  type FunnelEventDependencies,
} from '../../netlify/functions/funnel-event.ts';

function makeEvent(overrides: Partial<HandlerEvent> = {}): HandlerEvent {
  return {
    rawUrl: 'https://steadyrenew.com/api/funnel',
    rawQuery: '',
    path: '/api/funnel',
    httpMethod: 'POST',
    headers: { origin: 'https://steadyrenew.com' },
    multiValueHeaders: {},
    queryStringParameters: {},
    multiValueQueryStringParameters: {},
    body: JSON.stringify({ ref: 'blog-apple-free-trial-charge-refund', event: 'blog_view' }),
    isBase64Encoded: false,
    ...overrides,
  };
}

function depsWithRecorder(recorded: Array<{ ref: string; event: string }>): FunnelEventDependencies {
  return {
    allowedOrigins: new Set(['https://steadyrenew.com']),
    recorder: {
      async record(ref, event) {
        recorded.push({ ref, event });
      },
    },
  };
}

test('funnel-event rejects non-POST methods with 405 and answers OPTIONS with 204', async () => {
  const handler = createFunnelEventHandler(() => depsWithRecorder([]));

  const getRes = await handler(makeEvent({ httpMethod: 'GET', body: null }), {} as never);
  assert.equal(getRes?.statusCode, 405);
  assert.equal(getRes?.headers?.Allow, 'POST, OPTIONS');

  const optRes = await handler(makeEvent({ httpMethod: 'OPTIONS', body: null }), {} as never);
  assert.equal(optRes?.statusCode, 204);
});

test('funnel-event rejects disallowed origins with 403 and allows localhost http', async () => {
  const recorded: Array<{ ref: string; event: string }> = [];
  const handler = createFunnelEventHandler(() => depsWithRecorder(recorded));

  const badRes = await handler(
    makeEvent({ headers: { origin: 'https://evil.example' } }),
    {} as never
  );
  assert.equal(badRes?.statusCode, 403);
  assert.equal(recorded.length, 0);

  const localRes = await handler(
    makeEvent({ headers: { origin: 'http://localhost:5173' } }),
    {} as never
  );
  assert.equal(localRes?.statusCode, 204);
  assert.equal(recorded.length, 1);
});

test('funnel-event rejects oversized payloads with 413 and invalid fields with 400', async () => {
  const handler = createFunnelEventHandler(() => depsWithRecorder([]));

  const bigRes = await handler(
    makeEvent({ body: JSON.stringify({ ref: 'blog-a', event: 'blog_view', pad: 'x'.repeat(1200) }) }),
    {} as never
  );
  assert.equal(bigRes?.statusCode, 413);

  const badJsonRes = await handler(makeEvent({ body: '{oops' }), {} as never);
  assert.equal(badJsonRes?.statusCode, 400);

  const badRefRes = await handler(
    makeEvent({ body: JSON.stringify({ ref: 'INVALID REF!', event: 'blog_view' }) }),
    {} as never
  );
  assert.equal(badRefRes?.statusCode, 400);

  const badEventRes = await handler(
    makeEvent({ body: JSON.stringify({ ref: 'blog-a', event: 'not_allowed' }) }),
    {} as never
  );
  assert.equal(badEventRes?.statusCode, 400);
});

test('funnel-event skips gracefully with 202 when Supabase admin env is unconfigured', async () => {
  const handler = createFunnelEventHandler(() => ({
    allowedOrigins: new Set(['https://steadyrenew.com']),
    recorder: null,
  }));

  const res = await handler(makeEvent(), {} as never);
  assert.equal(res?.statusCode, 202);
  assert.deepEqual(JSON.parse(res?.body ?? '{}'), { ok: true, skipped: true });
});

test('funnel-event records valid event and returns 204 no-store', async () => {
  const recorded: Array<{ ref: string; event: string }> = [];
  const handler = createFunnelEventHandler(() => depsWithRecorder(recorded));

  const res = await handler(
    makeEvent({
      body: JSON.stringify({
        ref: 'zh-blog-how-to-cancel-auto-renew',
        event: 'blog_mid_click',
      }),
    }),
    {} as never
  );

  assert.equal(res?.statusCode, 204);
  assert.equal(res?.headers?.['Cache-Control'], 'no-store');
  assert.deepEqual(recorded, [
    { ref: 'zh-blog-how-to-cancel-auto-renew', event: 'blog_mid_click' },
  ]);
});
