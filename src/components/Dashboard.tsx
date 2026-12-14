import { isRunning } from '../utils/renewalAgenda';
import { useCallback, useMemo, useState } from 'react';
import { ReceiptText, ArrowUp, ArrowDown, SlidersHorizontal, Clock } from 'lucide-react';
import CountUp from 'react-countup';
import { useTranslation } from 'react-i18next';
import {
 Subscription,
 ViewMode,
 Currency,
 ExchangeRateSource,
 ExchangeRates,
 SortConfig,
 SortBy
} from '../types';
import {
 convertCurrencySafe,
 formatCurrency,
 CURRENCIES,
 formatCurrencyOptionLabel
} from '../utils/currency';
import { CustomSelect } from './CustomSelect';
import { getCategoryDisplayName, getVisibleCategories } from '../utils/categories';
import { isTrialSubscription } from '../utils/subscriptionReminder';
import { isExpiredTrial } from '../utils/subscriptionRenewal';

interface FilterProps {
 sortConfig: SortConfig;
 onSortChange: (config: SortConfig) => void;
 selectedCategory: string | null;
 onCategoryChange: (category: string | null) => void;
}

interface DashboardProps {
 subscriptions: Subscription[];
 viewMode: ViewMode;
 onViewModeChange: (mode: ViewMode) => void;
 baseCurrency: Currency;
 onBaseCurrencyChange: (currency: Currency) => void;
 exchangeRates: ExchangeRates;
 exchangeRateSource: ExchangeRateSource;
 exchangeRatesUpdatedAt: number | null;
 exchangeRatesStale: boolean;
 exchangeRateError?: string;
 onTrialsClick?: () => void;
}

export function Dashboard({
 subscriptions,
 viewMode,
 onViewModeChange,
 baseCurrency,
 onBaseCurrencyChange,
 exchangeRates,
 exchangeRateSource,
 exchangeRatesUpdatedAt,
 exchangeRatesStale,
 exchangeRateError,
 onTrialsClick,
}: DashboardProps) {
 const { t } = useTranslation(['dashboard', 'currency', 'categoryLabels']);
 const displayCurrency = baseCurrency;

 const paidSubscriptions = useMemo(
  () => subscriptions.filter(sub => isRunning(sub) && !isTrialSubscription(sub)),
  [subscriptions]
 );
 const trialSubscriptions = useMemo(
  () => subscriptions.filter(sub => isRunning(sub) && isTrialSubscription(sub)),
  [subscriptions]
 );
 const expiredTrialsCount = useMemo(
  () => trialSubscriptions.filter(sub => isExpiredTrial(sub)).length,
  [trialSubscriptions]
 );

 // Option A: exclude free trials (isTrial === true) from paid recurring totals,
 // matching server-side API analytics (subscriptionInsights.ts).
 const totalAmount = useCallback(() => {
 let usesFallbackRates = false;

 const amount = paidSubscriptions.reduce((total, sub) => {
 let amount = sub.amount;

 // 转换为显示货币
 if (sub.currency !== displayCurrency) {
 const conversionResult = convertCurrencySafe(
 amount,
 sub.currency,
 displayCurrency,
 exchangeRates,
 baseCurrency
 );

 amount = conversionResult.amount;
 usesFallbackRates = usesFallbackRates || conversionResult.usedFallback || !conversionResult.isAccurate;
 }

 // 根据订阅周期和查看模式调整金额
 if (sub.period === 'monthly') {
 // 月付订阅
 if (viewMode === 'yearly') {
 amount = amount * 12; // 月费 x 12 = 年费
 }
 // 如果viewMode是monthly，保持原值
 } else if (sub.period === 'yearly') {
 // 年付订阅
 if (viewMode === 'monthly') {
 amount = amount / 12; // 年费 / 12 = 月费
 }
 // 如果viewMode是yearly，保持原值
 } else if (sub.period === 'custom') {
 // 自定义周期订阅
 const parsedDays = parseInt(sub.customDate || '30', 10);
 const daysInPeriod = Number.isFinite(parsedDays) && parsedDays > 0 ? parsedDays : 30;
 const periodsPerYear = 365 / daysInPeriod;

 if (viewMode === 'yearly') {
 // 转换为年费：自定义费用 x 一年内的周期数
 amount = amount * periodsPerYear;
 } else { // monthly
 // 转换为月费：(自定义费用 x 一年内的周期数) / 12
 amount = (amount * periodsPerYear) / 12;
 }
 }

 return total + amount;
 }, 0);
 return {
 total: amount,
 usesFallbackRates
 };
 }, [paidSubscriptions, displayCurrency, exchangeRates, baseCurrency, viewMode]);

 const totalAmountResult = totalAmount();
 const currentTotal = totalAmountResult.total;

 // Memoize formatting function to prevent CountUp from restarting on every render
 const formatValue = useCallback(
 (value: number) => formatCurrency(value, displayCurrency),
 [displayCurrency]
 );

 const exchangeRateStatus = (() => {
  if (exchangeRateSource === 'fallback' || totalAmountResult.usesFallbackRates) {
   return {
    className: 'text-xs text-amber-700 dark:text-amber-300 mt-1',
    message: t('dashboard:offlineRates', {
     suffix: exchangeRateError ? ` ${exchangeRateError}` : '',
    })
   };
  }

  if (exchangeRatesStale && exchangeRatesUpdatedAt) {
   return {
    className: 'text-xs text-amber-700 dark:text-amber-300 mt-1',
    message: t('dashboard:refreshFailed', {
     suffix: exchangeRateError ? ` ${exchangeRateError}` : '',
    })
   };
  }

  return null;
 })();


 return (
  <section className="spend-summary app-theme-panel" aria-label={t('dashboard:overview')}>
   <div className="summary-controls">
    <div className="summary-period" role="group" aria-label={t('dashboard:period')}>
     {(['monthly', 'yearly'] as const).map(mode => (
      <button type="button" key={mode} onClick={() => onViewModeChange(mode)} aria-pressed={viewMode === mode}>
       {t(mode === 'monthly' ? 'dashboard:monthlyAverage' : 'dashboard:annualEstimate')}
      </button>
     ))}
    </div>
    <div className="summary-label">
     <CustomSelect
      value={baseCurrency}
      onChange={value => onBaseCurrencyChange(value as Currency)}
      options={CURRENCIES.map(({ code }) => ({
       value: code,
       label: formatCurrencyOptionLabel(code, t),
       selectedLabel: code,
      }))}
      className="dashboard-select-glass"
     />
    </div>
   </div>
   <div className="summary-body">
    <p className={'summary-amount' + (formatValue(currentTotal).length > 11 ? ' summary-large' : '')}>
     <CountUp end={currentTotal} duration={0.6} separator="," decimals={2} formattingFn={formatValue} preserveValue />
    </p>
    <div className="summary-statuses">
     <SummaryStatus label={t('dashboard:activeCount', { count: paidSubscriptions.length })} />
     {trialSubscriptions.length > 0 && (
      <SummaryStatus trial onClick={onTrialsClick} expired={expiredTrialsCount > 0}
       label={expiredTrialsCount > 0
        ? t('dashboard:trialsWithExpiredCount', { count: trialSubscriptions.length, expired: expiredTrialsCount })
        : t(trialSubscriptions.length === 1 ? 'dashboard:trialCountOne' : 'dashboard:trialCountOther',
         { count: trialSubscriptions.length })}
      />
     )}
    </div>
   </div>
   {exchangeRateStatus && <p className={exchangeRateStatus.className}>{exchangeRateStatus.message}</p>}
  </section>
 );
}

function SummaryStatus({ label, trial, expired, onClick }: {
 label: string; trial?: boolean; expired?: boolean; onClick?: () => void;
}) {
 const Icon = trial ? Clock : ReceiptText;
 const content = <><Icon aria-hidden="true" />{label}</>;
 return trial
  ? <button type="button" className="summary-status" data-expired={expired} onClick={onClick} disabled={!onClick}>{content}</button>
  : <span className="summary-status">{content}</span>;
}

export function ListFilters({
 sortConfig, onSortChange, selectedCategory, onCategoryChange,
}: FilterProps) {
 const { t } = useTranslation(['dashboard', 'categoryLabels']);
 const [expanded, setExpanded] = useState(false);
  // 类型筛选选项
 const categoryOptions = [
 { value: 'all', label: t('dashboard:allCategories') },
...getVisibleCategories().map(cat => ({
 value: cat.name,
 label: getCategoryDisplayName(cat.name, t)
}))
 ];

 const handleCategoryChange = (value: string) => {
 onCategoryChange(value === 'all' ? null : value);
 };

 // 排序选项
 const sortOptions = [
 { value: 'amount', label: t('dashboard:sortPrice') },
 { value: 'name', label: t('dashboard:sortName') },
 { value: 'category', label: t('dashboard:sortCategory') },
 { value: 'nextPaymentDate', label: t('dashboard:sortDueDate') },
 { value: 'createdAt', label: t('dashboard:sortCreatedDate') }
 ];

 const handleSortByChange = (sortBy: string) => {
 onSortChange({
 ...sortConfig,
 sortBy: sortBy as SortBy
 });
 };

 const handleSortOrderToggle = () => {
 onSortChange({
 ...sortConfig,
 sortOrder: sortConfig.sortOrder === 'asc' ? 'desc' : 'asc'
 });
 };


 return (
  <>
   <button type="button" className="list-filter-trigger" aria-expanded={expanded} aria-controls="list-filters"
    onClick={() => setExpanded(value => !value)}>
    <SlidersHorizontal size={16} aria-hidden="true" />
    {t('dashboard:filters')}
    {selectedCategory && <span className="list-filter-dot" aria-label={t('dashboard:filterActive')} />}
   </button>
   <div id="list-filters" data-expanded={expanded}>
    <div className="dashboard-sort-control">
     <CustomSelect value={selectedCategory || 'all'} onChange={handleCategoryChange} options={categoryOptions} />
    </div>
    <div className="dashboard-sort-control">
     <CustomSelect align="right" value={sortConfig.sortBy} onChange={handleSortByChange} options={sortOptions} />
    </div>
    <button type="button" className="sort-direction" onClick={handleSortOrderToggle}
     aria-label={t(sortConfig.sortOrder === 'asc' ? 'dashboard:sortDescending' : 'dashboard:sortAscending')}>
     {sortConfig.sortOrder === 'asc' ? <ArrowUp size={16} /> : <ArrowDown size={16} />}
    </button>
   </div>
  </>
 );
}

export default Dashboard;
