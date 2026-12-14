-- Apply before the new web bundle. Existing subscriptions and RLS policies are unchanged.
-- No account alias, credentials or free-form merchant URLs in this column.
ALTER TABLE public.subscriptions
 ADD COLUMN IF NOT EXISTS renewal_plan jsonb;

ALTER TABLE public.subscriptions
 DROP CONSTRAINT IF EXISTS subscriptions_renewal_plan_check;

ALTER TABLE public.subscriptions
 ADD CONSTRAINT subscriptions_renewal_plan_check CHECK (
  renewal_plan IS NULL OR (
   jsonb_typeof(renewal_plan) = 'object'
   AND (renewal_plan - ARRAY['channel','cancelBy','promoEndsOn','cancellation','accessUntil','reminderDays']::text[]) = '{}'::jsonb
   AND octet_length(renewal_plan::text) <= 512
   AND (renewal_plan->>'channel' IS NULL OR renewal_plan->>'channel' IN ('apple','google','paypal','netflix','spotify','microsoft','youtube','web'))
   AND (renewal_plan->>'cancellation' IS NULL OR renewal_plan->>'cancellation' IN ('planned','pending','confirmed'))
   AND (NOT (renewal_plan ? 'reminderDays') OR (
    jsonb_typeof(renewal_plan->'reminderDays') = 'array'
    AND CASE WHEN jsonb_typeof(renewal_plan->'reminderDays') = 'array'
     THEN jsonb_array_length(renewal_plan->'reminderDays') BETWEEN 1 AND 7
     ELSE FALSE END
    AND renewal_plan->'reminderDays' <@ '[0,1,2,3,7,14,30]'::jsonb
   ))
  )
 );
COMMENT ON COLUMN public.subscriptions.renewal_plan IS
 'Optional one-off deadline/offer, charge channel, reminder offsets and cancellation record. status remains authoritative.';
