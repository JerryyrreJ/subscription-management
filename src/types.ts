import type { RenewalPlan } from './utils/renewalPlan';
import type { SupportedLocale } from './i18n/types';

export type Period = 'monthly' | 'yearly' | 'custom';

export type SubscriptionStatus = 'active' | 'paused' | 'cancelled';

export type SubscriptionKind = 'subscription' | 'trial';

export type Currency = 'CNY' | 'USD' | 'EUR' | 'JPY' | 'GBP' | 'AUD' | 'CAD' | 'CHF' | 'HKD' | 'SGD';

export interface Subscription {
 id: string;
 name: string;
 category: string;
 amount: number;
 currency: Currency;
 period: Period;
 /** Derived compatibility field. nextPaymentDate is the authoritative renewal date. */
 lastPaymentDate: string;
 nextPaymentDate: string;
 /** Original day-of-month for monthly billing, preserved across short months. */
 billingAnchorDay?: number;
 customDate?: string;
 createdAt?: string;
 updatedAt?: string;
 notificationEnabled?: boolean; // 是否启用通知提醒（默认 true）
 status?: SubscriptionStatus; // 生命周期状态（默认 active）
 /** Free trial flag. When true, trialEndsOn is one-shot and must not auto-roll. */
 isTrial?: boolean;
 /** Trial end / first-charge date (YYYY-MM-DD). Ignored unless isTrial is true. */
 trialEndsOn?: string;
 renewalPlan?: RenewalPlan;
}

export type PendingSyncOperationType = 'create' | 'update' | 'delete';

export interface PendingSyncOperation {
 id: string;
 type: PendingSyncOperationType;
 subscriptionId: string;
 subscription?: Subscription;
 baseUpdatedAt?: string;
 queuedAt: string;
}

export interface SyncSubscriptionsResult {
 subscriptions: Subscription[];
 pendingOperations: PendingSyncOperation[];
}

export interface CloudMutationResult<T> {
 data: T;
 cloudSynced: boolean;
 queuedForRetry: boolean;
}

export interface UploadLocalSubscriptionsResult {
 uploadedSubscriptions: Subscription[];
 failedSubscriptions: Subscription[];
 mergedLocalState: Subscription[];
}

export type ViewMode = 'monthly' | 'yearly';

export type SortBy = 'name' | 'amount' | 'nextPaymentDate' | 'category' | 'createdAt';
export type SortOrder = 'asc' | 'desc';

export interface SortConfig {
 sortBy: SortBy;
 sortOrder: SortOrder;
}

export type Theme = 'light' | 'dark';

export interface ExchangeRates {
 [key: string]: number;
}

export type ExchangeRateSource = 'live' | 'fallback';

export interface ExchangeRateLoadResult {
 rates: ExchangeRates;
 source: ExchangeRateSource;
 updatedAt?: number;
 stale?: boolean;
 error?: string;
}

export interface CurrencyConversionResult {
 amount: number;
 usedFallback: boolean;
 isAccurate: boolean;
 error?: string;
}

export interface CurrencyInfo {
 code: Currency;
 symbol: string;
 name: string;
}

export interface ReminderSettings {
 timeZone: string;
 locale?: SupportedLocale;
 // Bark 推送（移除浏览器通知，只保留 Bark）
 barkPush: {
  enabled: boolean;
  serverUrl: string;
 deviceKey: string;
 daysBefore: number;
 notificationHistory: {
 [subscriptionId: string]: string; // 上次通知日期（由后端管理）
 };
 };
}
