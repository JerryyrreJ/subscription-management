import test from 'node:test';
import assert from 'node:assert/strict';
import { createSubscriptionsApiHandler } from '../../netlify/functions/api-v1-subscriptions.ts';
import { hashApiKey, hashClientIdentity } from '../../netlify/functions/_shared/apiKeys.ts';
import {
  createFakeSupabaseClient,
  event,
  expectHandlerResponse,
  parseJsonResponse,
  type QueryState,
} from './apiTestHelpers.ts';

const apiKey = 'subm_test_api_key';
const apiKeyId = '22222222-2222-4222-8222-222222222222';
const userId = '11111111-1111-4111-8111-111111111111';

const limits = {
  requestsPerMinute: 60,
  activeKeys: 5,
  failedAuthRequestsPerHour: 300,
  rateLimitRetentionHours: 48,
};

const subscriptionRow = {
  id: '33333333-3333-4333-8333-333333333333',
  user_id: userId,
  name: 'Netflix',
  category: 'Streaming',
  amount: 15.99,
  currency: 'USD',
  period: 'monthly',
  last_payment_date: '2026-06-01',
  next_payment_date: '2026-07-01',
  billing_anchor_day: 1,
  custom_date: null,
  notification_enabled: true,
  status: 'active',
  created_at: '2026-06-16T00:00:00.000Z',
  updated_at: '2026-06-16T00:00:00.000Z',
};

const createDatabase = (
  subscriptionResolver: (state: QueryState) => { data: unknown; error: { message: string } | null },
  options: {
    rateLimitAllowed?: boolean;
    lookupFound?: boolean;
    lookupLimited?: boolean;
    lookupScopes?: string[];
    touchError?: { message: string } | null;
  } = {}
) => createFakeSupabaseClient((state: QueryState) => {
  if (state.table === 'api_keys' && state.operation === 'update') {
    return { data: null, error: options.touchError ?? null };
  }

  if (state.table === 'user_profiles') {
    return { data: { is_premium: false }, error: null };
  }

  if (state.table === 'api_audit_log') {
    return { data: null, error: null };
  }

  if (state.table === 'subscriptions') {
    return subscriptionResolver(state);
  }

  return { data: null, error: { message: `Unexpected query: ${state.table}` } };
}, (name, args) => {
  if (name === 'lookup_api_key_for_auth') {
    assert.equal(args.p_key_hash, hashApiKey(apiKey));
    assert.match(String(args.p_identity_hash), /^[a-f0-9]{64}$/);
    assert.equal(args.p_failure_limit, limits.failedAuthRequestsPerHour);

    if (options.lookupLimited) {
      return {
        data: [{ limited: true, id: null, user_id: null, key_prefix: null, scopes: null }],
        error: null,
      };
    }

    if (options.lookupFound === false) {
      return {
        data: [{ limited: false, id: null, user_id: null, key_prefix: null, scopes: null }],
        error: null,
      };
    }

    return {
      data: [{
        limited: false,
        id: apiKeyId,
        user_id: userId,
        key_prefix: apiKey.slice(0, 14),
        scopes: options.lookupScopes ?? ['read', 'write'],
      }],
      error: null,
    };
  }

  assert.equal(name, 'consume_api_user_minute_limit');
  assert.equal(args.p_user_id, userId);
  assert.equal(Object.hasOwn(args, 'p_api_key_id'), false);

  return {
    data: [{
      allowed: options.rateLimitAllowed ?? true,
      request_count: options.rateLimitAllowed === false ? 60 : 1,
      remaining: options.rateLimitAllowed === false ? 0 : 59,
      reset_at: '2026-06-16T01:00:00.000Z',
    }],
    error: null,
  };
});

test('lists subscriptions for the API key owner and includes rate limit headers', async () => {
  const database = createDatabase(() => ({
    data: [subscriptionRow],
    error: null,
  }));
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-1',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'GET',
    '/api/v1/subscriptions',
    { authorization: `Bearer ${apiKey}` }
  ), {} as never));
  const body = parseJsonResponse<{ data: Array<{ id: string; nextPaymentDate: string }> }>(response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers?.['X-RateLimit-Limit'], '60');
  assert.equal(response.headers?.['X-RateLimit-Remaining'], '59');
  assert.equal(body.data[0].id, subscriptionRow.id);
  assert.equal(body.data[0].nextPaymentDate, '2026-07-01');
});

test('lists subscriptions when optional columns from later migrations are absent', async () => {
  const legacyRow = {
    id: subscriptionRow.id,
    user_id: userId,
    name: 'Netflix',
    category: 'Streaming',
    amount: '15.99',
    currency: 'USD',
    period: 'monthly',
    last_payment_date: '2026-06-01',
    next_payment_date: '2026-07-01',
    custom_date: null,
    notification_enabled: true,
    status: 'paused',
    created_at: '2026-06-16T00:00:00.000Z',
    updated_at: '2026-06-16T00:00:00.000Z',
  };
  const database = createDatabase((state: QueryState) => {
    const columns = state.columns ?? '';
    const namesMissingColumns = columns !== '*'
      && /billing_anchor_day|is_trial|trial_ends_on/.test(columns);
    if (namesMissingColumns) {
      return {
        data: null,
        error: { message: 'column subscriptions.billing_anchor_day does not exist' },
      };
    }

    assert.equal(state.filters.user_id, userId);
    return { data: [legacyRow], error: null };
  });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-legacy-schema',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'GET',
    '/api/v1/subscriptions',
    { authorization: `Bearer ${apiKey}` }
  ), {} as never));
  const body = parseJsonResponse<{
    data: Array<{
      id: string;
      name: string;
      amount: number;
      nextPaymentDate: string;
      status: string;
      isTrial: boolean;
      billingAnchorDay?: number;
      trialEndsOn?: string;
    }>;
    pagination: { limit: number; offset: number; hasMore: boolean };
  }>(response);

  assert.equal(response.statusCode, 200);
  assert.equal(body.data[0].id, legacyRow.id);
  assert.equal(body.data[0].name, 'Netflix');
  assert.equal(body.data[0].amount, 15.99);
  assert.equal(body.data[0].nextPaymentDate, '2026-07-01');
  assert.equal(body.data[0].status, 'paused');
  assert.equal(body.data[0].isTrial, false);
  assert.equal(body.data[0].billingAnchorDay, undefined);
  assert.equal(body.data[0].trialEndsOn, undefined);
  assert.deepEqual(body.pagination, { limit: 50, offset: 0, hasMore: false });
});

test('responds to subscription API preflight requests with CORS headers', async () => {
  const handler = createSubscriptionsApiHandler(() => {
    throw new Error('Dependencies should not be created for preflight requests');
  });

  const response = expectHandlerResponse(await handler(event(
    'OPTIONS',
    '/api/v1/subscriptions',
    {
      origin: 'https://client.example',
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'authorization, content-type',
    }
  ), {} as never));

  assert.equal(response.statusCode, 204);
  assert.equal(response.headers?.['Access-Control-Allow-Origin'], '*');
  assert.equal(response.headers?.['Access-Control-Allow-Headers'], 'Authorization, Content-Type');
  assert.equal(response.headers?.['Access-Control-Allow-Methods'], 'GET, POST, PATCH, DELETE, OPTIONS');
});

test('creates subscriptions for the API key owner and derives server-managed fields', async () => {
  let insertPayload: unknown;
  const createdRow = {
    ...subscriptionRow,
    id: '44444444-4444-4444-8444-444444444444',
    name: 'GitHub',
    category: 'Developer Tools',
    amount: '12.50',
    period: 'yearly',
    last_payment_date: '2026-06-17',
    next_payment_date: '2027-06-17',
    billing_anchor_day: null,
    notification_enabled: false,
  };
  const database = createDatabase((state: QueryState) => {
    assert.equal(state.operation, 'insert');
    insertPayload = state.payload;
    return {
      data: createdRow,
      error: null,
    };
  });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-create',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'POST',
    '/api/v1/subscriptions',
    {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    JSON.stringify({
      name: ' GitHub ',
      category: 'Developer Tools',
      amount: 12.5,
      currency: 'USD',
      period: 'yearly',
      nextPaymentDate: '2027-06-17',
      notificationEnabled: false,
    })
  ), {} as never));
  const body = parseJsonResponse<{ data: { id: string; amount: number; nextPaymentDate: string } }>(response);

  assert.equal(response.statusCode, 201);
  assert.equal(response.headers?.['Access-Control-Allow-Origin'], '*');
  assert.deepEqual(insertPayload, {
    user_id: userId,
    name: 'GitHub',
    category: 'Developer Tools',
    amount: 12.5,
    currency: 'USD',
    period: 'yearly',
    last_payment_date: '2026-06-17',
    next_payment_date: '2027-06-17',
    billing_anchor_day: null,
    custom_date: null,
    notification_enabled: false,
    is_trial: false,
    trial_ends_on: null,
    status: 'active',
  });
  assert.equal(body.data.id, createdRow.id);
  assert.equal(body.data.amount, 12.5);
  assert.equal(body.data.nextPaymentDate, '2027-06-17');
});

test('creates a free trial with a one-shot trial end date', async () => {
  let insertPayload: unknown;
  const createdRow = {
    ...subscriptionRow,
    id: '55555555-5555-4555-8555-555555555555',
    name: 'Cursor Pro',
    is_trial: true,
    trial_ends_on: '2026-07-15',
    next_payment_date: '2026-07-15',
    last_payment_date: '2026-06-15',
  };
  const database = createDatabase((state: QueryState) => {
    assert.equal(state.operation, 'insert');
    insertPayload = state.payload;
    return {
      data: createdRow,
      error: null,
    };
  });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-create-trial',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'POST',
    '/api/v1/subscriptions',
    {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    JSON.stringify({
      name: 'Cursor Pro',
      category: 'Streaming',
      amount: 20,
      currency: 'USD',
      period: 'monthly',
      isTrial: true,
      trialEndsOn: '2026-07-15',
    })
  ), {} as never));
  const body = parseJsonResponse<{ data: { isTrial: boolean; trialEndsOn?: string; nextPaymentDate: string } }>(response);

  assert.equal(response.statusCode, 201);
  assert.deepEqual(insertPayload, {
    user_id: userId,
    name: 'Cursor Pro',
    category: 'Streaming',
    amount: 20,
    currency: 'USD',
    period: 'monthly',
    last_payment_date: '2026-06-15',
    next_payment_date: '2026-07-15',
    billing_anchor_day: 15,
    custom_date: null,
    notification_enabled: true,
    is_trial: true,
    trial_ends_on: '2026-07-15',
    status: 'active',
  });
  assert.equal(body.data.isTrial, true);
  assert.equal(body.data.trialEndsOn, '2026-07-15');
  assert.equal(body.data.nextPaymentDate, '2026-07-15');
});

test('patches subscriptions only within the API key owner scope and keeps the next renewal authoritative', async () => {
  let readFilters: Record<string, unknown> | null = null;
  let updateFilters: Record<string, unknown> | null = null;
  let updatePayload: unknown;
  const database = createDatabase((state: QueryState) => {
    if (state.operation === 'select') {
      readFilters = { ...state.filters };
      return {
        data: subscriptionRow,
        error: null,
      };
    }

    assert.equal(state.operation, 'update');
    updateFilters = { ...state.filters };
    updatePayload = state.payload;
    return {
      data: {
        ...subscriptionRow,
        period: 'yearly',
        last_payment_date: '2025-07-01',
        next_payment_date: '2026-07-01',
        billing_anchor_day: null,
      },
      error: null,
    };
  });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-patch',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'PATCH',
    `/api/v1/subscriptions/${subscriptionRow.id}`,
    {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    JSON.stringify({ period: 'yearly' })
  ), {} as never));
  const body = parseJsonResponse<{ data: { period: string; nextPaymentDate: string } }>(response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(readFilters, {
    user_id: userId,
    id: subscriptionRow.id,
  });
  assert.deepEqual(updateFilters, {
    user_id: userId,
    id: subscriptionRow.id,
  });
  assert.deepEqual(updatePayload, {
    name: 'Netflix',
    category: 'Streaming',
    amount: 15.99,
    currency: 'USD',
    period: 'yearly',
    last_payment_date: '2025-07-01',
    next_payment_date: '2026-07-01',
    billing_anchor_day: null,
    custom_date: null,
    notification_enabled: true,
    is_trial: false,
    trial_ends_on: null,
    status: 'active',
  });
  assert.equal(body.data.period, 'yearly');
  assert.equal(body.data.nextPaymentDate, '2026-07-01');
});

test('legacy last-payment patches preserve a month-end anchor', async () => {
  let updatePayload: Record<string, unknown> | undefined;
  const database = createDatabase((state: QueryState) => {
    if (state.operation === 'select') {
      return { data: subscriptionRow, error: null };
    }

    updatePayload = state.payload as Record<string, unknown>;
    return {
      data: {
        ...subscriptionRow,
        last_payment_date: '2026-01-31',
        next_payment_date: '2026-02-28',
        billing_anchor_day: 31,
      },
      error: null,
    };
  });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-legacy-month-end',
    now: () => new Date('2026-01-31T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'PATCH',
    `/api/v1/subscriptions/${subscriptionRow.id}`,
    {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    JSON.stringify({ lastPaymentDate: '2026-01-31' })
  ), {} as never));

  assert.equal(response.statusCode, 200);
  assert.equal(updatePayload?.next_payment_date, '2026-02-28');
  assert.equal(updatePayload?.billing_anchor_day, 31);
});

test('clears stale custom billing data when patching back to a standard period', async () => {
  let updatePayload: unknown;
  const customSubscriptionRow = {
    ...subscriptionRow,
    period: 'custom',
    custom_date: '45',
    next_payment_date: '2026-07-16',
    billing_anchor_day: null,
  };
  const database = createDatabase((state: QueryState) => {
    if (state.operation === 'select') {
      return {
        data: customSubscriptionRow,
        error: null,
      };
    }

    updatePayload = state.payload;
    return {
      data: {
        ...subscriptionRow,
        period: 'monthly',
        custom_date: null,
        last_payment_date: '2026-06-16',
        next_payment_date: '2026-07-16',
        billing_anchor_day: 16,
      },
      error: null,
    };
  });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-patch-standard',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'PATCH',
    `/api/v1/subscriptions/${subscriptionRow.id}`,
    {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    JSON.stringify({ period: 'monthly' })
  ), {} as never));

  assert.equal(response.statusCode, 200);
  assert.deepEqual(updatePayload, {
    name: 'Netflix',
    category: 'Streaming',
    amount: 15.99,
    currency: 'USD',
    period: 'monthly',
    last_payment_date: '2026-06-16',
    next_payment_date: '2026-07-16',
    billing_anchor_day: 16,
    custom_date: null,
    notification_enabled: true,
    is_trial: false,
    trial_ends_on: null,
    status: 'active',
  });
});

test('deletes subscriptions only within the API key owner scope after loading them for audit', async () => {
  let deleteFilters: Record<string, unknown> | null = null;
  const database = createDatabase((state: QueryState) => {
    if (state.operation === 'select') {
      return { data: subscriptionRow, error: null };
    }

    assert.equal(state.operation, 'delete');
    deleteFilters = { ...state.filters };
    return { data: null, error: null };
  });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-delete',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'DELETE',
    `/api/v1/subscriptions/${subscriptionRow.id}`,
    { authorization: `Bearer ${apiKey}` }
  ), {} as never));
  const body = parseJsonResponse<{ deleted: boolean }>(response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(deleteFilters, {
    user_id: userId,
    id: subscriptionRow.id,
  });
  assert.equal(body.deleted, true);
});

test('rejects invalid API keys before accessing subscriptions', async () => {
  let subscriptionQueried = false;
  const database = createFakeSupabaseClient((state: QueryState) => {
    if (state.table === 'subscriptions') {
      subscriptionQueried = true;
    }

    return { data: null, error: null };
  }, (name) => {
    assert.equal(name, 'lookup_api_key_for_auth');
    return {
      data: [{ limited: false, id: null, user_id: null, key_prefix: null }],
      error: null,
    };
  });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-2',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'GET',
    '/api/v1/subscriptions',
    { authorization: `Bearer ${apiKey}` }
  ), {} as never));

  assert.equal(response.statusCode, 401);
  assert.equal(subscriptionQueried, false);
});

test('rejects client-managed subscription fields', async () => {
  const database = createDatabase(() => ({
    data: null,
    error: null,
  }));
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-3',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'POST',
    '/api/v1/subscriptions',
    {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    JSON.stringify({
      name: 'Netflix',
      category: 'Streaming',
      amount: 15.99,
      currency: 'USD',
      period: 'monthly',
      id: subscriptionRow.id,
    })
  ), {} as never));
  const body = parseJsonResponse<{
    error: {
      code: string;
      field?: string;
      suggestedFix?: string;
      writableFields?: string[];
    };
  }>(response);

  assert.equal(response.statusCode, 400);
  assert.equal(body.error.code, 'invalid_subscription_field');
  assert.equal(body.error.field, 'id');
  assert.match(body.error.suggestedFix ?? '', /non-writable fields/);
  assert.ok(body.error.writableFields?.includes('period'));
  assert.equal(body.error.writableFields?.includes('status'), false);
  // Validation failures are rejected before the hourly quota is consumed, so
  // they carry no rate-limit headers (nothing was charged) but still set CORS.
  assert.equal(response.headers?.['X-RateLimit-Limit'], undefined);
  assert.equal(response.headers?.['X-RateLimit-Remaining'], undefined);
  assert.equal(response.headers?.['Access-Control-Allow-Origin'], '*');
});

test('returns AI recovery hints for invalid subscription payloads', async () => {
  const database = createDatabase(() => ({
    data: null,
    error: null,
  }));
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-invalid-period',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'POST',
    '/api/v1/subscriptions',
    {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    JSON.stringify({
      name: 'Netflix',
      category: 'Streaming',
      amount: 15.99,
      currency: 'USD',
      period: 'weekly',
      lastPaymentDate: '2026-06-01',
    })
  ), {} as never));
  const body = parseJsonResponse<{
    error: {
      code: string;
      field?: string;
      suggestedFix?: string;
      allowedValues?: string[];
    };
  }>(response);

  assert.equal(response.statusCode, 400);
  assert.equal(body.error.code, 'invalid_subscription');
  assert.equal(body.error.field, 'period');
  assert.match(body.error.suggestedFix ?? '', /supported billing periods/);
  assert.deepEqual(body.error.allowedValues, ['monthly', 'yearly', 'custom']);
});

test('returns 429 with Retry-After when an API key exceeds its minute limit', async () => {
  const database = createDatabase(() => ({
    data: [subscriptionRow],
    error: null,
  }), { rateLimitAllowed: false });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-4',
    now: () => new Date('2026-06-16T00:59:30.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'GET',
    '/api/v1/subscriptions',
    { authorization: `Bearer ${apiKey}` }
  ), {} as never));
  const body = parseJsonResponse<{ error: { code: string } }>(response);

  assert.equal(response.statusCode, 429);
  assert.equal(body.error.code, 'rate_limit_exceeded');
  assert.equal(response.headers?.['X-RateLimit-Remaining'], '0');
  assert.equal(response.headers?.['Retry-After'], '30');
});

test('returns 429 when invalid API key attempts exceed the auth failure limit', async () => {
  let profileQueried = false;
  let subscriptionQueried = false;
  const database = createFakeSupabaseClient((state: QueryState) => {
    if (state.table === 'user_profiles') {
      profileQueried = true;
    }

    if (state.table === 'subscriptions') {
      subscriptionQueried = true;
    }

    return { data: null, error: null };
  }, (name) => {
    assert.equal(name, 'lookup_api_key_for_auth');
    return {
      data: [{ limited: true, id: null, user_id: null, key_prefix: null }],
      error: null,
    };
  });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-5',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'GET',
    '/api/v1/subscriptions',
    { authorization: `Bearer ${apiKey}` }
  ), {} as never));
  const body = parseJsonResponse<{ error: { code: string } }>(response);

  assert.equal(response.statusCode, 429);
  assert.equal(body.error.code, 'rate_limit_exceeded');
  assert.equal(profileQueried, false);
  assert.equal(subscriptionQueried, false);
});

test('does not fail the request when last_used_at cannot be updated', async () => {
  const database = createDatabase(() => ({
    data: [subscriptionRow],
    error: null,
  }), { touchError: { message: 'timestamp write failed' } });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-6',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'GET',
    '/api/v1/subscriptions',
    { authorization: `Bearer ${apiKey}` }
  ), {} as never));
  const body = parseJsonResponse<{ data: Array<{ id: string }> }>(response);

  assert.equal(response.statusCode, 200);
  assert.equal(body.data[0].id, subscriptionRow.id);
});

test('returns 400 for malformed subscription ids', async () => {
  let subscriptionQueried = false;
  const database = createDatabase((state: QueryState) => {
    subscriptionQueried = true;
    return {
      data: null,
      error: { message: `Unexpected subscription query: ${state.operation}` },
    };
  });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-7',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'GET',
    '/api/v1/subscriptions/not-a-uuid',
    { authorization: `Bearer ${apiKey}` }
  ), {} as never));
  const body = parseJsonResponse<{ error: { code: string; field?: string; suggestedFix?: string } }>(response);

  assert.equal(response.statusCode, 400);
  assert.equal(body.error.code, 'invalid_subscription_id');
  assert.equal(body.error.field, 'id');
  assert.match(body.error.suggestedFix ?? '', /listSubscriptions|createSubscription/);
  assert.equal(subscriptionQueried, false);
});

test('hashes the supplied API key before lookup', async () => {
  let lookedUpHash: unknown;
  const database = createFakeSupabaseClient(() => {
    return { data: null, error: null };
  }, (name, args) => {
    assert.equal(name, 'lookup_api_key_for_auth');
    lookedUpHash = args.p_key_hash;
    return {
      data: [{ limited: false, id: null, user_id: null, key_prefix: null }],
      error: null,
    };
  });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-8',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  await handler(event(
    'GET',
    '/api/v1/subscriptions',
    { authorization: `Bearer ${apiKey}` }
  ), {} as never);

  assert.equal(lookedUpHash, hashApiKey(apiKey));
});

test('uses request metadata as a fallback auth failure identity when IP headers are absent', async () => {
  let identityHash: unknown;
  const database = createFakeSupabaseClient(() => {
    return { data: null, error: null };
  }, (name, args) => {
    assert.equal(name, 'lookup_api_key_for_auth');
    identityHash = args.p_identity_hash;
    return {
      data: [{ limited: false, id: null, user_id: null, key_prefix: null }],
      error: null,
    };
  });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-9',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  await handler(event(
    'GET',
    '/api/v1/subscriptions',
    {
      authorization: `Bearer ${apiKey}`,
      'user-agent': 'SubscriptionBot/1.0',
      'accept-language': 'en-US',
      'accept-encoding': 'gzip',
    }
  ), {} as never);

  assert.equal(
    identityHash,
    hashClientIdentity('fingerprint:SubscriptionBot/1.0:en-US:gzip')
  );
});

test('paginates the subscription list and reports whether more pages exist', async () => {
  const database = createDatabase(() => ({
    data: [subscriptionRow, { ...subscriptionRow, id: '55555555-5555-4555-8555-555555555555' }],
    error: null,
  }));
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-page',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'GET',
    '/api/v1/subscriptions',
    { authorization: `Bearer ${apiKey}` },
    null,
    { limit: '1', offset: '0' }
  ), {} as never));
  const body = parseJsonResponse<{
    data: Array<{ id: string }>;
    pagination: { limit: number; offset: number; hasMore: boolean };
  }>(response);

  assert.equal(response.statusCode, 200);
  assert.equal(body.data.length, 1);
  assert.deepEqual(body.pagination, { limit: 1, offset: 0, hasMore: true });
});

test('rejects out-of-range pagination parameters', async () => {
  const database = createDatabase(() => ({ data: [], error: null }));
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-page-bad',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'GET',
    '/api/v1/subscriptions',
    { authorization: `Bearer ${apiKey}` },
    null,
    { limit: '500' }
  ), {} as never));
  const body = parseJsonResponse<{ error: { code: string; field?: string } }>(response);

  assert.equal(response.statusCode, 400);
  assert.equal(body.error.code, 'invalid_pagination');
  assert.equal(body.error.field, 'limit');
});

test('patches an unrelated field without re-validating pre-existing data', async () => {
  let updatePayload: Record<string, unknown> | undefined;
  const legacyRow = { ...subscriptionRow, currency: 'KRW', renewal_plan: { reminderDays: [1, 0] } };
  const database = createDatabase((state: QueryState) => {
    if (state.operation === 'select') {
      return { data: legacyRow, error: null };
    }

    updatePayload = state.payload as Record<string, unknown>;
    return { data: { ...legacyRow, notification_enabled: false }, error: null };
  });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-patch-legacy',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'PATCH',
    `/api/v1/subscriptions/${subscriptionRow.id}`,
    {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    JSON.stringify({ notificationEnabled: false })
  ), {} as never));

  assert.equal(response.statusCode, 200);
  assert.equal(updatePayload?.currency, 'KRW');
  assert.ok(!Object.hasOwn(updatePayload!, 'renewal_plan'), 'legacy REST and MCP writes must not clear an existing renewal plan');
  assert.equal(updatePayload?.notification_enabled, false);
});

test('includes retry headers when invalid API key attempts are throttled', async () => {
  const database = createFakeSupabaseClient(
    () => ({ data: null, error: null }),
    () => ({
      data: [{ limited: true, id: null, user_id: null, key_prefix: null }],
      error: null,
    })
  );
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-auth-throttle',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'GET',
    '/api/v1/subscriptions',
    { authorization: `Bearer ${apiKey}` }
  ), {} as never));

  assert.equal(response.statusCode, 429);
  assert.equal(response.headers?.['X-RateLimit-Limit'], '300');
  assert.equal(response.headers?.['X-RateLimit-Remaining'], '0');
  // 2026-06-16T00:15:00Z -> resets at the top of the next hour (00:00:00 window + 1h = 01:00:00), 2700s away.
  assert.equal(response.headers?.['Retry-After'], '2700');
});

test('does not consume the hourly quota when the request body is invalid', async () => {
  let consumeCalled = false;
  const database = createFakeSupabaseClient((state: QueryState) => {
    if (state.table === 'user_profiles') {
      return { data: { is_premium: false }, error: null };
    }
    if (state.table === 'api_keys' && state.operation === 'update') {
      return { data: null, error: null };
    }
    if (state.table === 'subscriptions') {
      return { data: null, error: { message: 'subscriptions should not be touched' } };
    }
    return { data: null, error: null };
  }, (name) => {
    if (name === 'lookup_api_key_for_auth') {
      return {
        data: [{ limited: false, id: apiKeyId, user_id: userId, key_prefix: apiKey.slice(0, 14) }],
        error: null,
      };
    }
    if (name === 'consume_api_user_minute_limit') {
      consumeCalled = true;
      return {
        data: [{ allowed: true, request_count: 1, remaining: 59, reset_at: '2026-06-16T01:00:00.000Z' }],
        error: null,
      };
    }
    return { data: null, error: null };
  });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-no-quota',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'POST',
    '/api/v1/subscriptions',
    {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    JSON.stringify({
      name: 'Netflix',
      category: 'Streaming',
      amount: 15.99,
      currency: 'USD',
      period: 'weekly',
      lastPaymentDate: '2026-06-01',
    })
  ), {} as never));
  const body = parseJsonResponse<{ error: { code: string } }>(response);

  assert.equal(response.statusCode, 400);
  assert.equal(body.error.code, 'invalid_subscription');
  assert.equal(consumeCalled, false);
});

test('preserves the stored next payment date when patching a non-billing field', async () => {
  let updatePayload: Record<string, unknown> | undefined;
  const driftedRow = { ...subscriptionRow, next_payment_date: '2026-09-01' };
  const database = createDatabase((state: QueryState) => {
    if (state.operation === 'select') {
      return { data: driftedRow, error: null };
    }

    updatePayload = state.payload as Record<string, unknown>;
    return { data: { ...driftedRow, notification_enabled: false }, error: null };
  });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-patch-preserve',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'PATCH',
    `/api/v1/subscriptions/${subscriptionRow.id}`,
    {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    JSON.stringify({ notificationEnabled: false })
  ), {} as never));

  assert.equal(response.statusCode, 200);
  // last_payment_date + 1 month would be 2026-07-01; the stored 2026-09-01 must be kept.
  assert.equal(updatePayload?.next_payment_date, '2026-09-01');
  assert.equal(updatePayload?.notification_enabled, false);
});

test('applies status, name search, and expiringBefore filters with sorting', async () => {
  let capturedFilters: Record<string, unknown> = {};
  let capturedOrder: { column: string; ascending: boolean } | undefined;
  const database = createDatabase((state: QueryState) => {
    capturedFilters = state.filters;
    capturedOrder = state.order;
    return { data: [subscriptionRow], error: null };
  });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-filters',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'GET',
    '/api/v1/subscriptions',
    { authorization: `Bearer ${apiKey}` },
    null,
    { status: 'active', q: 'Net', expiringBefore: '2026-07-01', sort: 'nextPaymentDate' }
  ), {} as never));
  const body = parseJsonResponse<{ query: { sort: string; filters: Record<string, unknown> } }>(response);

  assert.equal(response.statusCode, 200);
  assert.equal(capturedFilters.status, 'active');
  assert.equal(capturedFilters['name__ilike'], '%Net%');
  assert.equal(capturedFilters['next_payment_date__lte'], '2026-07-01');
  assert.deepEqual(capturedOrder, { column: 'next_payment_date', ascending: true });
  assert.equal(body.query.sort, 'nextPaymentDate');
  assert.deepEqual(body.query.filters, {
    status: 'active',
    q: 'Net',
    expiringBefore: '2026-07-01',
  });
});

test('rejects unsupported filter values with recovery hints', async () => {
  const database = createDatabase(() => ({ data: [], error: null }));
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-bad-filter',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'GET',
    '/api/v1/subscriptions',
    { authorization: `Bearer ${apiKey}` },
    null,
    { status: 'archived' }
  ), {} as never));
  const body = parseJsonResponse<{ error: { code: string; field?: string; allowedValues?: string[] } }>(response);

  assert.equal(response.statusCode, 400);
  assert.equal(body.error.code, 'invalid_query');
  assert.equal(body.error.field, 'status');
  assert.ok(body.error.allowedValues?.includes('cancelled'));
});

test('rejects status patches because lifecycle writes are not part of the public API', async () => {
  let updateTouched = false;
  const database = createDatabase((state: QueryState) => {
    if (state.operation === 'select') {
      return { data: subscriptionRow, error: null };
    }

    updateTouched = true;
    return { data: subscriptionRow, error: null };
  });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-cancel',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'PATCH',
    `/api/v1/subscriptions/${subscriptionRow.id}`,
    {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    JSON.stringify({ status: 'cancelled' })
  ), {} as never));
  const body = parseJsonResponse<{ error: { code: string; field?: string; writableFields?: string[] } }>(response);

  assert.equal(response.statusCode, 400);
  assert.equal(body.error.code, 'invalid_subscription_field');
  assert.equal(body.error.field, 'status');
  assert.equal(body.error.writableFields?.includes('status'), false);
  assert.equal(updateTouched, false);
});

test('rejects writes from a read-only API key before touching subscriptions', async () => {
  let subscriptionTouched = false;
  const database = createDatabase(() => {
    subscriptionTouched = true;
    return { data: subscriptionRow, error: null };
  }, { lookupScopes: ['read'] });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-readonly-write',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'POST',
    '/api/v1/subscriptions',
    {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    JSON.stringify({
      name: 'Netflix',
      category: 'Streaming',
      amount: 15.99,
      currency: 'USD',
      period: 'monthly',
      lastPaymentDate: '2026-06-01',
    })
  ), {} as never));
  const body = parseJsonResponse<{ error: { code: string; suggestedFix?: string } }>(response);

  assert.equal(response.statusCode, 403);
  assert.equal(body.error.code, 'insufficient_scope');
  assert.match(body.error.suggestedFix ?? '', /write scope/);
  assert.equal(subscriptionTouched, false);
});

test('allows reads from a read-only API key', async () => {
  const database = createDatabase(() => ({ data: [subscriptionRow], error: null }), {
    lookupScopes: ['read'],
  });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-readonly-read',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'GET',
    '/api/v1/subscriptions',
    { authorization: `Bearer ${apiKey}` }
  ), {} as never));

  assert.equal(response.statusCode, 200);
});

test('records an audit entry when a subscription is created', async () => {
  let auditInsert: Record<string, unknown> | undefined;
  const createdRow = { ...subscriptionRow, id: '66666666-6666-4666-8666-666666666666' };
  const database = createFakeSupabaseClient((state: QueryState) => {
    if (state.table === 'user_profiles') {
      return { data: { is_premium: false }, error: null };
    }
    if (state.table === 'api_keys' && state.operation === 'update') {
      return { data: null, error: null };
    }
    if (state.table === 'api_audit_log' && state.operation === 'insert') {
      auditInsert = state.payload as Record<string, unknown>;
      return { data: null, error: null };
    }
    if (state.table === 'subscriptions') {
      return { data: createdRow, error: null };
    }
    return { data: null, error: { message: `Unexpected query: ${state.table}` } };
  }, (name) => {
    if (name === 'lookup_api_key_for_auth') {
      return {
        data: [{
          limited: false,
          id: apiKeyId,
          user_id: userId,
          key_prefix: apiKey.slice(0, 14),
          scopes: ['read', 'write'],
        }],
        error: null,
      };
    }
    return {
      data: [{ allowed: true, request_count: 1, remaining: 59, reset_at: '2026-06-16T01:00:00.000Z' }],
      error: null,
    };
  });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-audit-create',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const response = expectHandlerResponse(await handler(event(
    'POST',
    '/api/v1/subscriptions',
    {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    JSON.stringify({
      name: 'GitHub',
      category: 'Developer Tools',
      amount: 12.5,
      currency: 'USD',
      period: 'yearly',
      lastPaymentDate: '2026-06-17',
    })
  ), {} as never));

  assert.equal(response.statusCode, 201);
  assert.equal(auditInsert?.action, 'subscription.create');
  assert.equal(auditInsert?.subscription_id, createdRow.id);
  assert.equal(auditInsert?.user_id, userId);
  assert.equal(auditInsert?.api_key_id, apiKeyId);
  assert.ok(auditInsert?.metadata && typeof auditInsert.metadata === 'object');
});

test('advances overdue active recurring subscriptions while keeping trials and paused records un-rolled', async () => {
  const overdueActive = {
    ...subscriptionRow,
    id: '77777777-7777-4777-8777-777777777777',
    name: 'Spotify',
    last_payment_date: '2026-01-05',
    next_payment_date: '2026-02-05',
    billing_anchor_day: 5,
    status: 'active',
  };
  const expiredTrial = {
    ...subscriptionRow,
    id: '88888888-8888-4888-8888-888888888888',
    name: 'Cursor Trial',
    last_payment_date: '2026-05-01',
    next_payment_date: '2026-06-01',
    is_trial: true,
    trial_ends_on: '2026-06-01',
    status: 'active',
  };
  const overduePaused = {
    ...subscriptionRow,
    id: '99999999-9999-4999-8999-999999999999',
    name: 'Paused Tool',
    last_payment_date: '2026-01-10',
    next_payment_date: '2026-02-10',
    status: 'paused',
  };

  const database = createDatabase(() => ({
    data: [overdueActive, expiredTrial, overduePaused],
    error: null,
  }));
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-rollover',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const listRes = expectHandlerResponse(await handler(event(
    'GET',
    '/api/v1/subscriptions',
    { authorization: `Bearer ${apiKey}` }
  ), {} as never));
  const listBody = parseJsonResponse<{
    data: Array<{ id: string; lastPaymentDate: string; nextPaymentDate: string }>;
  }>(listRes);

  assert.equal(listRes.statusCode, 200);
  const spotify = listBody.data.find(item => item.id === overdueActive.id);
  const trial = listBody.data.find(item => item.id === expiredTrial.id);
  const paused = listBody.data.find(item => item.id === overduePaused.id);
  assert.equal(spotify?.lastPaymentDate, '2026-06-05');
  assert.equal(spotify?.nextPaymentDate, '2026-07-05');
  assert.equal(trial?.nextPaymentDate, '2026-06-01');
  assert.equal(paused?.nextPaymentDate, '2026-02-10');

  // When filtering expiringBefore=2026-06-30, Spotify (rolled to 2026-07-05) must not appear as a false positive.
  const filteredRes = expectHandlerResponse(await handler(event(
    'GET',
    '/api/v1/subscriptions',
    { authorization: `Bearer ${apiKey}` },
    null,
    { status: 'active', expiringBefore: '2026-06-30' }
  ), {} as never));
  const filteredBody = parseJsonResponse<{ data: Array<{ id: string }> }>(filteredRes);
  assert.equal(filteredBody.data.some(item => item.id === overdueActive.id), false);
});

test('filters subscriptions by isTrial and rejects invalid isTrial query values', async () => {
  let seenIsTrialFilter: unknown;
  const trialRow = {
    ...subscriptionRow,
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    name: 'Figma Trial',
    is_trial: true,
    trial_ends_on: '2026-07-10',
    next_payment_date: '2026-07-10',
  };
  const database = createDatabase((state: QueryState) => {
    seenIsTrialFilter = state.filters.is_trial;
    return {
      data: state.filters.is_trial === true ? [trialRow] : [subscriptionRow],
      error: null,
    };
  });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-istrial',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const trialsOnly = expectHandlerResponse(await handler(event(
    'GET',
    '/api/v1/subscriptions',
    { authorization: `Bearer ${apiKey}` },
    null,
    { isTrial: 'true' }
  ), {} as never));
  const trialsBody = parseJsonResponse<{
    data: Array<{ id: string; isTrial: boolean }>;
    query: { filters: Record<string, unknown> };
  }>(trialsOnly);
  assert.equal(trialsOnly.statusCode, 200);
  assert.equal(seenIsTrialFilter, true);
  assert.equal(trialsBody.data.length, 1);
  assert.equal(trialsBody.data[0].isTrial, true);
  assert.deepEqual(trialsBody.query.filters, { isTrial: true });

  const nonTrials = expectHandlerResponse(await handler(event(
    'GET',
    '/api/v1/subscriptions',
    { authorization: `Bearer ${apiKey}` },
    null,
    { isTrial: 'false' }
  ), {} as never));
  const nonTrialsBody = parseJsonResponse<{ query: { filters: Record<string, unknown> } }>(nonTrials);
  assert.equal(nonTrials.statusCode, 200);
  assert.equal(seenIsTrialFilter, false);
  assert.deepEqual(nonTrialsBody.query.filters, { isTrial: false });

  const invalid = expectHandlerResponse(await handler(event(
    'GET',
    '/api/v1/subscriptions',
    { authorization: `Bearer ${apiKey}` },
    null,
    { isTrial: 'maybe' }
  ), {} as never));
  const invalidBody = parseJsonResponse<{
    error: { code: string; field?: string; allowedValues?: string[] };
  }>(invalid);
  assert.equal(invalid.statusCode, 400);
  assert.equal(invalidBody.error.code, 'invalid_query');
  assert.equal(invalidBody.error.field, 'isTrial');
  assert.deepEqual(invalidBody.error.allowedValues, ['true', 'false']);
});

test('POST allows creating a free trial with trialEndsOn alone and rejects conflicting trialEndsOn vs nextPaymentDate', async () => {
  let insertPayload: Record<string, unknown> | undefined;
  const createdTrialRow = {
    ...subscriptionRow,
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    name: 'Cursor Trial',
    is_trial: true,
    trial_ends_on: '2026-07-10',
    next_payment_date: '2026-07-10',
    last_payment_date: '2026-06-10',
    billing_anchor_day: 10,
  };
  const database = createDatabase((state: QueryState) => {
    insertPayload = state.payload as Record<string, unknown>;
    return { data: createdTrialRow, error: null };
  });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-trial-create',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const okRes = expectHandlerResponse(await handler(event(
    'POST',
    '/api/v1/subscriptions',
    { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    JSON.stringify({
      name: 'Cursor Trial',
      category: 'AI',
      amount: 20,
      currency: 'USD',
      period: 'monthly',
      isTrial: true,
      trialEndsOn: '2026-07-10',
    })
  ), {} as never));
  assert.equal(okRes.statusCode, 201);
  assert.equal(insertPayload?.is_trial, true);
  assert.equal(insertPayload?.trial_ends_on, '2026-07-10');
  assert.equal(insertPayload?.next_payment_date, '2026-07-10');

  const conflictRes = expectHandlerResponse(await handler(event(
    'POST',
    '/api/v1/subscriptions',
    { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    JSON.stringify({
      name: 'Cursor Trial',
      category: 'AI',
      amount: 20,
      currency: 'USD',
      period: 'monthly',
      isTrial: true,
      trialEndsOn: '2026-07-10',
      nextPaymentDate: '2026-08-10',
    })
  ), {} as never));
  const conflictBody = parseJsonResponse<{ error: { code: string; field?: string; message: string } }>(conflictRes);
  assert.equal(conflictRes.statusCode, 400);
  assert.equal(conflictBody.error.code, 'invalid_subscription');
  assert.equal(conflictBody.error.field, 'trialEndsOn');
  assert.match(conflictBody.error.message, /agree/);
  assert.equal(conflictRes.headers?.['X-RateLimit-Limit'], undefined);
});

test('caps pagination offset and rejects invalid PATCH bodies before reading subscriptions', async () => {
  let subscriptionsQueried = false;
  const database = createDatabase(() => {
    subscriptionsQueried = true;
    return { data: [], error: null };
  });
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-offset-and-patch-guard',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const offsetRes = expectHandlerResponse(await handler(event(
    'GET',
    '/api/v1/subscriptions',
    { authorization: `Bearer ${apiKey}` },
    null,
    { offset: '10001' }
  ), {} as never));
  const offsetBody = parseJsonResponse<{ error: { code: string; field?: string } }>(offsetRes);
  assert.equal(offsetRes.statusCode, 400);
  assert.equal(offsetBody.error.code, 'invalid_pagination');
  assert.equal(offsetBody.error.field, 'offset');
  assert.equal(subscriptionsQueried, false);

  const patchRes = expectHandlerResponse(await handler(event(
    'PATCH',
    `/api/v1/subscriptions/${subscriptionRow.id}`,
    { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    JSON.stringify({ amount: -10 })
  ), {} as never));
  const patchBody = parseJsonResponse<{ error: { code: string; field?: string } }>(patchRes);
  assert.equal(patchRes.statusCode, 400);
  assert.equal(patchBody.error.code, 'invalid_subscription');
  assert.equal(patchBody.error.field, 'amount');
  assert.equal(subscriptionsQueried, false);
});

test('DELETE consumes rate limit before looking up non-existent subscriptions', async () => {
  const database = createDatabase(() => ({ data: null, error: null }));
  const handler = createSubscriptionsApiHandler(() => ({
    database,
    limits,
    createRequestId: () => 'request-delete-404-rate',
    now: () => new Date('2026-06-16T00:15:00.000Z'),
  }));

  const res = expectHandlerResponse(await handler(event(
    'DELETE',
    `/api/v1/subscriptions/${subscriptionRow.id}`,
    { authorization: `Bearer ${apiKey}` }
  ), {} as never));
  assert.equal(res.statusCode, 404);
  assert.equal(res.headers?.['X-RateLimit-Limit'], '60');
  assert.equal(res.headers?.['X-RateLimit-Remaining'], '59');
});
