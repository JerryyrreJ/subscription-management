import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Subscription } from '../../types';
import { formatDate } from '../../utils/dates';
import { BILLING_CHANNELS, REMINDER_OPTIONS, billingHref, readBillingAlias, type RenewalPlan } from '../../utils/renewalPlan';
import { setCancellation } from '../../utils/renewalAgenda';

const channels = {
 apple: 'Apple', google: 'Google Play', paypal: 'PayPal', netflix: 'Netflix',
 spotify: 'Spotify', microsoft: 'Microsoft', youtube: 'YouTube', web: '',
};
const muted = 'text-xs leading-relaxed app-theme-text-secondary';
const action = 'rounded-xl px-3 py-2.5 text-sm font-medium bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-50';

interface PlanProps {
 plan: RenewalPlan;
 alias: string;
 onChange: (value: RenewalPlan) => void;
 onAlias: (alias: string) => void;
}

export function PlanFields({ plan, alias, onChange, onAlias }: PlanProps) {
 const { t } = useTranslation('renewals');
 const days = plan.reminderDays || [];
 const toggle = (day: number) => {
  const next = days.includes(day) ? days.filter(d => d !== day) : [...days, day];
  onChange({ ...plan, reminderDays: next.length ? next : undefined });
 };
 const option = (value: typeof BILLING_CHANNELS[number]) =>
  <option key={value} value={value}>{channels[value] || t('provider')}</option>;
 return (
  <details className="border-y app-theme-divider py-3" data-plan-fields>
   <summary className="text-sm font-medium cursor-pointer app-theme-text-primary py-1">{t('settings')} · {t('reminders')}</summary>
   <div className="space-y-4 mt-4">
    <div className="grid gap-3 sm:grid-cols-2">
     <label className="renew-field">{t('billVia')}
      <select id="billing-channel" value={plan.channel || ''}
       onChange={e => onChange({ ...plan, channel: e.target.value as RenewalPlan['channel'] || undefined })}>
       <option value="">{t('unset')}</option>
       <optgroup label={t('stores')}>{BILLING_CHANNELS.slice(0, 3).map(option)}</optgroup>
       <optgroup label={t('websites')}>{BILLING_CHANNELS.slice(3).map(option)}</optgroup>
      </select>
     </label>
     <label className="renew-field">{t('alias')}
      <input id="billing-alias" type="text" autoComplete="off" value={alias} maxLength={40}
       placeholder={t('aliasExample')} onChange={e => onAlias(e.target.value)} />
     </label>
    </div>
    {plan.channel === 'web' && <p className={muted}>{t('webHint')}</p>}
    <div className="grid gap-3 grid-cols-2">
     {(['cancelBy', 'promoEndsOn'] as const).map(key => (
      <label className="renew-field" key={key}>{t(key === 'cancelBy' ? 'deadline' : 'promo')}
       <input type="date" id={key} value={plan[key] || ''}
        onChange={e => onChange({ ...plan, [key]: e.target.value || undefined })} />
      </label>
     ))}
    </div>
    <p className={muted}>{t('oneTime')}</p>
    <fieldset>
     <legend className="text-sm font-medium app-theme-text-primary">{t('reminders')}</legend>
     <div className="flex flex-wrap gap-2 my-2">
      {[...REMINDER_OPTIONS, null].map(day => {
       const selected = day === null ? !days.length : days.includes(day);
       return (
        <button key={day ?? 'default'} data-offset={day ?? 'default'} type="button" aria-pressed={selected}
         className={'border px-3 py-2 text-xs font-medium rounded-full ' + (selected
          ? 'bg-emerald-700 text-white border-emerald-700' : 'app-theme-divider app-theme-text-secondary')}
         onClick={() => day === null ? onChange({ ...plan, reminderDays: undefined }) : toggle(day)}>
         {day === null ? t('default') : day === 0 ? t('sameDay') : t('lead', { n: day })}
        </button>
       );
      })}
     </div>
     <p className={muted}>{t('barkRule')}</p>
    </fieldset>
   </div>
  </details>
 );
}

export function BillingLink({ sub, compact = false }: { sub: Subscription; compact?: boolean }) {
 const { t } = useTranslation('renewals');
 const channel = sub.renewalPlan?.channel;
 const href = billingHref(channel);
 const alias = readBillingAlias(sub.id);
 if (compact && !href) return null;
 return (
  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
   {channel && href && (
    <a href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
     className="relative z-20 inline-flex items-center gap-1 py-2 font-medium app-theme-text-primary hover:underline"
     title={!alias ? t('wrongAccount') : undefined}>
     {t('manage', { channel: channels[channel] })}<ExternalLink size={14} />
    </a>
   )}
   {alias && <span className={muted + ' break-all'}>{t('aliasPrefix', { alias })}</span>}
   {href && !alias && !compact && <span className={muted}>{t('wrongAccount')}</span>}
   {!href && <p className={muted}>{t(channel === 'web' ? 'webHint' : 'unknown')}</p>}
   {!compact && channel === 'paypal' && <p className={muted}>{t('paypalHint')}</p>}
  </div>
 );
}

interface CancelProps {
 sub: Subscription;
 onChange: (sub: Subscription) => Promise<void>;
 busy: boolean;
}

export function CancellationControls({ sub, onChange, busy }: CancelProps) {
 const { t } = useTranslation('renewals');
 const plan = sub.renewalPlan;
 const cancelled = sub.status === 'cancelled';
 const stage = cancelled ? 'confirmed' : plan?.cancellation;
 const [until, setUntil] = useState(plan?.accessUntil || '');
 const [error, setError] = useState(false);
 const update = async (next?: RenewalPlan['cancellation']) => {
  setError(false);
  try {
   await onChange(setCancellation(sub, next, until));
   if (!next) setUntil('');
  } catch { setError(true); }
 };
 if (sub.status === 'paused') return null;
 return (
  <section data-cancellation className="mt-4 pt-3 space-y-2 border-t app-theme-divider text-sm app-theme-text-primary">
   {!cancelled && plan?.cancelBy && <p>{t('deadline')} · <strong>{formatDate(plan.cancelBy)}</strong></p>}
   {!cancelled && plan?.promoEndsOn && <p>{t('promo')} · {formatDate(plan.promoEndsOn)}</p>}
   <BillingLink sub={sub} />
   {stage && <p className="font-semibold" role="status">{t(stage)}</p>}
   {(stage === 'pending' || cancelled) && (
    <label className="renew-field">{t('paidThrough')}
     <input id="access-until" type="date" value={until} onChange={e => setUntil(e.target.value)} disabled={busy} />
    </label>
   )}
   <p className={muted}>{t(cancelled ? 'trackingOnly' : stage === 'pending' ? 'checkRenewal' : 'localOnly')}</p>
   <div className="flex flex-wrap gap-2">
    {!stage && <button type="button" disabled={busy} className={action} onClick={() => update('planned')}>{t('plan')}</button>}
    {stage === 'planned' && <button type="button" disabled={busy} className={action} onClick={() => update('pending')}>{t('submitted')}</button>}
    {stage === 'pending' && <button type="button" disabled={busy} className={action} onClick={() => update('confirmed')}>{t('verify')}</button>}
    {cancelled && until !== (plan?.accessUntil || '') && (
     <button type="button" disabled={busy} className={action} onClick={() => update('confirmed')}>{t('saveUntil')}</button>
    )}
    {stage && <button type="button" disabled={busy} className="px-3 py-2 underline" onClick={() => update()}>{t(cancelled ? 'reactivate' : 'clear')}</button>}
   </div>
   {error && <p role="alert" className="text-rose-600">{t('failed')}</p>}
  </section>
 );
}
