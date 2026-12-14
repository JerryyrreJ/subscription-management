import { Currency, Period, Subscription } from '../types';
import { DEFAULT_LOCALE, SupportedLocale } from '../i18n/types';
import { addBillingPeriodToDate, getDaysUntil } from './dates';
import { formatCurrency } from './currency';
import { normalizeLocale } from './locale';

interface NotificationLocaleCopy {
 appName: string;
 testTitle: string;
 testBody: string;
 reminderToday: string;
 reminderInDaysOne: string;
 reminderInDaysOther: string;
 trialReminderToday: string;
 trialReminderInDaysOne: string;
 trialReminderInDaysOther: string;
 periodMonthly: string;
 periodYearly: string;
 periodCustom: string;
 customDaysOne: string;
 customDaysOther: string;
}

const NOTIFICATION_COPY: Record<SupportedLocale, NotificationLocaleCopy> = {
 en: {
  appName: 'SteadyRenew',
  testTitle: 'Test Notification',
  testBody: 'This is a test push from SteadyRenew',
  reminderToday: '{{name}} renews today',
  reminderInDaysOne: '{{name}} renews in {{count}} day',
  reminderInDaysOther: '{{name}} renews in {{count}} days',
  trialReminderToday: '{{name}} trial ends today — decide cancel or keep',
  trialReminderInDaysOne: '{{name}} trial ends in {{count}} day — decide cancel or keep',
  trialReminderInDaysOther: '{{name}} trial ends in {{count}} days — decide cancel or keep',
  periodMonthly: 'month',
  periodYearly: 'year',
  periodCustom: 'custom',
  customDaysOne: '{{count}} day',
  customDaysOther: '{{count}} days',
 },
 'zh-CN': {
  appName: 'SteadyRenew',
  testTitle: '测试通知',
  testBody: '这是一条来自 SteadyRenew 的测试推送',
  reminderToday: '{{name}} 将于今天续费',
  reminderInDaysOne: '{{name}} 将于 {{count}} 天后续费',
  reminderInDaysOther: '{{name}} 将于 {{count}} 天后续费',
  trialReminderToday: '{{name}} 试用将于今天结束，请决定取消或保留',
  trialReminderInDaysOne: '{{name}} 试用将于 {{count}} 天后结束，请决定取消或保留',
  trialReminderInDaysOther: '{{name}} 试用将于 {{count}} 天后结束，请决定取消或保留',
  periodMonthly: '月',
  periodYearly: '年',
  periodCustom: '自定义',
  customDaysOne: '{{count}} 天',
  customDaysOther: '{{count}} 天',
 },
};

const interpolate = (template: string, values: Record<string, string | number>): string =>
 template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => String(values[key] ?? ''));

const resolveLocaleCopy = (locale?: string | null): NotificationLocaleCopy =>
 NOTIFICATION_COPY[normalizeLocale(locale)] || NOTIFICATION_COPY[DEFAULT_LOCALE];

const getPeriodLabel = (
 period: Period,
 locale: string | undefined,
 customDate?: string
): string => {
 const copy = resolveLocaleCopy(locale);

 if (period === 'monthly') {
  return copy.periodMonthly;
 }

 if (period === 'yearly') {
  return copy.periodYearly;
 }

 const customDays = Number.parseInt(customDate || '', 10);
 if (Number.isFinite(customDays) && customDays > 0) {
  return interpolate(
   customDays === 1 ? copy.customDaysOne : copy.customDaysOther,
   { count: customDays }
  );
 }

 return copy.periodCustom;
};

const buildReminderLine = (
 subscriptionName: string,
 daysUntil: number,
 locale?: string | null,
 isTrial = false
): string => {
 const copy = resolveLocaleCopy(locale);

 if (isTrial) {
  if (daysUntil <= 0) {
   return interpolate(copy.trialReminderToday, { name: subscriptionName });
  }

  return interpolate(
   daysUntil === 1 ? copy.trialReminderInDaysOne : copy.trialReminderInDaysOther,
   { name: subscriptionName, count: daysUntil }
  );
 }

 if (daysUntil <= 0) {
  return interpolate(copy.reminderToday, { name: subscriptionName });
 }

 return interpolate(
  daysUntil === 1 ? copy.reminderInDaysOne : copy.reminderInDaysOther,
  { name: subscriptionName, count: daysUntil }
 );
};

export const buildSubscriptionReminderContent = (
 subscription: Subscription,
 daysUntil: number,
 locale?: string | null
): { title: string; body: string; group: string } => {
 const normalizedLocale = normalizeLocale(locale);
 const copy = resolveLocaleCopy(normalizedLocale);
 const periodLabel = getPeriodLabel(subscription.period, normalizedLocale, subscription.customDate);
 const amountLabel = formatCurrency(subscription.amount, subscription.currency as Currency, normalizedLocale);

 return {
  title: copy.appName,
  group: copy.appName,
  body: `${buildReminderLine(subscription.name, daysUntil, normalizedLocale, Boolean(subscription.isTrial))}\n${amountLabel}/${periodLabel}`,
 };
};

export const buildTestNotificationContent = (
 locale?: string | null
): { title: string; body: string; group: string } => {
 const copy = resolveLocaleCopy(locale);

 return {
  title: copy.testTitle,
  body: copy.testBody,
  group: copy.appName,
 };
};

// Receives the effective charge date for the subscriber's local day. Keep the old
// global rule for unconfigured records, and coalesce coincident events so they
// share the existing per-subscription delivery lock and history entry.
export function buildScheduledReminder(
 sub: Subscription,
 globalDays: number,
 timeZone: string,
 locale: string,
 now = new Date()
) {
 const plan = sub.renewalPlan;
 const offsets = plan?.reminderDays ?? [globalDays];
 const lines: string[] = [];
 const zh = normalizeLocale(locale) === 'zh-CN';
 const copy = resolveLocaleCopy(locale);
 if (plan?.cancelBy && offsets.includes(getDaysUntil(plan.cancelBy, timeZone, now))) {
  lines.push(sub.name + (zh ? ' 最晚取消日：' : ' · Cancel by ') + plan.cancelBy);
 }
 if (plan?.promoEndsOn && offsets.includes(getDaysUntil(plan.promoEndsOn, timeZone, now))) {
  lines.push(sub.name + (zh ? ' 优惠到期：' : ' · Offer ends ') + plan.promoEndsOn);
 }
 // Short months and custom cycles may have several charges in the selected window.
 const maxLead = plan?.reminderDays ? Math.max(...offsets) : 14;
 for (let date = sub.nextPaymentDate; ; ) {
  const lead = getDaysUntil(date, timeZone, now);
  if (lead < 0 || lead > maxLead) break;
  if (offsets.includes(lead)) lines.push(buildSubscriptionReminderContent(sub, lead, locale).body);
  if (!plan?.reminderDays || sub.period === 'yearly' || sub.isTrial) break;
  const next = addBillingPeriodToDate(date, sub.period, sub.customDate, sub.billingAnchorDay);
  if (next <= date) break;
  date = next;
 }
 return lines.length ? { title: copy.appName, group: copy.appName, body: lines.join('\n') } : null;
}
