import type { Currency, Subscription } from '../types';
import { addBillingPeriodToDate, diffDateOnlyDays, formatInstantToDateOnly, getCurrentTimeZone, getDateOnlyDay } from './dates';
import { resolveSubscriptionRenewal } from './subscriptionRenewal';
import type { RenewalPlan } from './renewalPlan';

export const isRunning = (sub: Pick<Subscription, 'status'>) => (sub.status ?? 'active') === 'active';

export interface Charge {
 sub: Subscription;
 date: string;
}
export interface Attention {
 sub: Subscription;
 reason: 'trial' | 'promo' | 'deadline' | 'pending' | 'planned';
 date: string;
}

export function buildAgenda(subscriptions: Subscription[], horizon: 7 | 30, timeZone = getCurrentTimeZone(), now = new Date()) {
 const today = formatInstantToDateOnly(now, timeZone);
 const actions: Attention[] = [];
 const charges: Charge[] = [];
 // Accumulate cents per original currency. No FX assumptions, no rounding per calendar day.
 const totals = new Map<Currency, number>();
 for (const sub of subscriptions) {
  if (!isRunning(sub)) continue;
  const plan = sub.renewalPlan;
  const { effectiveNextPaymentDate: due } = resolveSubscriptionRenewal(sub, timeZone, now);
  // Keep a single, nearest actionable row per service. Status takes priority;
  // the next charge and cancel-by date are still visible in the details.
  const decisions: Attention[] = [];
  if (plan?.cancelBy) decisions.push({ sub, reason: 'deadline', date: plan.cancelBy });
  if (sub.isTrial) decisions.push({ sub, reason: 'trial', date: due });
  if (plan?.promoEndsOn) decisions.push({ sub, reason: 'promo', date: plan.promoEndsOn });
  const first = decisions.sort((a, b) => a.date.localeCompare(b.date))[0];
  if (plan?.cancellation === 'pending' || plan?.cancellation === 'planned') {
   actions.push({ sub, reason: plan.cancellation, date: first?.date || due });
  } else if (first && diffDateOnlyDays(today, first.date) < 30) {
   actions.push(first);
  }

  const anchor = sub.period === 'monthly' ? sub.billingAnchorDay ?? getDateOnlyDay(sub.nextPaymentDate) : undefined;
  for (let date = due; date >= today && diffDateOnlyDays(today, date) < horizon;) {
   charges.push({ sub, date });
   totals.set(sub.currency, (totals.get(sub.currency) || 0) + Math.round(sub.amount * 100));
   if (sub.isTrial) break; // Never infer that a trial converted.
   const next = addBillingPeriodToDate(date, sub.period, sub.customDate, anchor);
   if (next <= date) break;
   date = next;
  }
 }
 const byDate = (a: Charge, b: Charge) => a.date.localeCompare(b.date) || a.sub.name.localeCompare(b.sub.name);
 actions.sort(byDate);
 charges.sort(byDate);
 return { today, actions, charges, totals, annual: charges.filter(row => row.sub.period === 'yearly').length };
}

export function setCancellation(sub: Subscription, stage?: RenewalPlan['cancellation'], accessUntil?: string): Subscription {
 const confirmed = stage === 'confirmed';
 return {
  ...sub,
  status: confirmed ? 'cancelled' : sub.status === 'cancelled' ? 'active' : sub.status,
  renewalPlan: {
   ...sub.renewalPlan,
   cancellation: stage,
   accessUntil: confirmed ? accessUntil || undefined : undefined,
  },
 };
}
