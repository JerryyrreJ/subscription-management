import test from 'node:test';
import assert from 'node:assert/strict';
import { createSubscriptionRecord, normalizeSubscriptionRecord } from '../../src/utils/subscriptionDomain.ts';
import { buildAgenda, setCancellation } from '../../src/utils/renewalAgenda.ts';
import { billingHref, readBillingAlias, readRenewalPlan, saveBillingAlias } from '../../src/utils/renewalPlan.ts';
import { buildScheduledReminder } from '../../src/utils/notificationContent.ts';
import { fromSubscriptionRow, toSubscriptionRow } from '../../src/utils/subscriptionRow.ts';

const now = new Date('2026-12-13T16:30:00Z');
const zone = 'Asia/Hong_Kong';
const make = (input: Record<string, unknown> = {}) => createSubscriptionRecord({
 name: 'Music', currency: 'HKD', category: 'Media', amount: 68, period: 'monthly', nextPaymentDate: '2026-12-17', ...input,
});
const trial = make({ isTrial: true, renewalPlan: { channel: 'apple', cancelBy: '2026-12-16', reminderDays: [0, 3, 1] } });

test('HK-local windows include today and exclude day 7/30, repeat short cycles, isolate currencies and count annual charges', () => {
 const weekly = make({ name: 'Magazine', period: 'custom', customDate: '7', nextPaymentDate: '2026-12-14', currency: 'USD', amount: 2.8 });
 const annual = make({ period: 'yearly', nextPaymentDate: '2026-12-21' });
 const beyond = make({ nextPaymentDate: '2027-01-13' });
 const subs = [trial, weekly, annual, beyond];
 const week = buildAgenda(subs, 7, zone, now);
 assert.equal(week.today, '2026-12-14');
 assert.equal(week.annual, 0);
 assert.deepEqual(week.charges.map(c => c.date), ['2026-12-14', '2026-12-17']);
 assert.deepEqual(week.actions.map(a => [a.reason, a.date]), [['deadline', '2026-12-16']]);
 const month = buildAgenda(subs, 30, zone, now);
 assert.equal(month.annual, 1);
 assert.equal(month.charges.length, 7);
 assert.equal(month.totals.get('USD'), 1400);
 assert.equal(month.totals.get('HKD'), 13600);
});

test('clamped February monthly billing retains the original anchor and a trial is never silently converted', () => {
 const sub = make({ nextPaymentDate: '2027-01-31', billingAnchorDay: 31 });
 const start = new Date('2027-01-31T00:00:00Z');
 const view = buildAgenda([sub, trial], 30, zone, start);
 assert.deepEqual(view.charges.map(c => c.date), ['2027-01-31', '2027-02-28']);
 assert.equal(view.actions.length, 1);
 const frequentTrial = make({ isTrial: true, period: 'custom', customDate: '1' });
 assert.equal(buildAgenda([frequentTrial], 30, zone, now).charges.length, 1);
});

test('planned and pending continue to cost money until explicit confirmation; paused and confirmed are excluded', () => {
 const planned = setCancellation(trial, 'planned');
 const pending = setCancellation(planned, 'pending');
 const paused = make({ status: 'paused', isTrial: true });
 const promo = make({ renewalPlan: { promoEndsOn: '2026-12-15' } });
 const confirmed = setCancellation(pending, 'confirmed', '2026-12-19');
 assert.deepEqual(buildAgenda([planned, pending, paused, promo, confirmed], 7, zone, now)
  .actions.map(a => a.reason), ['promo', 'planned', 'pending']);
 assert.equal(buildAgenda([pending, paused, confirmed], 7, zone, now).charges.length, 1);
 assert.equal(confirmed.status, 'cancelled');
 assert.equal(confirmed.renewalPlan?.accessUntil, '2026-12-19');
 assert.equal(setCancellation(confirmed).status, 'active');
 assert.equal(setCancellation(confirmed).renewalPlan?.accessUntil, undefined);
});

test('closed billing directory rejects unknown URLs, account data, malformed dates and unsupported offsets', () => {
 assert.equal(billingHref('apple'), 'https://apps.apple.com/account/subscriptions');
 assert.equal(billingHref('google'), 'https://play.google.com/store/account/subscriptions');
 assert.equal(billingHref('paypal'), 'https://www.paypal.com/myaccount/autopay/');
 assert.equal(billingHref('web'), undefined);
 for (const value of [{ url: 'https://example.org/' }, { channel: 'javascript:alert(1)' }, { alias: 'my address' },
  { promoEndsOn: '2026-02-29' }, { cancelBy: 'invalid' }, { reminderDays: [4] }, { reminderDays: [] }]) {
  assert.equal(readRenewalPlan(value), undefined);
  assert.throws(() => normalizeSubscriptionRecord({ ...trial, renewalPlan: value }));
 }
 assert.deepEqual(readRenewalPlan({ reminderDays: [0, 1, 7, 1] })?.reminderDays, [7, 1, 0]);
});

test('record and database roundtrips preserve lifecycle, while pre-migration and null plans keep the defaults', () => {
 assert.equal(Object.hasOwn(toSubscriptionRow(make()), 'renewal_plan'), false);
 assert.deepEqual(toSubscriptionRow(make({ renewalPlan: {} })).renewal_plan, {});
 const confirmed = setCancellation(trial, 'confirmed', '2026-12-19');
 const row = { ...toSubscriptionRow(confirmed), id: trial.id, user_id: 'demo', created_at: now.toISOString(), updated_at: now.toISOString() };
 const roundtrip = fromSubscriptionRow(JSON.parse(JSON.stringify(row)));
 assert.equal(roundtrip.status, 'cancelled');
 assert.deepEqual(roundtrip.renewalPlan, confirmed.renewalPlan);
 assert.deepEqual(normalizeSubscriptionRecord(JSON.parse(JSON.stringify(confirmed))).renewalPlan, confirmed.renewalPlan);
 assert.equal(fromSubscriptionRow({ ...row, status: 'paused', renewal_plan: null }).status, 'paused');
 assert.equal(fromSubscriptionRow({ ...row, status: undefined, renewal_plan: undefined }).status, 'active');
 assert.equal(fromSubscriptionRow({ ...row, renewal_plan: null }).renewalPlan, undefined);
});

test('a billing alias stays local, isolated by account, and absent from saved/synchronized subscriptions', () => {
 const values = new Map<string, string>();
 const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
 Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  setItem: (k: string, v: string) => values.set(k, v),
  getItem: (k: string) => values.get(k),
  removeItem: (k: string) => values.delete(k),
 } });
 try {
  saveBillingAlias(trial.id, 'HK personal', 'user:A');
  assert.equal(readBillingAlias(trial.id, 'user:A'), 'HK personal');
  assert.equal(readBillingAlias(trial.id, 'user:B'), '');
  assert.equal(readBillingAlias(trial.id, 'guest'), '');
  assert.ok(!JSON.stringify([trial, toSubscriptionRow(trial)]).includes('HK personal'));
  saveBillingAlias(trial.id, '', 'user:A');
  assert.equal(readBillingAlias(trial.id, 'user:A'), '');
 } finally {
  if (prior) Object.defineProperty(globalThis, 'localStorage', prior);
  else Reflect.deleteProperty(globalThis, 'localStorage');
 }
});

test('multiple offsets preserve global fallback; independent deadlines can fire before a distant renewal', () => {
 for (const day of [14, 16, 17]) {
  assert.match(buildScheduledReminder(trial, 7, zone, 'en', new Date('2026-12-' + day + 'T06:00:00Z'))!.body, /trial ends/);
 }
 assert.equal(buildScheduledReminder(make(), 7, zone, 'en', now), null);
 assert.match(buildScheduledReminder(make(), 3, zone, 'en', now)!.body, /renews in 3 days/);
 const distant = make({ period: 'yearly', nextPaymentDate: '2027-11-01',
  renewalPlan: { cancelBy: '2026-12-15', promoEndsOn: '2026-12-17', reminderDays: [1, 3] } });
 const message = buildScheduledReminder(distant, 0, zone, 'zh-CN', now)!;
 assert.match(message.body, /最晚取消日：2026-12-15/);
 assert.match(message.body, /优惠到期：2026-12-17/);
 assert.doesNotMatch(message.body, /续费/);
});

test('30-day annual warning and 2-day cancellation lead work only as explicit per-service preferences', () => {
 const annual = make({ period: 'yearly', nextPaymentDate: '2027-01-13',
  renewalPlan: { cancelBy: '2027-01-10', reminderDays: [30, 2] } });
 assert.match(buildScheduledReminder(annual, 3, zone, 'en', now)!.body, /renews in 30 days/);
 const beforeDeadline = new Date('2027-01-08T04:00:00Z');
 const second = buildScheduledReminder(annual, 3, zone, 'en', beforeDeadline)!;
 assert.match(second.body, /Cancel by 2027-01-10/);
 assert.doesNotMatch(second.body, /renews/);
 assert.equal(buildScheduledReminder({ ...annual, renewalPlan: undefined }, 3, zone, 'en', now), null);
});
