import { useEffect, useRef } from 'react';
import { BillingLink } from './renewals/RenewalControls';
import { isRunning } from '../utils/renewalAgenda';
import { useTranslation } from 'react-i18next';
import { Subscription } from '../types';
import { formatDate, getBillingCycleUsage, getCurrentTimeZone } from '../utils/dates';
import { formatCurrency } from '../utils/currency';
import { resolveSubscriptionRenewal } from '../utils/subscriptionRenewal';
import { isTrialSubscription } from '../utils/subscriptionReminder';

interface SubscriptionCardProps {
 subscription: Subscription;
 index: number;
 onClick: () => void;
 onAutoRenew: (subscriptionId: string, newDates: { lastPaymentDate: string; nextPaymentDate: string }) => void;
}

export function SubscriptionCard({ subscription, index, onClick, onAutoRenew }: SubscriptionCardProps) {
 const { t } = useTranslation(['subscriptionCard', 'addSubscription']);
 const { t: tr } = useTranslation('renewals');
 const running = isRunning(subscription);
 const plan = subscription.renewalPlan;
 const timeZone = getCurrentTimeZone();

 // 检查是否需要自动续期
 const renewal = resolveSubscriptionRenewal(subscription, timeZone);
 const isTrial = isTrialSubscription(subscription);
 const shouldAutoRenew = running && renewal.isAutoRenewed && !isTrial;
 const autoRenewKey = `${subscription.id}:${renewal.effectiveLastPaymentDate}:${renewal.effectiveNextPaymentDate}`;
 const lastAutoRenewKeyRef = useRef<string | null>(null);

 useEffect(() => {
 if (!shouldAutoRenew) {
 lastAutoRenewKeyRef.current = null;
 return;
 }

 if (lastAutoRenewKeyRef.current === autoRenewKey) {
 return;
 }

 lastAutoRenewKeyRef.current = autoRenewKey;
 onAutoRenew(subscription.id, {
  lastPaymentDate: renewal.effectiveLastPaymentDate,
  nextPaymentDate: renewal.effectiveNextPaymentDate,
 });
 }, [autoRenewKey, onAutoRenew, renewal.effectiveLastPaymentDate, renewal.effectiveNextPaymentDate, shouldAutoRenew, subscription.id]);

 const daysUntil = renewal.daysUntilEffectiveNextPayment;
 const isTrialExpired = running && isTrial && daysUntil < 0;
 const expiredDaysAgo = Math.abs(daysUntil);
 const isUpcoming = daysUntil < 7 && daysUntil >= 0;

 const cycleUsage = getBillingCycleUsage(
  renewal.effectiveLastPaymentDate,
  renewal.effectiveNextPaymentDate,
  timeZone
 );
 const progress = cycleUsage.progress;
 const roundedDaysElapsed = cycleUsage.daysUsed;
 const roundedTotalDays = cycleUsage.daysTotal;
 const customDays = Number.parseInt(subscription.customDate || '', 10);
 const periodLabel = subscription.period === 'monthly'
  ? t('addSubscription:periodMonthlyShort')
  : subscription.period === 'yearly'
   ? t('addSubscription:periodYearlyShort')
   : Number.isFinite(customDays) && customDays > 0
    ? t(
     customDays === 1
      ? 'subscriptionCard:customPeriodDaysOne'
      : 'subscriptionCard:customPeriodDaysOther',
     { count: customDays }
    )
    : t('addSubscription:periodCustom');

 const elapsed = t(
  roundedDaysElapsed === 1 ? 'subscriptionCard:daysUsedOne' : 'subscriptionCard:daysUsedOther',
  { count: roundedDaysElapsed }
 );
 const duration = t(
  roundedTotalDays === 1 ? 'subscriptionCard:daysTotalOne' : 'subscriptionCard:daysTotalOther',
  { count: roundedTotalDays }
 );
 const cycleLabel = [elapsed, duration].join(' · ');
 const nextPayment = formatDate(renewal.effectiveNextPaymentDate);
 const remaining = isTrialExpired
  ? t(expiredDaysAgo === 1 ? 'subscriptionCard:trialEndedDaysAgoOne' : 'subscriptionCard:trialEndedDaysAgoOther',
    { count: expiredDaysAgo })
  : daysUntil === 0
   ? t(isTrial ? 'subscriptionCard:trialEndsToday' : 'subscriptionCard:dueToday')
   : t(daysUntil === 1
    ? (isTrial ? 'subscriptionCard:trialEndsInDaysOne' : 'subscriptionCard:dueInDaysOne')
    : (isTrial ? 'subscriptionCard:trialEndsInDaysOther' : 'subscriptionCard:dueInDaysOther'),
    { count: daysUntil });

 return (
  <article
   data-trial-expired={isTrialExpired ? 'true' : undefined}
   className="subscription-item app-theme-card subscription-card-enter"
   style={{ animation: `fadeSlideIn 0.4s ease-out ${Math.min(index, 8) * 0.04}s both` }}
  >
   <button type="button" className="absolute inset-0 z-10 rounded-xl focus-visible:ring-2 focus-visible:ring-zinc-500"
    aria-label={subscription.name} onClick={onClick} title={running ? cycleLabel : undefined} />
   <div className="subscription-main">
    <h3>{subscription.name}</h3>
    <span className="subscription-price">
     {formatCurrency(subscription.amount, subscription.currency || 'CNY')}
     <span> / {periodLabel}</span>
    </span>
   </div>
   {!running ? (
    <div className="subscription-dates">
     <strong>{tr(subscription.status === 'paused' ? 'paused' : plan?.cancellation === 'confirmed' ? 'confirmed' : 'cancelled')}</strong>
     <span>{plan?.accessUntil ? tr('until') + ' ' + formatDate(plan.accessUntil) : tr('inactive')}</span>
    </div>
   ) : <>
    <div className="subscription-dates">
     <time dateTime={renewal.effectiveNextPaymentDate}>
      {isTrialExpired
       ? t('subscriptionCard:trialExpiredBadge') + ' · ' + nextPayment
       : t(isTrial ? 'subscriptionCard:trialEndsOn' : 'subscriptionCard:nextPayment', { date: nextPayment })}
     </time>
     {(isTrialExpired || isUpcoming) &&
      <span data-urgent={daysUntil <= 1}>{remaining}</span>}
    </div>
    <div className="subscription-meter" role="meter" aria-label={cycleLabel} aria-valuetext={cycleLabel}
     aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}>
     <div style={{ width: `${progress}%` }} />
    </div>
    {(plan?.cancelBy || plan?.cancellation) && (
     <p className="mt-2 text-xs app-theme-text-secondary">
      {[plan.cancellation && tr(plan.cancellation), plan.cancelBy && tr('deadline') + ' ' + formatDate(plan.cancelBy)].filter(Boolean).join(' · ')}
     </p>
    )}
    <BillingLink sub={subscription} compact />
   </>}
  </article>
 );
}
