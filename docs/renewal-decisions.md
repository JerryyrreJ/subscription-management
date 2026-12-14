# Renewal decisions (/app)

Product walkthrough: [English](../docs-site/en/user-guide/renewals.mdx) · [简体中文](../docs-site/zh-CN/user-guide/renewals.mdx).

## Rollout

1. Apply `supabase/migrations/20261214044632_subscription_renewal_plan.sql` **before** deploying the web app and scheduled function. It adds a nullable, constrained JSONB column to the same tenant-protected subscriptions table. No backfill, no service keys in the client, no changes to roles, RLS, schedules or notification opt-ins.
2. Test on staging with a synthetic account: round-trip an Apple trial, confirm its cancellation and reload. Check another account cannot read it. Confirm the assigned daily Bark job using a stub sender before connecting real devices.
3. Deploy web and function together. Roll back both binaries together if necessary; leave the additive column in place. Older clients only know global reminders and may misrepresent cancelled records, so avoid edits from old clients.

## Behavior

- The first 7 or 30 **local calendar days** include today. Forecasts count each occurrence, not each service. Trials count one possible first charge, not future paid renewals. Recorded prices are estimates; promotional expiry never guesses a new price. Totals are kept in the original currencies.
- The action list surfaces one row per active subscription. A planned or requested cancellation stays visible even outside the 30-day window. Otherwise the earliest deadline, offer end or trial date appears if it is past due or within the next 30 days including today. Dates are explicit one-offs, not inferred notice periods. Edit or clear them after review.
- Open the provider separately. The user records planned → requested → confirmed, optionally adding the access end date. Only confirmation changes status to cancelled. The action never contacts a merchant. Resuming simply re-enables local tracking. Paused plans stay paused.
- Manager links come only from the fixed directory in `src/utils/renewalPlan.ts`. Other providers display manual guidance. Labels are optional, browser-local, scoped by user and omitted from both backup JSON and cloud rows; use nicknames, never credentials. An alias will not follow an import or another device.
- A subscription may override the global reminder lead with any combination of 30/14/7/3/2/1/0 days for charge, cancellation and offer dates. The daily cloud job requires existing Bark settings, cloud sync and per-subscription notifications enabled. Coincident events share one push and the existing delivery lock. Offline-only data cannot trigger the cloud job.
- Legacy records lack a plan and retain their previous reminder rule. API/MCP edits intentionally leave this private field alone. An explicit empty plan clears preferences when editing, including after offline replay.

## Verification

Run `npm run check`. The unit tests cover month ends, recurring instances, HK time, mixed currencies, safe links, local-only labels and cloud mapping. The function tests inject a fake Supabase client and Bark sender. Do not run live notification scripts for verification.
