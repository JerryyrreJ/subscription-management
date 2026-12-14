import { renewalPlanSchema } from './renewalPlan';
import { z } from 'zod';
import type { Subscription } from '../types';
import {
 calculateNextPaymentDate,
 calculatePreviousPaymentDate,
 formatDateOnly,
 getDateOnlyDay,
 parseDateOnly,
} from './dates';
import { DEFAULT_CURRENCY } from './currency';
import { MAX_SUBSCRIPTION_AMOUNT } from './subscriptionValidation';

export const SUBSCRIPTION_CURRENCIES = [
 'CNY', 'USD', 'EUR', 'JPY', 'GBP', 'AUD', 'CAD', 'CHF', 'HKD', 'SGD'
] as const;

export const SUBSCRIPTION_PERIODS = ['monthly', 'yearly', 'custom'] as const;

export const SUBSCRIPTION_STATUSES = ['active', 'paused', 'cancelled'] as const;

const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD').refine(
 value => {
  try {
   return formatDateOnly(parseDateOnly(value)) === value;
  } catch {
   return false;
  }
 },
 'Date is invalid'
);

const customDateSchema = z.preprocess(
 value => value === '' || value === null ? undefined : value,
 z.string().regex(/^[1-9]\d*$/, 'Custom period must be a positive whole number').optional()
);

const billingAnchorDaySchema = z.number().int().min(1).max(31).optional();

const amountSchema = z.number()
 .finite('Amount must be finite')
 .min(0, 'Amount cannot be negative')
 .max(MAX_SUBSCRIPTION_AMOUNT, `Amount cannot exceed ${MAX_SUBSCRIPTION_AMOUNT}`)
 .refine(value => Math.abs(value * 100 - Math.round(value * 100)) < 1e-8, {
  message: 'Amount must have at most 2 decimal places',
 });

const subscriptionInputObject = z.object({
 name: z.string().trim().min(1, 'Name is required').max(120, 'Name is too long'),
 category: z.string().trim().min(1, 'Category is required').max(80, 'Category is too long'),
 amount: amountSchema,
 currency: z.enum(SUBSCRIPTION_CURRENCIES).default(DEFAULT_CURRENCY),
 period: z.enum(SUBSCRIPTION_PERIODS),
 lastPaymentDate: dateOnlySchema.optional(),
 nextPaymentDate: dateOnlySchema.optional(),
 billingAnchorDay: billingAnchorDaySchema,
 customDate: customDateSchema,
 renewalPlan: renewalPlanSchema.optional(),
 notificationEnabled: z.boolean().default(true),
 status: z.enum(SUBSCRIPTION_STATUSES).default('active'),
 isTrial: z.boolean().default(false),
 trialEndsOn: z.preprocess(
  value => value === '' || value === null ? undefined : value,
  dateOnlySchema.optional()
 ),
});

const validateCustomPeriod = (
 value: {
  period: string;
  customDate?: string;
  lastPaymentDate?: string;
  nextPaymentDate?: string;
  isTrial?: boolean;
  trialEndsOn?: string;
 },
 context: z.RefinementCtx
): void => {
 if (value.period === 'custom' && !value.customDate) {
  context.addIssue({
   code: 'custom',
   path: ['customDate'],
   message: 'Custom period is required',
  });
 }

 if (value.period !== 'custom' && value.customDate) {
  context.addIssue({
   code: 'custom',
   path: ['customDate'],
   message: 'Custom period is only allowed for custom billing',
  });
 }

 if (!value.nextPaymentDate && !value.lastPaymentDate && !value.trialEndsOn) {
  context.addIssue({
   code: 'custom',
   path: [value.isTrial ? 'trialEndsOn' : 'nextPaymentDate'],
   message: value.isTrial ? 'Trial end date is required' : 'Next payment date is required',
  });
 }
};

export const subscriptionCreateInputSchema = subscriptionInputObject.superRefine(validateCustomPeriod);

export const subscriptionPatchInputSchema = subscriptionInputObject.partial();

export const subscriptionRecordSchema = subscriptionInputObject.extend({
 id: z.string().trim().min(1, 'Subscription id is required'),
 createdAt: z.string().datetime({ offset: true }).optional(),
 updatedAt: z.string().datetime({ offset: true }).optional(),
}).superRefine(validateCustomPeriod);

export type SubscriptionCreateInput = z.infer<typeof subscriptionCreateInputSchema>;

interface CreateSubscriptionOptions {
 id?: string;
 now?: string;
 createdAt?: string;
}

const doesAnchorDayMatchDate = (dateString: string, anchorDay: number): boolean => {
 const date = parseDateOnly(dateString);
 const maxDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
 return Math.min(anchorDay, maxDay) === date.getUTCDate();
};

const resolveMonthlyAnchorDay = (
 parsed: SubscriptionCreateInput,
 nextPaymentDate: string
): number => {
 if (
  parsed.billingAnchorDay !== undefined &&
  doesAnchorDayMatchDate(nextPaymentDate, parsed.billingAnchorDay)
 ) {
  return parsed.billingAnchorDay;
 }

 if (!parsed.nextPaymentDate && !parsed.trialEndsOn && parsed.lastPaymentDate) {
  return getDateOnlyDay(parsed.lastPaymentDate);
 }

 if (parsed.lastPaymentDate) {
  const lastDay = getDateOnlyDay(parsed.lastPaymentDate);
  const nextDay = getDateOnlyDay(nextPaymentDate);
  if (
   lastDay > nextDay &&
   calculateNextPaymentDate(parsed.lastPaymentDate, 'monthly', undefined, lastDay) === nextPaymentDate
  ) {
   return lastDay;
  }
 }

 return getDateOnlyDay(nextPaymentDate);
};

export const createSubscriptionRecord = (
 input: unknown,
 options: CreateSubscriptionOptions = {}
): Subscription => {
 const parsed = subscriptionCreateInputSchema.parse(input);
 const now = options.now || new Date().toISOString();
 const isTrial = parsed.isTrial ?? false;
 const initialAnchorDay = parsed.period === 'monthly'
  ? (parsed.billingAnchorDay ?? (parsed.lastPaymentDate ? getDateOnlyDay(parsed.lastPaymentDate) : undefined))
  : undefined;
 const derivedNextPaymentDate = parsed.nextPaymentDate ?? (
  parsed.lastPaymentDate
   ? calculateNextPaymentDate(
    parsed.lastPaymentDate,
    parsed.period,
    parsed.customDate,
    initialAnchorDay
   )
   : parsed.trialEndsOn
 );
 const trialEndsOn = isTrial
  ? parsed.trialEndsOn ?? derivedNextPaymentDate
  : undefined;
 const nextPaymentDate = (isTrial ? trialEndsOn : derivedNextPaymentDate) as string;
 const billingAnchorDay = parsed.period === 'monthly'
  ? resolveMonthlyAnchorDay(parsed, nextPaymentDate)
  : undefined;
 const lastPaymentDate = calculatePreviousPaymentDate(
  nextPaymentDate,
  parsed.period,
  parsed.customDate,
  billingAnchorDay
 );

 return {
  ...parsed,
  // Legacy clients may change status without knowing about cancellation metadata.
  ...(parsed.status !== 'cancelled' && parsed.renewalPlan?.cancellation === 'confirmed'
   ? { renewalPlan: { ...parsed.renewalPlan, cancellation: undefined, accessUntil: undefined } } : {}),
  id: options.id || crypto.randomUUID(),
  lastPaymentDate,
  nextPaymentDate,
  billingAnchorDay,
  customDate: parsed.period === 'custom' ? parsed.customDate : undefined,
  isTrial,
  trialEndsOn,
  createdAt: options.createdAt || now,
  updatedAt: now,
 };
};

export const updateSubscriptionRecord = (
 existing: Subscription,
 input: unknown,
 now: string = new Date().toISOString()
): Subscription => {
 let normalizedInput = input;

 if (input && typeof input === 'object' && !Array.isArray(input)) {
  const raw = { ...(input as Record<string, unknown>) };

  if (
   raw.nextPaymentDate !== undefined &&
   raw.nextPaymentDate !== existing.nextPaymentDate
  ) {
   if (raw.billingAnchorDay === existing.billingAnchorDay) {
    delete raw.billingAnchorDay;
   }
   if (raw.trialEndsOn === existing.trialEndsOn) {
    raw.trialEndsOn = raw.nextPaymentDate;
   }
  }

  if (
   raw.trialEndsOn !== undefined &&
   raw.trialEndsOn !== existing.trialEndsOn &&
   raw.nextPaymentDate === existing.nextPaymentDate
  ) {
   raw.nextPaymentDate = raw.trialEndsOn;
   if (raw.billingAnchorDay === existing.billingAnchorDay) {
    delete raw.billingAnchorDay;
   }
  }

  normalizedInput = raw;
 }

 return createSubscriptionRecord(normalizedInput, {
  id: existing.id,
  createdAt: existing.createdAt || now,
  now,
 });
};

export const normalizeSubscriptionRecord = (input: unknown): Subscription => {
 const parsed = subscriptionRecordSchema.parse(input);
 const createdAt = parsed.createdAt || new Date().toISOString();

 return createSubscriptionRecord(parsed, {
  id: parsed.id,
  createdAt,
  now: parsed.updatedAt || createdAt,
 });
};

export const getSubscriptionValidationMessage = (error: unknown): string => {
 if (error instanceof z.ZodError) {
  return error.issues[0]?.message || 'Subscription data is invalid';
 }

 return error instanceof Error ? error.message : 'Subscription data is invalid';
};
