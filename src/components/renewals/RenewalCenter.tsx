import { useEffect, useId, useState } from 'react';
import { ChevronDown, ChevronRight, Info } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Subscription } from '../../types';
import { formatDateByLocale, formatInstantToDateOnly, getCurrentTimeZone } from '../../utils/dates';
import { formatCurrency } from '../../utils/currency';
import { buildAgenda, type Attention, type Charge } from '../../utils/renewalAgenda';
import './renewals.css';

interface Props {
 subscriptions: Subscription[];
 onOpen: (sub: Subscription) => void;
}

const previewSize = 3;

function AgendaList<T extends Charge>({ rows, empty, children }: {
 rows: T[];
 empty: string;
 children: (row: T) => React.ReactNode;
}) {
 const { t } = useTranslation('renewals');
 const [expanded, setExpanded] = useState(false);
 if (!rows.length) return <p className="renew-empty">{empty}</p>;
 return (
  <>
   <ul>
    {(expanded ? rows : rows.slice(0, previewSize)).map(row => (
     <li key={row.sub.id + ':' + row.date}>{children(row)}</li>
    ))}
   </ul>
   {rows.length > previewSize && (
    <button type="button" className="renew-expand" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
     {expanded ? t('collapse') : t('showMore', { n: rows.length })} <ChevronDown size={14} aria-hidden="true" />
    </button>
   )}
  </>
 );
}

export function RenewalCenter({ subscriptions, onOpen }: Props) {
 const { t, i18n } = useTranslation('renewals');
 const [horizon, setHorizon] = useState<7 | 30>(7);
 const noteId = useId();
 const [showBasis, setShowBasis] = useState(false);
 const [day, setDay] = useState(() => formatInstantToDateOnly(new Date()));
 useEffect(() => {
  const refresh = () => setDay(formatInstantToDateOnly(new Date()));
  const id = window.setInterval(refresh, 60_000);
  window.addEventListener('focus', refresh);
  return () => { window.clearInterval(id); window.removeEventListener('focus', refresh); };
 }, []);
 const { actions, charges, totals, annual } = buildAgenda(subscriptions, horizon, getCurrentTimeZone());
 const shortDate = (value: string) => formatDateByLocale(value, i18n.language, {
  month: 'short', day: 'numeric', timeZone: 'UTC',
 });
 const preview = charges.slice(0, previewSize);
 const action = ({ sub, date, reason }: Attention) => {
  const trialEnd = sub.trialEndsOn || sub.nextPaymentDate;
  // Avoid duplicating the trial date if the charge preview already shows it.
  const showTrialDate = sub.isTrial && reason !== 'trial' &&
   !preview.some(row => row.sub.id === sub.id && row.date === trialEnd);
  return (
   <button type="button" className="renew-line" onClick={() => onOpen(sub)}>
    <time dateTime={date} className={date < day ? 'renew-overdue' : undefined}>
     {shortDate(date)}{date < day && <span>{t('timePassed')}</span>}
    </time>
    <strong className="renew-name">{sub.name}</strong>
    <span className="renew-reason">
     {t(reason)}
     {showTrialDate && <span>{t('trial')} <time dateTime={trialEnd}>{shortDate(trialEnd)}</time></span>}
    </span>
    <ChevronRight size={14} aria-hidden="true" />
   </button>
  );
 };
 return (
  <div className="renew-center app-theme-panel">
   <section aria-label={t('title')} data-renewals="actions">
    <header>
     <h2>{t('title')} <span className="renew-count">{actions.length}</span></h2>
    </header>
    <AgendaList rows={actions} empty={t('actionEmpty')}>{action}</AgendaList>
   </section>
   <section aria-label={t('timeline')} data-renewals="charges">
    <header>
     <h2>{t('timeline')}
      {charges.length > 0 && (
       <button type="button" className="renew-basis" aria-label={t('basis')}
        aria-controls={noteId} aria-expanded={showBasis} onClick={() => setShowBasis(value => !value)}>
        <Info size={15} aria-hidden="true" />
       </button>
      )}
     </h2>
     <div className="renew-switch" role="group" aria-label={t('period')}>
      {([7, 30] as const).map(n =>
       <button type="button" key={n} aria-pressed={horizon === n} onClick={() => setHorizon(n)}>{t('days', { n })}</button>
      )}
     </div>
    </header>
    {charges.length > 0 && (
     <div className="renew-totals" aria-live="polite">
      <strong>{Array.from(totals, ([currency, cents]) => formatCurrency(cents / 100, currency)).join('  ·  ')}</strong>
      <span>{t('rows', { n: charges.length })}{annual > 0 && ' · ' + t('annualCount', { n: annual })}</span>
     </div>
    )}
    {charges.length > 0 && <p className="renew-note" id={noteId} hidden={!showBasis}>{t('chargeInfo')}</p>}
    <AgendaList key={horizon} rows={charges} empty={t('forecastEmpty')}>
     {({ sub, date }) => (
      <button type="button" className="renew-line" onClick={() => onOpen(sub)}>
       <time dateTime={date}>{shortDate(date)}</time>
       <span className="renew-copy"><strong className="renew-name">{sub.name}</strong>
        {(sub.isTrial || sub.period === 'yearly' || (sub.renewalPlan?.promoEndsOn && date >= sub.renewalPlan.promoEndsOn)) && (
         <span>{[sub.isTrial && t('trialPrice'), sub.period === 'yearly' && t('annual'),
          sub.renewalPlan?.promoEndsOn && date >= sub.renewalPlan.promoEndsOn && t('estimate')].filter(Boolean).join(' · ')}</span>
        )}
       </span>
       <span className="renew-amount">{formatCurrency(sub.amount, sub.currency)}</span>
      </button>
     )}
    </AgendaList>
   </section>
  </div>
 );
}
