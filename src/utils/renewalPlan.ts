import { z } from 'zod';
import { resolveScopedStorageKey, type DataScope } from './dataScope';
import { formatDateOnly, parseDateOnly } from './dates';

// No user-supplied URLs: saving a plan or following a link never contacts a provider on the user's behalf.
export const BILLING_CHANNELS = ['apple', 'google', 'paypal', 'netflix', 'spotify', 'microsoft', 'youtube', 'web'] as const;
export const BILLING_LINKS: Partial<Record<typeof BILLING_CHANNELS[number], string>> = {
 apple: 'https://apps.apple.com/account/subscriptions',
 google: 'https://play.google.com/store/account/subscriptions',
 paypal: 'https://www.paypal.com/myaccount/autopay/',
 netflix: 'https://www.netflix.com/account',
 spotify: 'https://www.spotify.com/account/subscription/',
 microsoft: 'https://account.microsoft.com/services',
 youtube: 'https://www.youtube.com/paid_memberships',
};

export const REMINDER_OPTIONS = [30, 14, 7, 3, 2, 1, 0] as const;
const planDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
 try { return formatDateOnly(parseDateOnly(value)) === value; } catch { return false; }
});

export const renewalPlanSchema = z.object({
 channel: z.enum(BILLING_CHANNELS).optional(),
 cancelBy: planDate.optional(),
 promoEndsOn: planDate.optional(),
 cancellation: z.enum(['planned', 'pending', 'confirmed']).optional(),
 accessUntil: planDate.optional(),
 reminderDays: z.array(z.number().int().refine(day => REMINDER_OPTIONS.some(option => day === option)))
  .min(1).max(REMINDER_OPTIONS.length).transform(days => [...new Set(days)].sort((a, b) => b - a)).optional(),
}).strict();

export type RenewalPlan = z.infer<typeof renewalPlanSchema>;

export function readRenewalPlan(input: unknown): RenewalPlan | undefined {
 const result = renewalPlanSchema.safeParse(input);
 return result.success ? result.data : undefined;
}

export function billingHref(channel?: RenewalPlan['channel']) {
 return channel && Object.prototype.hasOwnProperty.call(BILLING_LINKS, channel) ? BILLING_LINKS[channel] : undefined;
}

// A short device-only label, never part of the subscription, backups, AI context or outgoing links.
const aliasKey = (id: string, scope?: DataScope) =>
 resolveScopedStorageKey('steadyrenew-billing-alias:' + encodeURIComponent(id), scope);

export function readBillingAlias(id: string, scope?: DataScope) {
 try { return localStorage.getItem(aliasKey(id, scope)) || ''; } catch { return ''; }
}

export function saveBillingAlias(id: string, label: string, scope?: DataScope) {
 const key = aliasKey(id, scope);
 try {
  if (label.trim()) localStorage.setItem(key, label.trim().slice(0, 40));
  else localStorage.removeItem(key);
 } catch { /* Storage disabled; no fallback to cloud. */ }
}
