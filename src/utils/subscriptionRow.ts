import type { Subscription } from '../types'
import { normalizeSubscriptionRecord } from './subscriptionDomain'
import { readRenewalPlan } from './renewalPlan'

export interface SupabaseSubscription {
 id: string
 user_id: string
 name: string
 category: string
 amount: number
 currency: string
 period: string
 last_payment_date: string
 next_payment_date: string
 billing_anchor_day?: number | null
 custom_date?: string | null
 notification_enabled: boolean
 is_trial?: boolean
 trial_ends_on?: string | null
 status?: Subscription['status']
 renewal_plan?: Subscription['renewalPlan'] | null
 created_at: string
 updated_at: string
}

// 数据格式转换：Supabase -> App
export function fromSubscriptionRow(data: SupabaseSubscription): Subscription {
 return normalizeSubscriptionRecord({
  id: data.id,
  name: data.name,
  category: data.category,
  amount: Number(data.amount),
  currency: data.currency,
  period: data.period,
  lastPaymentDate: data.last_payment_date,
  nextPaymentDate: data.next_payment_date,
  billingAnchorDay: data.billing_anchor_day ?? undefined,
  customDate: data.custom_date,
  updatedAt: data.updated_at,
  notificationEnabled: data.notification_enabled ?? true, // 默认 true
  isTrial: Boolean(data.is_trial),
  trialEndsOn: data.trial_ends_on ?? undefined,
  status: data.status ?? 'active',
  renewalPlan: readRenewalPlan(data.renewal_plan),
  createdAt: data.created_at
 })
}

// 数据格式转换：App -> Supabase
export function toSubscriptionRow(subscription: Subscription | Omit<Subscription, 'id'>): Omit<SupabaseSubscription, 'id' | 'user_id' | 'created_at' | 'updated_at'> {
 const normalized = normalizeSubscriptionRecord({
  ...subscription,
  id: 'id' in subscription ? subscription.id : crypto.randomUUID(),
 })

 return {
  name: normalized.name,
  category: normalized.category,
  amount: normalized.amount,
  currency: normalized.currency,
  period: normalized.period,
  last_payment_date: normalized.lastPaymentDate,
  next_payment_date: normalized.nextPaymentDate,
  billing_anchor_day: normalized.billingAnchorDay ?? null,
  custom_date: normalized.customDate || null,
  notification_enabled: normalized.notificationEnabled ?? true,
  status: normalized.status ?? 'active',
  // A pre-upgrade offline edit must not clear a newer cloud preference.
  ...(normalized.renewalPlan !== undefined ? { renewal_plan: normalized.renewalPlan } : {}),
  is_trial: normalized.isTrial ?? false,
  trial_ends_on: normalized.isTrial ? (normalized.trialEndsOn || normalized.nextPaymentDate) : null
 }
}
