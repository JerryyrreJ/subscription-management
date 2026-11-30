import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildAppAuthRedirectUrl,
  classifySignUpOutcome,
  cleanAuthCallbackUrl,
  extractEmailOtpCallbackParams,
  hasAuthCallbackParams,
  isEmailNotConfirmedError,
  resolveAuthErrorCode,
  resolvePendingOAuthAuthorizationId,
  shouldHydrateCrossTabSession,
} from '../../src/utils/authFlow.ts';
import {
  savePendingOAuthAuthorizationId,
  type SimpleStorage,
} from '../../src/utils/oauthConsent.ts';

const readSource = (relativePath: string) =>
  readFileSync(new URL(relativePath, import.meta.url), 'utf8');

const createMemoryStorage = (): SimpleStorage => {
  const store = new Map<string, string>();
  return {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: key => {
      store.delete(key);
    },
  };
};

test('resolveAuthErrorCode normalizes explicit Supabase codes and message fallbacks', () => {
  assert.equal(resolveAuthErrorCode(null), null);
  assert.equal(resolveAuthErrorCode({ code: 'Email_Not_Confirmed', message: 'Email not confirmed' }), 'email_not_confirmed');
  assert.equal(resolveAuthErrorCode(new Error('Email not confirmed')), 'email_not_confirmed');
  assert.equal(isEmailNotConfirmedError(new Error('Email not confirmed')), true);
  assert.equal(isEmailNotConfirmedError(new Error('Invalid login credentials')), false);

  assert.equal(resolveAuthErrorCode(new Error('User already registered')), 'user_already_exists');
  assert.equal(resolveAuthErrorCode(new Error('Invalid login credentials')), 'invalid_credentials');
  assert.equal(resolveAuthErrorCode(new Error('Password should be at least 6 characters')), 'weak_password');
  assert.equal(
    resolveAuthErrorCode(new Error('For security purposes, you can only request this after 45 seconds.')),
    'over_email_send_rate_limit'
  );
  assert.equal(resolveAuthErrorCode(new Error('Email link is invalid or has expired')), 'otp_expired');
  assert.equal(resolveAuthErrorCode(new Error('Unable to validate email address: invalid format')), 'email_address_invalid');
});

test('classifySignUpOutcome distinguishes confirmation-pending, instant-session, obfuscated existing user, and errors', () => {
  // Confirmation enabled, brand-new user
  assert.deepEqual(
    classifySignUpOutcome({
      user: { identities: [{ provider: 'email' }] },
      session: null,
      error: null,
    }),
    {
      requiresEmailConfirmation: true,
      alreadyRegistered: false,
      errorCode: null,
    }
  );

  // Confirmation disabled / autoconfirm enabled -> immediate session
  assert.deepEqual(
    classifySignUpOutcome({
      user: { identities: [{ provider: 'email' }] },
      session: { access_token: 'tok' },
      error: null,
    }),
    {
      requiresEmailConfirmation: false,
      alreadyRegistered: false,
      errorCode: null,
    }
  );

  // Obfuscated existing confirmed user (identities: [], no email sent)
  assert.deepEqual(
    classifySignUpOutcome({
      user: { identities: [] },
      session: null,
      error: null,
    }),
    {
      requiresEmailConfirmation: false,
      alreadyRegistered: true,
      errorCode: 'user_already_exists',
    }
  );

  // Explicit API error
  assert.deepEqual(
    classifySignUpOutcome({
      user: null,
      session: null,
      error: { code: 'over_email_send_rate_limit', message: 'Email rate limit exceeded' },
    }),
    {
      requiresEmailConfirmation: false,
      alreadyRegistered: false,
      errorCode: 'over_email_send_rate_limit',
    }
  );
});

test('buildAppAuthRedirectUrl targets /app cleanly and preserves pending OAuth consent authorization_id', () => {
  const storage = createMemoryStorage();

  // Normal /app signup: exact /app with no extra query string
  assert.equal(
    buildAppAuthRedirectUrl({
      origin: 'https://steadyrenew.com',
      search: '',
      storage,
    }),
    'https://steadyrenew.com/app'
  );

  // Pending OAuth consent from URL query
  assert.equal(
    buildAppAuthRedirectUrl({
      origin: 'https://steadyrenew.com',
      search: '?authorization_id=auth_req_123',
      storage,
    }),
    'https://steadyrenew.com/app?authorization_id=auth_req_123'
  );

  // Pending OAuth consent from sessionStorage
  savePendingOAuthAuthorizationId(storage, 'auth_stored_456');
  assert.equal(
    buildAppAuthRedirectUrl({
      origin: 'https://steadyrenew.com',
      search: '',
      storage,
    }),
    'https://steadyrenew.com/app?authorization_id=auth_stored_456'
  );

  assert.equal(
    resolvePendingOAuthAuthorizationId({
      search: '?authorization_id=<invalid>',
      storage,
    }),
    'auth_stored_456'
  );
});

test('callback URL helpers detect and clean implicit, PKCE, and token_hash links while preserving non-auth params', () => {
  const implicitUrl =
    'https://steadyrenew.com/app?authorization_id=auth_1#access_token=abc&refresh_token=def&type=signup';
  assert.equal(hasAuthCallbackParams(implicitUrl), true);
  assert.deepEqual(cleanAuthCallbackUrl(implicitUrl), {
    targetUrl: '/app?authorization_id=auth_1',
    foundParams: ['access_token', 'refresh_token', 'type=signup'],
  });

  // Bare trailing hash left after GoTrue sets window.location.hash = ''
  assert.deepEqual(cleanAuthCallbackUrl('https://steadyrenew.com/app#'), {
    targetUrl: '/app',
    foundParams: [],
  });

  // PKCE callback
  const pkceUrl =
    'https://steadyrenew.com/app?code=pkce_code&state=xyz&supabase_flow_id=flow1&authorization_id=auth_2';
  assert.equal(hasAuthCallbackParams(pkceUrl), true);
  assert.deepEqual(cleanAuthCallbackUrl(pkceUrl), {
    targetUrl: '/app?authorization_id=auth_2',
    foundParams: ['code', 'supabase_flow_id'],
  });

  // Token-hash email confirmation link
  const otpUrl =
    'https://steadyrenew.com/app?token_hash=hash_123&type=signup&authorization_id=auth_3';
  assert.deepEqual(extractEmailOtpCallbackParams(otpUrl), {
    tokenHash: 'hash_123',
    type: 'signup',
  });
  assert.equal(hasAuthCallbackParams(otpUrl), true);
  assert.deepEqual(cleanAuthCallbackUrl(otpUrl), {
    targetUrl: '/app?authorization_id=auth_3',
    foundParams: ['token_hash'],
  });

  // Non-auth URLs and hashes stay untouched
  assert.equal(hasAuthCallbackParams('https://steadyrenew.com/app?payment=success#pricing-compare'), false);
  assert.equal(cleanAuthCallbackUrl('https://steadyrenew.com/app?payment=success#pricing-compare'), null);
});

test('shouldHydrateCrossTabSession hydrates per-tab sessionStorage only when needed', () => {
  // rememberMe uses shared localStorage -> never needs cross-tab hydration
  assert.equal(
    shouldHydrateCrossTabSession({
      event: 'SIGNED_IN',
      rememberMeEnabled: true,
      incomingAccessToken: 'tok-new',
      incomingRefreshToken: 'ref-new',
      incomingUserId: 'user-1',
      storedAccessToken: null,
      storedUserId: null,
    }),
    false
  );

  // Tab 1 (sessionStorage empty) receives SIGNED_IN broadcast from Tab 2 after email confirmation
  assert.equal(
    shouldHydrateCrossTabSession({
      event: 'SIGNED_IN',
      rememberMeEnabled: false,
      incomingAccessToken: 'tok-new',
      incomingRefreshToken: 'ref-new',
      incomingUserId: 'user-1',
      storedAccessToken: null,
      storedUserId: null,
    }),
    true
  );

  // Same tab already saved the session -> no re-hydration loop
  assert.equal(
    shouldHydrateCrossTabSession({
      event: 'SIGNED_IN',
      rememberMeEnabled: false,
      incomingAccessToken: 'tok-new',
      incomingRefreshToken: 'ref-new',
      incomingUserId: 'user-1',
      storedAccessToken: 'tok-new',
      storedUserId: 'user-1',
    }),
    false
  );

  // TOKEN_REFRESHED only hydrates when this tab already holds a session for the same user
  assert.equal(
    shouldHydrateCrossTabSession({
      event: 'TOKEN_REFRESHED',
      rememberMeEnabled: false,
      incomingAccessToken: 'tok-2',
      incomingRefreshToken: 'ref-2',
      incomingUserId: 'user-1',
      storedAccessToken: 'tok-1',
      storedUserId: 'user-1',
    }),
    true
  );
  assert.equal(
    shouldHydrateCrossTabSession({
      event: 'TOKEN_REFRESHED',
      rememberMeEnabled: false,
      incomingAccessToken: 'tok-2',
      incomingRefreshToken: 'ref-2',
      incomingUserId: 'user-1',
      storedAccessToken: null,
      storedUserId: null,
    }),
    false
  );
});

test('AuthContext, Application, and supabase client wire direct confirmation sign-in and resend safely', () => {
  const authContextSource = readSource('../../src/contexts/AuthContext.tsx');
  const applicationSource = readSource('../../src/Application.tsx');
  const supabaseSource = readSource('../../src/lib/supabase.ts');

  assert.match(authContextSource, /resendSignupConfirmation:\s*\(email:\s*string\)\s*=>\s*Promise<ResendSignupConfirmationResult>/);
  assert.match(authContextSource, /supabase\.auth\.resend\(\{\s*\n\s*type:\s*'signup'/);
  assert.match(authContextSource, /requiresEmailConfirmation:/);
  assert.match(authContextSource, /authClient\.auth\.verifyOtp\(/);
  assert.match(authContextSource, /shouldHydrateCrossTabSession\(/);

  // Application waits for auth initialization + signed-in user before redirecting to /oauth/consent
  assert.match(applicationSource, /function PendingOAuthRedirect/);
  assert.match(applicationSource, /if\s*\(disabled \|\| loading \|\| !user\)/);
  assert.match(applicationSource, /<AuthProvider>\s*\n\s*<PendingOAuthRedirect/);

  // Supabase client detects confirmation callback sessions in URL automatically
  assert.match(supabaseSource, /detectSessionInUrl:\s*true/);
  assert.match(supabaseSource, /persistSession:\s*true/);
});
