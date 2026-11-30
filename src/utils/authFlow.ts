import {
  extractAuthorizationId,
  peekPendingOAuthAuthorizationId,
  type SimpleStorage,
} from './oauthConsent';

export type EmailOtpCallbackType =
  | 'signup'
  | 'email'
  | 'recovery'
  | 'invite'
  | 'magiclink'
  | 'email_change';

const EMAIL_OTP_CALLBACK_TYPES = new Set<string>([
  'signup',
  'email',
  'recovery',
  'invite',
  'magiclink',
  'email_change',
]);

const AUTH_HASH_TYPES = new Set<string>([
  'signup',
  'email',
  'recovery',
  'invite',
  'magiclink',
  'email_change',
]);

export interface EmailOtpCallbackParams {
  tokenHash: string;
  type: EmailOtpCallbackType;
}

export interface SignUpOutcome {
  requiresEmailConfirmation: boolean;
  alreadyRegistered: boolean;
  errorCode: string | null;
}

export interface SignUpClassificationInput {
  user: { identities?: unknown[] | null } | null;
  session: unknown | null;
  error: unknown | null;
}

export function resolveAuthErrorCode(error: unknown): string | null {
  if (!error) {
    return null;
  }

  if (typeof error === 'object') {
    const rawCode = (error as { code?: unknown }).code;
    if (typeof rawCode === 'string' && rawCode.trim()) {
      return rawCode.trim().toLowerCase();
    }
  }

  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string'
        ? (error as { message: string }).message
        : typeof error === 'string'
          ? error
          : '';

  const message = rawMessage.toLowerCase();
  if (!message) {
    return null;
  }

  if (message.includes('email not confirmed')) {
    return 'email_not_confirmed';
  }
  if (
    message.includes('user already registered') ||
    message.includes('already been registered')
  ) {
    return 'user_already_exists';
  }
  if (message.includes('invalid login credentials')) {
    return 'invalid_credentials';
  }
  if (
    message.includes('password should be at least') ||
    message.includes('weak password')
  ) {
    return 'weak_password';
  }
  if (
    message.includes('email rate limit exceeded') ||
    message.includes('for security purposes, you can only request this after')
  ) {
    return 'over_email_send_rate_limit';
  }
  if (message.includes('rate limit') || message.includes('too many requests')) {
    return 'over_request_rate_limit';
  }
  if (
    message.includes('expired') &&
    (message.includes('otp') ||
      message.includes('email link') ||
      message.includes('token'))
  ) {
    return 'otp_expired';
  }
  if (
    message.includes('invalid email') ||
    message.includes('unable to validate email')
  ) {
    return 'email_address_invalid';
  }

  return null;
}

export function isEmailNotConfirmedError(error: unknown): boolean {
  return resolveAuthErrorCode(error) === 'email_not_confirmed';
}

export function classifySignUpOutcome(input: SignUpClassificationInput): SignUpOutcome {
  if (input.error) {
    const errorCode = resolveAuthErrorCode(input.error);
    return {
      requiresEmailConfirmation: false,
      alreadyRegistered:
        errorCode === 'user_already_exists' || errorCode === 'email_exists',
      errorCode,
    };
  }

  if (input.session) {
    return {
      requiresEmailConfirmation: false,
      alreadyRegistered: false,
      errorCode: null,
    };
  }

  if (input.user) {
    if (Array.isArray(input.user.identities) && input.user.identities.length === 0) {
      // Supabase returns an obfuscated user with empty identities (and sends no email)
      // when signUp is called for an already-confirmed account.
      return {
        requiresEmailConfirmation: false,
        alreadyRegistered: true,
        errorCode: 'user_already_exists',
      };
    }

    return {
      requiresEmailConfirmation: true,
      alreadyRegistered: false,
      errorCode: null,
    };
  }

  return {
    requiresEmailConfirmation: false,
    alreadyRegistered: false,
    errorCode: null,
  };
}

export function resolvePendingOAuthAuthorizationId(input: {
  search?: string;
  storage?: SimpleStorage | null;
}): string | null {
  const fromSearch = input.search ? extractAuthorizationId(input.search) : null;
  if (fromSearch) {
    return fromSearch;
  }
  return peekPendingOAuthAuthorizationId(input.storage);
}

export function buildAppAuthRedirectUrl(input: {
  origin: string;
  search?: string;
  storage?: SimpleStorage | null;
}): string {
  const redirectUrl = new URL('/app', input.origin);
  const pendingAuthorizationId = resolvePendingOAuthAuthorizationId({
    search: input.search,
    storage: input.storage,
  });
  if (pendingAuthorizationId) {
    redirectUrl.searchParams.set('authorization_id', pendingAuthorizationId);
  }
  return redirectUrl.toString();
}

export function extractEmailOtpCallbackParams(href: string): EmailOtpCallbackParams | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }

  const tokenHash = url.searchParams.get('token_hash')?.trim() ?? '';
  const type = url.searchParams.get('type')?.trim().toLowerCase() ?? '';

  if (!tokenHash || !EMAIL_OTP_CALLBACK_TYPES.has(type)) {
    return null;
  }

  return {
    tokenHash,
    type: type as EmailOtpCallbackType,
  };
}

function getHashAuthParams(hash: string): string[] {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!raw) {
    return [];
  }
  const params = new URLSearchParams(raw);
  const found: string[] = [];
  if (params.has('access_token')) found.push('access_token');
  if (params.has('refresh_token')) found.push('refresh_token');
  const hashType = params.get('type')?.trim().toLowerCase();
  if (hashType && AUTH_HASH_TYPES.has(hashType)) {
    found.push(`type=${hashType}`);
  }
  return found;
}

export function hasAuthCallbackParams(href: string): boolean {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return false;
  }

  if (getHashAuthParams(url.hash).length > 0) {
    return true;
  }

  return (
    url.searchParams.has('code') ||
    url.searchParams.has('supabase_flow_id') ||
    extractEmailOtpCallbackParams(href) !== null
  );
}

export function cleanAuthCallbackUrl(href: string): {
  targetUrl: string;
  foundParams: string[];
} | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }

  const hashAuthParams = getHashAuthParams(url.hash);
  const foundParams = [...hashAuthParams];

  if (url.searchParams.has('code')) foundParams.push('code');
  if (url.searchParams.has('supabase_flow_id')) foundParams.push('supabase_flow_id');
  const hasOtpParams = extractEmailOtpCallbackParams(href) !== null;
  if (hasOtpParams) foundParams.push('token_hash');

  const hasBareHash = href.endsWith('#') && url.hash === '';
  if (foundParams.length === 0 && !hasBareHash) {
    return null;
  }

  if (hashAuthParams.length > 0) {
    url.hash = '';
  }

  url.searchParams.delete('code');
  url.searchParams.delete('state');
  url.searchParams.delete('supabase_flow_id');
  if (hasOtpParams) {
    url.searchParams.delete('token_hash');
    url.searchParams.delete('type');
  }

  return {
    targetUrl: `${url.pathname}${url.search}${url.hash}`,
    foundParams,
  };
}

export function shouldHydrateCrossTabSession(input: {
  event: string;
  rememberMeEnabled: boolean;
  incomingAccessToken?: string | null;
  incomingRefreshToken?: string | null;
  incomingUserId?: string | null;
  storedAccessToken?: string | null;
  storedUserId?: string | null;
}): boolean {
  if (input.rememberMeEnabled) {
    return false;
  }

  if (!input.incomingAccessToken || !input.incomingRefreshToken || !input.incomingUserId) {
    return false;
  }

  if (input.event === 'SIGNED_IN') {
    return input.storedAccessToken !== input.incomingAccessToken;
  }

  if (input.event === 'TOKEN_REFRESHED') {
    return (
      Boolean(input.storedAccessToken) &&
      input.storedUserId === input.incomingUserId &&
      input.storedAccessToken !== input.incomingAccessToken
    );
  }

  return false;
}
