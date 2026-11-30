import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { auth as enAuth } from '../../src/i18n/locales/en/auth.ts';
import { auth as zhAuth } from '../../src/i18n/locales/zh-CN/auth.ts';

const authModalSource = readFileSync(
 new URL('../../src/components/AuthModal.tsx', import.meta.url),
 'utf8',
);

const formStart = authModalSource.indexOf('<form onSubmit={handleSubmit}');
const formEnd = authModalSource.indexOf('</form>', formStart);
const formSection = formStart >= 0 && formEnd > formStart
 ? authModalSource.slice(formStart, formEnd)
 : '';

test('AuthModal disables submit CTA with flat neutral styling when required fields are empty', () => {
 assert.ok(formSection.length > 0, 'Expected AuthModal to render a <form>');

 // Mode-specific required-field guards
 assert.match(authModalSource, /mode === 'reset'[\s\S]*?return trimmedEmail\.length > 0/);
 assert.match(
  authModalSource,
  /mode === 'signup'[\s\S]*?return trimmedNickname\.length > 0 && trimmedEmail\.length > 0 && password\.length > 0/,
 );
 assert.match(
  authModalSource,
  /mode === 'login'[\s\S]*?return trimmedEmail\.length > 0 && password\.length > 0/,
 );
 assert.match(authModalSource, /const isSubmitDisabled = busy \|\| !canSubmit/);
 assert.match(authModalSource, /type="submit"[\s\S]*?disabled=\{isSubmitDisabled\}/);

 // Unmistakably muted neutral disabled branch (no emerald accent when incomplete)
 assert.match(
  authModalSource,
  /isSubmitDisabled\s*\?\s*'bg-\[var\(--app-control\)\][^']*cursor-not-allowed shadow-none'/,
 );
 assert.doesNotMatch(authModalSource, /bg-emerald-600[\s\S]*?disabled:opacity-50/);
});

test('AuthModal removes mid-form alert banners and uses a floating top toast + inline field cues', () => {
 assert.ok(formSection.length > 0, 'Expected AuthModal to render a <form>');

 // Zero alert/status banners inside <form>
 assert.doesNotMatch(formSection, /role="alert"/);
 assert.doesNotMatch(formSection, /role="status"/);
 assert.doesNotMatch(formSection, /bg-red-50|bg-green-50/);

 // Floating top toast outside the modal dialog
 assert.match(authModalSource, /fixed top-4 sm:top-6 inset-x-0 z-\[130\]/);
 assert.match(authModalSource, /data-testid="auth-toast"/);
 assert.match(authModalSource, /role=\{toast\.variant === 'error' \? 'alert' : 'status'\}/);

 // Inline field-level error targets right under specific fields
 assert.match(formSection, /id="auth-nickname-error"/);
 assert.match(formSection, /id="auth-email-error"/);
 assert.match(formSection, /id="auth-password-error"/);
});

test('AuthModal renders dedicated Check your email confirmation view with resend cooldown and unconfirmed-signin routing', () => {
 // Signup confirmation transition (no legacy setTimeout switching to login form)
 assert.match(authModalSource, /if \(result\.requiresEmailConfirmation\)\s*\{\s*enterConfirmationView\(trimmedEmail, 'signup'\)/);
 assert.doesNotMatch(authModalSource, /setTimeout\(\(\) => \{\s*setIsLogin\(true\)/);

 // Unconfirmed sign-in routes straight into confirmation screen with immediate resend
 assert.match(
  authModalSource,
  /result\.requiresEmailConfirmation[\s\S]*?result\.errorCode === 'email_not_confirmed'[\s\S]*?isEmailNotConfirmedError\(result\.error\)[\s\S]*?enterConfirmationView\(trimmedEmail, 'unconfirmed-signin'\)/,
 );
 assert.match(authModalSource, /setResendCooldown\(origin === 'signup' \? RESEND_COOLDOWN_SECONDS : 0\)/);
 assert.match(authModalSource, /const RESEND_COOLDOWN_SECONDS = 60/);

 // Dedicated confirmation view, resend wiring, stale password cleanup, and cross-tab auto-close
 assert.match(authModalSource, /data-testid="auth-confirm-email-view"/);
 assert.match(authModalSource, /data-testid="auth-resend-confirmation"/);
 assert.match(authModalSource, /await resendSignupConfirmation\(pendingConfirmationEmail\)/);
 assert.match(authModalSource, /auth:confirmEmailDirectSignInBody/);
 assert.match(authModalSource, /auth:useDifferentEmail/);
 assert.match(authModalSource, /auth:backToLogin/);
 assert.match(authModalSource, /if \(isOpen && mode === 'confirm-email' && user\)/);
});

test('Auth locales stay in sync and explain direct confirmation sign-in without exclamation marks', () => {
 assert.deepEqual(new Set(Object.keys(zhAuth)), new Set(Object.keys(enAuth)));

 const requiredKeys = [
  'confirmEmailTitle',
  'confirmEmailUnconfirmedTitle',
  'confirmEmailSentLead',
  'confirmEmailUnconfirmedLead',
  'confirmEmailDirectSignInBody',
  'confirmEmailUnconfirmedBody',
  'confirmEmailSpamHint',
  'resendConfirmation',
  'resendConfirmationCooldown',
  'resendingConfirmation',
  'confirmationEmailResent',
  'resendConfirmationFailed',
  'emailRateLimitExceeded',
  'useDifferentEmail',
  'invalidEmail',
  'nicknameInvalid',
  'signInInstead',
 ] as const;

 for (const key of requiredKeys) {
  assert.ok(enAuth[key].length > 0, `Missing en auth key: ${key}`);
  assert.ok(zhAuth[key].length > 0, `Missing zh-CN auth key: ${key}`);
 }

 // No exclamation marks anywhere in auth locale copy
 for (const [key, value] of Object.entries(enAuth)) {
  assert.doesNotMatch(value, /!/, `Unexpected exclamation mark in en auth:${key}`);
 }
 for (const [key, value] of Object.entries(zhAuth)) {
  assert.doesNotMatch(value, /[!！]/, `Unexpected exclamation mark in zh-CN auth:${key}`);
 }

 // Direct sign-in explanation is explicit in both languages
 assert.match(enAuth.confirmEmailDirectSignInBody, /sign in directly/i);
 assert.match(zhAuth.confirmEmailDirectSignInBody, /直接登录/);
});
