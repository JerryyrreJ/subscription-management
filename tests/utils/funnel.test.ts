import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FUNNEL_SENT_STORAGE_KEY,
  isSeoFunnelEvent,
  SEO_FUNNEL_EVENTS,
  sendFunnelEvent,
  sendFunnelEventOncePerRef,
} from '../../src/utils/funnel.ts';

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    dump: () => data,
  };
}

test('isSeoFunnelEvent allows only fixed enum values', () => {
  for (const event of SEO_FUNNEL_EVENTS) {
    assert.equal(isSeoFunnelEvent(event), true);
  }
  assert.equal(isSeoFunnelEvent('arbitrary_event'), false);
  assert.equal(isSeoFunnelEvent(''), false);
  assert.equal(isSeoFunnelEvent(null), false);
});

test('sendFunnelEvent rejects invalid refs/events and posts clean JSON via sendBeacon', () => {
  const calls: Array<{ url: string; payload: string }> = [];
  const beacon = (url: string, payload: string) => {
    calls.push({ url, payload });
    return true;
  };

  assert.equal(sendFunnelEvent('blog_view', null, { sendBeacon: beacon }), false);
  assert.equal(sendFunnelEvent('blog_view', '../evil', { sendBeacon: beacon }), false);
  assert.equal(
    sendFunnelEvent('unknown' as never, 'blog-audit', { sendBeacon: beacon }),
    false
  );
  assert.equal(calls.length, 0);

  assert.equal(
    sendFunnelEvent('blog_cta_click', 'blog-apple-free-trial-charge-refund', {
      sendBeacon: beacon,
    }),
    true
  );
  assert.deepEqual(calls, [
    {
      url: '/api/funnel',
      payload: JSON.stringify({
        ref: 'blog-apple-free-trial-charge-refund',
        event: 'blog_cta_click',
      }),
    },
  ]);
});

test('sendFunnelEvent falls back to fetch when sendBeacon returns false', () => {
  const fetched: Array<{ url: string; init?: RequestInit }> = [];
  const ok = sendFunnelEvent('app_entry_attributed', 'zh-blog-how-to-cancel-auto-renew', {
    sendBeacon: () => false,
    fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
      fetched.push({ url: String(url), init });
      return new Response(null, { status: 204 });
    }) as typeof fetch,
  });

  assert.equal(ok, true);
  assert.equal(fetched.length, 1);
  assert.equal(fetched[0]?.url, '/api/funnel');
  assert.equal(fetched[0]?.init?.method, 'POST');
  assert.equal(fetched[0]?.init?.keepalive, true);
  assert.equal(
    fetched[0]?.init?.body,
    JSON.stringify({
      ref: 'zh-blog-how-to-cancel-auto-renew',
      event: 'app_entry_attributed',
    })
  );
});

test('sendFunnelEventOncePerRef deduplicates per ref and event', () => {
  const storage = memoryStorage();
  const sent: string[] = [];
  const beacon = (_url: string, payload: string) => {
    sent.push(payload);
    return true;
  };

  assert.equal(
    sendFunnelEventOncePerRef('first_sub_created', 'blog-a', { storage, sendBeacon: beacon }),
    true
  );
  assert.equal(
    sendFunnelEventOncePerRef('first_sub_created', 'blog-a', { storage, sendBeacon: beacon }),
    false
  );
  assert.equal(
    sendFunnelEventOncePerRef('signup_completed', 'blog-a', { storage, sendBeacon: beacon }),
    true
  );
  assert.equal(
    sendFunnelEventOncePerRef('first_sub_created', 'blog-b', { storage, sendBeacon: beacon }),
    true
  );
  assert.equal(sent.length, 3);
  assert.ok(storage.dump().get(FUNNEL_SENT_STORAGE_KEY)?.includes('blog-a:first_sub_created'));
});
